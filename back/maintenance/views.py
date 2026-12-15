import csv
import io
import json

from django.contrib.contenttypes.models import ContentType
from django.db import transaction
from django.db.models import Case, IntegerField, Value, When
from django.http import HttpResponse
from django.utils import timezone
from rest_framework import serializers, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response
from accounts.models import Module, User
from accounts.permissions import HasModulePermission
from catalog.models import Equipment
from operational_reports.models import Evidence, News
from .models import (Maintenance, MaintenanceActivity, MaintenanceAssignment, MaintenanceMaterial, MaintenanceReschedule, MaintenanceStatusHistory,)
from .serializers import (ActivitySerializer, AssignmentSerializer, FinishSerializer, MaintenanceResponsibleSerializer, MaintenanceSerializer, MaterialSerializer, RescheduleSerializer, StatusChangeSerializer,)


class MaintenanceViewSet(viewsets.ModelViewSet):
    serializer_class = MaintenanceSerializer
    permission_classes = (HasModulePermission,)
    module = Module.MAINTENANCE
    filterset_fields = ("equipment", "maintenance_type", "priority", "scheduled_date", "status")

    def get_queryset(self):
        return Maintenance.objects.select_related("equipment", "created_by", "novedad", "finished_by").prefetch_related(
            "responsible_users", "activities", "materials", "status_history__changed_by",
            "assignments__user", "assignments__assigned_by", "reschedules__changed_by",
        ).annotate(
            priority_order=Case(When(priority="alta", then=Value(0)), When(priority="media", then=Value(1)), default=Value(2), output_field=IntegerField())
        ).order_by("priority_order", "scheduled_date")

    def _report_queryset(self):
        params = self.request.query_params
        equipment_id = params.get("equipment") or params.get("equipo")
        maintenance_type = params.get("maintenance_type") or params.get("tipo")
        maintenance_status = params.get("status") or params.get("estado")
        date_from = params.get("date_from") or params.get("fecha_desde")
        date_to = params.get("date_to") or params.get("fecha_hasta")
        responsible_id = params.get("responsible") or params.get("responsable")

        if equipment_id and not Equipment.objects.filter(pk=equipment_id).exists():
            from rest_framework.exceptions import NotFound
            raise NotFound("El equipo no existe.")
        if maintenance_type and maintenance_type not in Maintenance.MaintenanceType.values:
            raise ValidationError({"maintenance_type": "Tipo de mantenimiento inválido."})
        if maintenance_status and maintenance_status not in Maintenance.Status.values:
            raise ValidationError({"status": "Estado de mantenimiento inválido."})
        if date_from:
            try:
                date_from = serializers.DateField().run_validation(date_from)
            except serializers.ValidationError as exc:
                raise ValidationError({"date_from": "Formato inválido. Usa YYYY-MM-DD."}) from exc
        if date_to:
            try:
                date_to = serializers.DateField().run_validation(date_to)
            except serializers.ValidationError as exc:
                raise ValidationError({"date_to": "Formato inválido. Usa YYYY-MM-DD."}) from exc
        if date_from and date_to and date_from > date_to:
            raise ValidationError({"date_from": "La fecha inicial no puede ser posterior a la final."})

        responsible = None
        if responsible_id:
            try:
                responsible_id = serializers.IntegerField(min_value=1).run_validation(responsible_id)
            except serializers.ValidationError as exc:
                raise ValidationError({"responsible": "Indica un ID de responsable válido."}) from exc
            responsible = User.objects.filter(pk=responsible_id).first()
            if responsible is None:
                from rest_framework.exceptions import NotFound
                raise NotFound("El responsable no existe.")

        queryset = self.get_queryset()
        if equipment_id:
            queryset = queryset.filter(equipment_id=equipment_id)
        if maintenance_type:
            queryset = queryset.filter(maintenance_type=maintenance_type)
        if maintenance_status:
            queryset = queryset.filter(status=maintenance_status)
        if date_from:
            queryset = queryset.filter(scheduled_date__gte=date_from)
        if date_to:
            queryset = queryset.filter(scheduled_date__lte=date_to)
        if responsible:
            queryset = queryset.filter(
                assignments__user=responsible,
                assignments__active=True,
            ).distinct()
        search = (params.get("search") or params.get("q") or "").strip()
        if search:
            from django.db.models import Q
            queryset = queryset.filter(
                Q(equipment_id__icontains=search)
                | Q(equipment__model__icontains=search)
                | Q(description__icontains=search)
                | Q(details__icontains=search)
                | Q(activities__description__icontains=search)
                | Q(assignments__user__full_name__icontains=search)
            ).distinct()
        return queryset.order_by("-scheduled_date", "-created_at", "-pk")

    def _maintenance_report(self):
        queryset = self._report_queryset()
        rows = self.get_serializer(queryset, many=True).data
        return {
            "generated_at": timezone.now().isoformat(),
            "count": len(rows),
            "filters": {
                key: value for key, value in self.request.query_params.items()
                if key not in ("formato", "export_format")
            },
            "results": rows,
        }

    @action(detail=False, methods=("get",), url_path="reports")
    def reports(self, request):
        """Returns a filtered, read-only maintenance report from persisted records."""
        return Response(self._maintenance_report())

    def export_report(self, request):
        report_format = (
            request.query_params.get("export_format")
            or request.query_params.get("formato")
            or "csv"
        )
        if report_format not in ("csv", "json"):
            raise ValidationError({"export_format": "Formato no soportado. Usa 'csv' o 'json'."})
        report = self._maintenance_report()
        stamp = timezone.localdate().isoformat()
        if report_format == "json":
            response = HttpResponse(
                json.dumps(report, ensure_ascii=False),
                content_type="application/json; charset=utf-8",
            )
            response["Content-Disposition"] = f'attachment; filename="mantenimientos-{stamp}.json"'
            return response

        fields = tuple(self.get_serializer().fields.keys())
        output = io.StringIO(newline="")
        writer = csv.writer(output)
        writer.writerow(fields)
        for row in report["results"]:
            values = []
            for field in fields:
                value = row.get(field)
                if isinstance(value, (list, dict)):
                    value = json.dumps(value, ensure_ascii=False)
                elif value is None:
                    value = ""
                value = str(value)
                # Prevent spreadsheet formula execution from user-entered text.
                if value.lstrip().startswith(("=", "+", "-", "@")):
                    value = "'" + value
                values.append(value)
            writer.writerow(values)
        response = HttpResponse(
            "\ufeff" + output.getvalue(),
            content_type="text/csv; charset=utf-8",
        )
        response["Content-Disposition"] = f'attachment; filename="mantenimientos-{stamp}.csv"'
        return response

    def _fresh_response(self, maintenance):
        """Responde con el mantenimiento recién leído de la base de datos.

        `get_object()` trae responsables, historial y reprogramaciones precargados
        antes del cambio; serializar esa instancia devolvía datos desactualizados.
        """
        return Response(self.get_serializer(self.get_queryset().get(pk=maintenance.pk)).data)

    def _ensure_open(self, maintenance):
        if maintenance.status in (Maintenance.Status.FINISHED, Maintenance.Status.CANCELLED):
            raise ValidationError("El mantenimiento está cerrado y no admite modificaciones.")

    def partial_update(self, request, *args, **kwargs):
        if "status" in request.data:
            raise ValidationError({"status": "Usa la operación /status/ para cambiar el estado."})
        return super().partial_update(request, *args, **kwargs)

    def update(self, request, *args, **kwargs):
        if "status" in request.data:
            raise ValidationError({"status": "Usa la operación /status/ para cambiar el estado."})
        return super().update(request, *args, **kwargs)

    def destroy(self, request, *args, **kwargs):
        maintenance = self.get_object()
        self._ensure_open(maintenance)
        return super().destroy(request, *args, **kwargs)

    @action(detail=False, methods=("get",), url_path="responsibles")
    def responsibles(self, request):
        users = User.objects.filter(is_active=True).order_by("full_name")
        role = request.query_params.get("role")
        if role:
            users = users.filter(role=role)
        return Response(MaintenanceResponsibleSerializer(users, many=True).data)

    @action(detail=True, methods=("post",))
    @transaction.atomic
    def status(self, request, pk=None):
        maintenance = self.get_object()
        self._ensure_open(maintenance)
        serializer = StatusChangeSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        new_status = serializer.validated_data["status"]
        allowed = {
            Maintenance.Status.SCHEDULED: (Maintenance.Status.IN_PROGRESS, Maintenance.Status.CANCELLED),
            Maintenance.Status.IN_PROGRESS: (Maintenance.Status.CANCELLED,),
        }
        if new_status not in allowed.get(maintenance.status, ()):
            raise ValidationError({"status": "Transición no permitida."})
        if new_status == Maintenance.Status.IN_PROGRESS and not maintenance.responsible_users.filter(is_active=True).exists():
            raise ValidationError({"status": "Asigna al menos un responsable activo antes de iniciar."})
        previous = maintenance.status
        maintenance.status = new_status
        if new_status == Maintenance.Status.CANCELLED:
            maintenance.cancellation_reason = serializer.validated_data["reason"]
        maintenance.save(update_fields=("status", "cancellation_reason"))
        if new_status == Maintenance.Status.IN_PROGRESS:
            equipment = Equipment.objects.get(pk=maintenance.equipment_id)
            equipment.status = Equipment.Status.MAINTENANCE
            equipment.save(update_fields=("status",))
        elif previous == Maintenance.Status.IN_PROGRESS:
            # Cancelado en ejecución: el equipo vuelve a estar disponible, salvo que
            # siga en otro mantenimiento en ejecución o lo hayan marcado fuera de servicio.
            equipment = Equipment.objects.get(pk=maintenance.equipment_id)
            other_in_progress = Maintenance.objects.filter(
                equipment_id=maintenance.equipment_id, status=Maintenance.Status.IN_PROGRESS,
            ).exclude(pk=maintenance.pk).exists()
            if equipment.status == Equipment.Status.MAINTENANCE and not other_in_progress:
                equipment.status = Equipment.Status.USABLE
                equipment.save(update_fields=("status",))
        MaintenanceStatusHistory.objects.create(
            maintenance=maintenance, previous_status=previous, new_status=new_status,
            changed_by=request.user, reason=serializer.validated_data["reason"],
        )
        return self._fresh_response(maintenance)

    @action(detail=True, methods=("post",))
    @transaction.atomic
    def finish(self, request, pk=None):
        maintenance = self.get_object()
        self._ensure_open(maintenance)
        if maintenance.status != Maintenance.Status.IN_PROGRESS:
            raise ValidationError({"status": "Solo se puede finalizar un mantenimiento en ejecución."})
        if not maintenance.activities.exists():
            raise ValidationError({"activities": "Registra al menos una actividad antes de finalizar."})
        serializer = FinishSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        previous = maintenance.status
        maintenance.status = Maintenance.Status.FINISHED
        maintenance.final_observations = serializer.validated_data["final_observations"].strip()
        maintenance.finished_at = timezone.now()
        maintenance.finished_by = request.user
        maintenance.save(update_fields=("status", "final_observations", "finished_at", "finished_by"))
        equipment_status = Equipment.Status.NOT_USABLE if serializer.validated_data["out_of_service"] else Equipment.Status.USABLE
        equipment = Equipment.objects.get(pk=maintenance.equipment_id)
        equipment.status = equipment_status
        equipment.save(update_fields=("status",))
        if maintenance.novedad_id:
            News.objects.filter(pk=maintenance.novedad_id).update(status=News.Status.RESOLVED)
        MaintenanceStatusHistory.objects.create(
            maintenance=maintenance, previous_status=previous, new_status=Maintenance.Status.FINISHED,
            changed_by=request.user, reason=maintenance.final_observations,
        )
        return self._fresh_response(maintenance)

    @action(detail=True, methods=("post",))
    @transaction.atomic
    def reschedule(self, request, pk=None):
        maintenance = self.get_object()
        self._ensure_open(maintenance)
        serializer = RescheduleSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        new_date = serializer.validated_data["scheduled_date"]
        if new_date == maintenance.scheduled_date:
            raise ValidationError({"scheduled_date": "La nueva fecha debe ser diferente."})
        MaintenanceReschedule.objects.create(maintenance=maintenance, previous_date=maintenance.scheduled_date, new_date=new_date, reason=serializer.validated_data["reason"], changed_by=request.user)
        maintenance.scheduled_date = new_date
        maintenance.save(update_fields=("scheduled_date",))
        return self._fresh_response(maintenance)

    @action(detail=True, methods=("put",))
    @transaction.atomic
    def assign(self, request, pk=None):
        maintenance = self.get_object()
        self._ensure_open(maintenance)
        serializer = AssignmentSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        MaintenanceAssignment.objects.filter(maintenance=maintenance, active=True).update(active=False)
        MaintenanceAssignment.objects.bulk_create([MaintenanceAssignment(maintenance=maintenance, user=user, assigned_by=request.user) for user in serializer.validated_data["responsible_ids"]])
        return self._fresh_response(maintenance)

    @action(detail=False, methods=("get",), url_path=r"equipment/(?P<equipment_id>[^/.]+)/history")
    def equipment_history(self, request, equipment_id=None):
        if not Equipment.objects.filter(pk=equipment_id).exists():
            from rest_framework.exceptions import NotFound
            raise NotFound("El equipo no existe.")
        queryset = self.get_queryset().filter(equipment_id=equipment_id).order_by("-scheduled_date", "-created_at")
        start = request.query_params.get("date_from")
        end = request.query_params.get("date_to")
        kind = request.query_params.get("maintenance_type")
        try:
            start_date = serializers.DateField().run_validation(start) if start else None
            end_date = serializers.DateField().run_validation(end) if end else None
        except serializers.ValidationError as exc:
            raise ValidationError({"date": "Formato de fecha inválido. Usa YYYY-MM-DD."}) from exc
        if start_date and end_date and start_date > end_date:
            raise ValidationError({"date_from": "La fecha inicial no puede ser posterior a la fecha final."})
        if start_date:
            queryset = queryset.filter(scheduled_date__gte=start_date)
        if end_date:
            queryset = queryset.filter(scheduled_date__lte=end_date)
        if kind:
            if kind not in Maintenance.MaintenanceType.values:
                raise ValidationError({"maintenance_type": "Tipo de mantenimiento inválido."})
            queryset = queryset.filter(maintenance_type=kind)
        return Response(self.get_serializer(queryset, many=True).data)


