from django.db import IntegrityError, transaction
from django.db.models import Q
from django.utils import timezone
from drf_spectacular.utils import extend_schema
from rest_framework import status, viewsets
from rest_framework.permissions import BasePermission, SAFE_METHODS
from rest_framework.decorators import action
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response

from accounts.models import AccessLevel, Module, User
from accounts.permissions import HasAnyReadModulePermission, HasModulePermission
from common.filters.operational import filter_operational_records

from .models import EquipmentCheckIn, Evidence, Inspection
from .serializers import (
    CheckInCloseSerializer,
    CheckInSerializer,
    EvidenceSerializer,
    InspectionResponseSerializer,
    InspectionResponseWriteSerializer,
    InspectionSerializer,
)

# Roles que supervisan y por eso ven las inspecciones de todos.
SUPERVISOR_ROLES = (User.Role.ADMINISTRADOR, User.Role.JEFE_TALLER, User.Role.SST)


class InspectionViewSet(viewsets.ModelViewSet):
    queryset = Inspection.objects.select_related(
        "equipment", "checklist", "performed_by"
    ).prefetch_related(
        "responses__item__category",
        "checklist__checklistitemorder_set",
    )
    serializer_class = InspectionSerializer
    permission_classes = (HasAnyReadModulePermission,)
    module = Module.INSPECTIONS
    read_modules = (Module.INSPECTIONS, Module.SST)
    filterset_fields = ("equipment", "checklist", "status", "performed_by")
    ordering_fields = ("performed_at",)
    ordering = ("-performed_at",)

    def get_queryset(self):
        queryset = super().get_queryset()
        user = self.request.user
        sees_all = (
            user.is_admin
            or user.role in SUPERVISOR_ROLES
            or user.access_level(Module.INSPECTIONS) == AccessLevel.VIEW
        )
        queryset = queryset if sees_all else queryset.filter(performed_by=user)
        # Las inspecciones pendientes de envío solo las ve quien las hizo.
        queryset = queryset.exclude(
            Q(status=Inspection.Status.IN_PROGRESS, checkin__isnull=False, checkin__closed_at__isnull=True)
            & ~Q(performed_by=user)
        )
        return filter_operational_records(
            self.request, queryset, statuses=Inspection.Status.choices, critical_filter=True
        )

    @action(detail=True, methods=("post",), url_path="responses")
    @transaction.atomic
    def save_response(self, request, pk=None):
        inspection = Inspection.objects.select_for_update().get(pk=self.get_object().pk)
        if inspection.performed_by_id != request.user.pk:
            raise ValidationError("Solo el operario que inició la inspección puede registrar respuestas.")
        if inspection.status == Inspection.Status.COMPLETED:
            raise ValidationError("No se puede modificar una inspección finalizada.")
        serializer = InspectionResponseWriteSerializer(
            data=request.data,
            context={"inspection": inspection},
        )
        serializer.is_valid(raise_exception=True)
        response = serializer.save_response(inspection, request.user)
        return Response(
            InspectionResponseSerializer(response, context={"request": request}).data,
            status=status.HTTP_200_OK,
        )

    @action(detail=True, methods=("post",), url_path="complete")
    @transaction.atomic
    def complete(self, request, pk=None):
        inspection = Inspection.objects.select_for_update().get(pk=self.get_object().pk)
        if inspection.performed_by_id != request.user.pk:
            raise ValidationError("Solo el operario que inició la inspección puede completarla.")
        if inspection.status == Inspection.Status.COMPLETED:
            return Response(self.get_serializer(inspection).data, status=status.HTTP_200_OK)

        expected_items = set(inspection.checklist.items.values_list("pk", flat=True))
        answered_items = set(inspection.responses.values_list("item_id", flat=True))
        if answered_items != expected_items:
            missing_count = len(expected_items - answered_items)
            raise ValidationError({
                "inspection": f"No se puede completar la inspección: faltan {missing_count} respuestas."
            })

        inspection.status = Inspection.Status.COMPLETED
        inspection.save(update_fields=("status",))
        return Response(self.get_serializer(inspection).data, status=status.HTTP_200_OK)