class MaintenanceChildViewSet(viewsets.ModelViewSet):
    permission_classes = (HasModulePermission,)
    module = Module.MAINTENANCE
    filterset_fields = ("maintenance",)
    parent_model = Maintenance
    parent_kwarg = "maintenance"

    def get_queryset(self):
        return super().get_queryset().select_related("maintenance")

    def perform_create(self, serializer):
        parent_id = self.request.data.get("maintenance")
        try:
            parent = Maintenance.objects.get(pk=parent_id)
        except Maintenance.DoesNotExist:
            from rest_framework.exceptions import NotFound
            raise NotFound("El mantenimiento no existe.")
        if parent.status in (Maintenance.Status.FINISHED, Maintenance.Status.CANCELLED):
            raise ValidationError("El mantenimiento está cerrado.")
        serializer.save(maintenance=parent)

    def perform_update(self, serializer):
        if serializer.instance.maintenance.status in (Maintenance.Status.FINISHED, Maintenance.Status.CANCELLED):
            raise ValidationError("El mantenimiento está cerrado.")
        serializer.save()

    def perform_destroy(self, instance):
        if instance.maintenance.status in (Maintenance.Status.FINISHED, Maintenance.Status.CANCELLED):
            raise ValidationError("El mantenimiento está cerrado.")
        instance.delete()

class ActivityViewSet(MaintenanceChildViewSet):
    serializer_class = ActivitySerializer
    queryset = MaintenanceActivity.objects.all()


class MaterialViewSet(MaintenanceChildViewSet):
    serializer_class = MaterialSerializer
    queryset = MaintenanceMaterial.objects.all()