class CheckInViewSet(viewsets.ModelViewSet):
    serializer_class = CheckInSerializer
    permission_classes = (HasModulePermission,)
    module = Module.INSPECTIONS
    http_method_names = ("get", "post", "head", "options")

    def get_queryset(self):
        queryset = EquipmentCheckIn.objects.select_related("equipment", "equipment__equipment_type", "operator", "inspection")
        if self.request.user.is_admin or self.request.user.access_level(Module.INSPECTIONS) == AccessLevel.VIEW:
            return queryset
        return queryset.filter(operator=self.request.user)

    @transaction.atomic
    def perform_create(self, serializer):
        equipment = serializer.validated_data["equipment"]
        # Serialize concurrent attempts against the same equipment row.
        from catalog.models import Equipment
        equipment = Equipment.objects.select_for_update().get(pk=equipment.pk)
        if equipment.status != Equipment.Status.USABLE:
            raise ValidationError({"equipment": "El equipo no está disponible."})
        if EquipmentCheckIn.objects.filter(equipment=equipment, closed_at__isnull=True).exists():
            raise ValidationError({"equipment": "El equipo ya tiene un check-in abierto."})
        serializer.save(equipment=equipment)

    @extend_schema(request=CheckInCloseSerializer, responses=CheckInSerializer)
    @action(detail=True, methods=("post",))
    @transaction.atomic
    def close(self, request, pk=None):
        checkin = self.get_object()
        if checkin.operator_id != request.user.pk:
            raise ValidationError("Solo el operario que inició el uso puede cerrarlo.")
        if checkin.closed_at:
            raise ValidationError("El check-in ya está cerrado.")
        cierre = CheckInCloseSerializer(data=request.data, context={"checkin": checkin})
        cierre.is_valid(raise_exception=True)
        pending_inspection = Inspection.objects.select_for_update().filter(
            checkin=checkin,
            status=Inspection.Status.IN_PROGRESS,
        ).first()
        if pending_inspection:
            expected_items = set(pending_inspection.checklist.items.values_list("pk", flat=True))
            answered_items = set(pending_inspection.responses.values_list("item_id", flat=True))
            if answered_items != expected_items:
                missing_count = len(expected_items - answered_items)
                raise ValidationError({
                    "inspection": f"No se puede cerrar el uso: faltan {missing_count} respuestas de inspección."
                })
        try:
            checkin.hour_meter_end = cierre.validated_data.get("hour_meter_end")
            checkin.closed_at = timezone.now()
            checkin.save(update_fields=("hour_meter_end", "closed_at"))
        except IntegrityError as exc:
            raise ValidationError("No se pudo cerrar el check-in.") from exc
        # Al cerrar el uso se envía la inspección que quedó pendiente, con la observación final.
        cambios = {"status": Inspection.Status.COMPLETED}
        if "general_notes" in cierre.validated_data:
            cambios["general_notes"] = cierre.validated_data["general_notes"].strip()
        if pending_inspection:
            pending_inspection.status = cambios["status"]
            update_fields = ["status"]
            if "general_notes" in cambios:
                pending_inspection.general_notes = cambios["general_notes"]
                update_fields.append("general_notes")
            pending_inspection.save(update_fields=update_fields)
        checkin.refresh_from_db()
        return Response(self.get_serializer(checkin).data, status=status.HTTP_200_OK)


class EvidenceViewSet(viewsets.ModelViewSet):
    queryset = Evidence.objects.select_related("uploaded_by", "content_type")
    serializer_class = EvidenceSerializer
    http_method_names = ("get", "post", "head", "options")

    def get_permissions(self):
        class EvidencePermission(BasePermission):
            def has_permission(permission_self, request, view):
                user = request.user
                if not (user and user.is_authenticated):
                    return False
                if request.method in SAFE_METHODS:
                    return user.is_admin or any(
                        user.access_level(module) in (AccessLevel.VIEW, AccessLevel.MANAGE)
                        for module in (Module.INSPECTIONS, Module.INCIDENTS)
                    )
                record_type = request.data.get("record_type")
                module = Module.INSPECTIONS if record_type == "inspection" else Module.INCIDENTS
                return user.access_level(module) == AccessLevel.MANAGE

        return [EvidencePermission()]

    def perform_create(self, serializer):
        serializer.save(uploaded_by=self.request.user)
