from datetime import timedelta
import mimetypes

from django.http import FileResponse
from django.db.models import Count, Exists, OuterRef, Q
from django.utils import timezone
from django.utils.dateparse import parse_date
from rest_framework import mixins, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError
from rest_framework.permissions import BasePermission, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.models import AccessLevel, Module, User
from accounts.permissions import HasModulePermission, HasSSTPermission, IsAdministrator
from catalog.models import Equipment
from inspections.models import Inspection, InspectionResponse
from maintenance.models import Maintenance
from operational_reports.models import Incident, News

from drf_spectacular.utils import extend_schema
from rest_framework.parsers import FormParser, MultiPartParser

from .models import (
    AssociatedDocument,
    CriticalAlert,
    DocumentRequirement,
    NewsEvaluation,
    NewsTypeCatalog,
    Notification,
    SSTAction,
    SSTObservation,
    SSTTracking,
    SeverityCatalog,
    SystemParameter,
)
from .serializers import (
    AssociatedDocumentSerializer,
    CriticalAlertSerializer,
    DocumentRequirementSerializer,
    EvaluateNewsSerializer,
    NewsEvaluationSerializer,
    NewsTypeCatalogSerializer,
    NotificationSerializer,
    ReplaceDocumentSerializer,
    SSTActionSerializer,
    SSTEquipmentStatusSerializer,
    SSTObservationSerializer,
    SSTTrackingSerializer,
    SSTTrackingStatusSerializer,
    SeverityCatalogSerializer,
    SystemParameterHistorySerializer,
    SystemParameterSerializer,
    WorkshopNewsListSerializer,
)
from .signals import attend_equipment_critical_alerts
from .indicators import count_inspections_between, equipment_counts_by_status


class DashboardPermission(BasePermission):
    """Allow SST and read-only roles to query operational dashboard indicators."""

    message = "No tienes permiso para consultar el tablero de control."

    def has_permission(self, request, view):
        user = request.user
        if not user or not user.is_authenticated:
            return False
        if user.is_admin:
            return True
        if user.role == User.Role.SST:
            return user.access_level(Module.SST) in (AccessLevel.VIEW, AccessLevel.MANAGE)
        levels = user.permissions_map().values()
        return any(level == AccessLevel.VIEW for level in levels) and all(
            level != AccessLevel.MANAGE for level in levels
        )


class DashboardView(APIView):
    permission_classes = (IsAuthenticated, DashboardPermission)

    @staticmethod
    def _can_read(user, module):
        return user.is_admin or user.access_level(module) in (
            AccessLevel.VIEW, AccessLevel.MANAGE
        )

    def get(self, request):
        user = request.user
        today = timezone.localdate()
        indicators = {}

        if self._can_read(user, Module.INSPECTIONS):
            indicators["inspections_today"] = count_inspections_between(
                today, today + timedelta(days=1)
            )

        if self._can_read(user, Module.INCIDENTS):
            indicators["open_news"] = News.objects.filter(status__in=(
                News.Status.LEGACY_REPORTED,
                News.Status.REPORTED,
                News.Status.IN_REVIEW,
            )).count()
            incident_totals = dict(
                Incident.objects.values("severity")
                .annotate(total=Count("pk"))
                .values_list("severity", "total")
            )
            severities = [
                {
                    "severity": item.code,
                    "label": item.name,
                    "total": incident_totals.pop(item.code, 0),
                }
                for item in SeverityCatalog.objects.order_by("level", "name")
            ]
            severities.extend(
                {"severity": value, "label": value, "total": total}
                for value, total in sorted(incident_totals.items())
            )
            indicators["incidents_by_severity"] = severities

        if self._can_read(user, Module.REPORTS):
            indicators["equipment_by_status"] = equipment_counts_by_status()

        if self._can_read(user, Module.MAINTENANCE):
            indicators["maintenance_scheduled"] = Maintenance.objects.filter(
                status=Maintenance.Status.SCHEDULED
            ).count()
            indicators["maintenance_in_progress"] = Maintenance.objects.filter(
                status=Maintenance.Status.IN_PROGRESS
            ).count()

        if self._can_read(user, Module.SST):
            indicators["active_alerts"] = CriticalAlert.objects.filter(
                status=CriticalAlert.Status.PENDING,
                is_highlighted=True,
            ).count()

        response = Response({
            "generated_at": timezone.now(),
            "indicators": indicators,
        })
        # No server or intermediary cache: each request aggregates current data.
        response["Cache-Control"] = "no-store, max-age=0"
        response["Pragma"] = "no-cache"
        return response


# ==============================================================================
# HU-07: Configuración de parámetros del sistema y catálogos
# ==============================================================================
class SystemParameterView(APIView):
    def get_permissions(self):
        if self.request.method in ("GET", "HEAD", "OPTIONS"):
            return [IsAuthenticated()]
        return [IsAdministrator()]

    def get(self, request):
        params = SystemParameter.get_solo()
        return Response(SystemParameterSerializer(params).data)

    def put(self, request):
        params = SystemParameter.get_solo()
        serializer = SystemParameterSerializer(params, data=request.data, context={"request": request})
        serializer.is_valid(raise_exception=True)
        serializer.save()
        return Response(serializer.data)

    def patch(self, request):
        params = SystemParameter.get_solo()
        serializer = SystemParameterSerializer(
            params, data=request.data, partial=True, context={"request": request}
        )
        serializer.is_valid(raise_exception=True)
        serializer.save()
        return Response(serializer.data)


class SystemParameterHistoryView(APIView):
    permission_classes = (IsAdministrator,)

    def get(self, request):
        params = SystemParameter.get_solo()
        records = params.history.select_related("history_user").order_by("-history_date")[:50]
        return Response(SystemParameterHistorySerializer(records, many=True).data)


class NewsTypeCatalogViewSet(viewsets.ModelViewSet):
    queryset = NewsTypeCatalog.objects.all()
    serializer_class = NewsTypeCatalogSerializer

    def get_permissions(self):
        if self.request.method in ("GET", "HEAD", "OPTIONS"):
            return [IsAuthenticated()]
        return [IsAdministrator()]


class SeverityCatalogViewSet(viewsets.ModelViewSet):
    queryset = SeverityCatalog.objects.all()
    serializer_class = SeverityCatalogSerializer

    def get_permissions(self):
        if self.request.method in ("GET", "HEAD", "OPTIONS"):
            return [IsAuthenticated()]
        return [IsAdministrator()]


# ==============================================================================
# HU-16 & HU-17: Consulta y Evaluación de Novedades para Jefe de Taller
# ==============================================================================
class WorkshopNewsViewSet(viewsets.ReadOnlyModelViewSet):
    serializer_class = WorkshopNewsListSerializer
    permission_classes = (IsAuthenticated,)
    module = Module.INCIDENTS

    def get_queryset(self):
        user = self.request.user
        allowed = (
            user.is_admin
            or user.role in (User.Role.JEFE_TALLER, User.Role.SST)
            or user.access_level(Module.INCIDENTS) in (AccessLevel.VIEW, AccessLevel.MANAGE)
            or user.access_level(Module.MAINTENANCE) in (AccessLevel.VIEW, AccessLevel.MANAGE)
        )
        if not allowed:
            raise PermissionDenied("No tienes permisos para consultar novedades del taller.")

        qs = News.objects.select_related(
            "equipment__equipment_type",
            "reported_by",
            "source_inspection",
            "workshop_evaluation__evaluated_by",
        ).order_by("-reported_at")

        params = self.request.query_params
        equipo = params.get("equipo")
        if equipo:
            qs = qs.filter(equipment_id=equipo)

        estado = params.get("estado")
        if estado:
            if estado.lower() == "evaluada":
                qs = qs.filter(workshop_evaluation__decision=NewsEvaluation.Decision.APPROVE_MAINTENANCE)
            elif estado.lower() == "descartada":
                qs = qs.filter(workshop_evaluation__decision=NewsEvaluation.Decision.DISCARD)
            else:
                qs = qs.filter(status=estado)

        fecha_desde = params.get("fecha_desde")
        fecha_hasta = params.get("fecha_hasta")
        if fecha_desde:
            parsed = parse_date(fecha_desde)
            if not parsed:
                raise ValidationError({"fecha_desde": "Formato inválido. Usa YYYY-MM-DD."})
            qs = qs.filter(reported_at__date__gte=parsed)
        if fecha_hasta:
            parsed = parse_date(fecha_hasta)
            if not parsed:
                raise ValidationError({"fecha_hasta": "Formato inválido. Usa YYYY-MM-DD."})
            qs = qs.filter(reported_at__date__lte=parsed)

        solo_criticas = params.get("solo_criticas")
        if solo_criticas and solo_criticas.lower() in ("1", "true", "si"):
            # Mismo criterio que `originated_from_critical_item` del serializer y que
            # las alertas críticas: ítem crítico no conforme o resultado crítico.
            failed_critical_item = InspectionResponse.objects.filter(
                inspection_id=OuterRef("source_inspection_id"),
                item__is_critical=True,
                result=InspectionResponse.Result.DOES_NOT_COMPLY,
            )
            qs = qs.filter(
                Q(source_inspection__global_result=Inspection.GlobalResult.CRITICAL_FAILURE)
                | Q(Exists(failed_critical_item))
                | Q(notes__contains="[ÍTEM CRÍTICO]")
                | Q(notes__contains="[ITEM CRITICO]")
            )

        return qs

    @action(detail=True, methods=("post",), url_path="evaluate")
    def evaluate(self, request, pk=None):
        user = request.user
        if not (
            user.is_admin
            or user.role == User.Role.JEFE_TALLER
            or user.access_level(Module.MAINTENANCE) == AccessLevel.MANAGE
        ):
            raise PermissionDenied("Solo el Jefe de Taller o Administrador puede evaluar novedades.")

        news = self.get_object()
        serializer = EvaluateNewsSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        evaluation = serializer.save(news=news, user=user)
        return Response(
            NewsEvaluationSerializer(evaluation).data,
            status=status.HTTP_201_CREATED,
        )


# ==============================================================================
# HU-27: Seguimiento SST sobre reportes (Observaciones inmutables + Acciones)
# ==============================================================================
class SSTTrackingView(APIView):
    permission_classes = (HasSSTPermission,)

    def _get_or_create_tracking(self, record_type: str, record_id: int) -> SSTTracking:
        if record_type == SSTTracking.RecordType.NEWS:
            report = News.objects.filter(pk=record_id).first()
        elif record_type == SSTTracking.RecordType.INCIDENT:
            report = Incident.objects.filter(pk=record_id).first()
        else:
            raise ValidationError({"record_type": "Tipo de reporte inválido. Usa 'news' o 'incident'."})

        if not report:
            raise NotFound("El reporte indicado no existe.")

        tracking, _ = SSTTracking.objects.get_or_create(
            record_type=record_type,
            record_id=record_id,
            defaults={"equipment": report.equipment},
        )
        return tracking

    def _ensure_manage(self, request):
        if not (request.user.is_admin or request.user.access_level(Module.SST) == AccessLevel.MANAGE):
            raise PermissionDenied("Requieres permiso de gestión en SST para registrar seguimiento.")

    def get(self, request, record_type: str, record_id: int):
        tracking = self._get_or_create_tracking(record_type, record_id)
        return Response(SSTTrackingSerializer(tracking).data)


class SSTObservationCreateView(SSTTrackingView):
    def post(self, request, record_type: str, record_id: int):
        self._ensure_manage(request)
        tracking = self._get_or_create_tracking(record_type, record_id)
        if tracking.status == SSTTracking.Status.CLOSED:
            raise ValidationError("El seguimiento ya está cerrado y no admite más observaciones.")

        serializer = SSTObservationSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        obs = SSTObservation.objects.create(
            tracking=tracking,
            note=serializer.validated_data["note"],
            created_by=request.user,
        )
        if tracking.status == SSTTracking.Status.OPEN:
            tracking.status = SSTTracking.Status.IN_FOLLOWUP
            tracking.save(update_fields=["status", "updated_at"])

        # HU-33 CA4: Registrar seguimiento atiende alertas críticas activas del equipo
        attend_equipment_critical_alerts(
            equipment=tracking.equipment,
            user=request.user,
            source=f"Seguimiento SST #{tracking.pk}",
        )
        return Response(SSTObservationSerializer(obs).data, status=status.HTTP_201_CREATED)


class SSTActionCreateView(SSTTrackingView):
    def post(self, request, record_type: str, record_id: int):
        self._ensure_manage(request)
        tracking = self._get_or_create_tracking(record_type, record_id)
        if tracking.status == SSTTracking.Status.CLOSED:
            raise ValidationError("El seguimiento ya está cerrado.")

        serializer = SSTActionSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        action_obj = SSTAction.objects.create(
            tracking=tracking,
            created_by=request.user,
            **serializer.validated_data,
        )
        if tracking.status == SSTTracking.Status.OPEN:
            tracking.status = SSTTracking.Status.IN_FOLLOWUP
            tracking.save(update_fields=["status", "updated_at"])

        attend_equipment_critical_alerts(
            equipment=tracking.equipment,
            user=request.user,
            source=f"Acción SST #{tracking.pk}",
        )
        return Response(SSTActionSerializer(action_obj).data, status=status.HTTP_201_CREATED)


class SSTStatusUpdateView(SSTTrackingView):
    def post(self, request, record_type: str, record_id: int):
        self._ensure_manage(request)
        tracking = self._get_or_create_tracking(record_type, record_id)
        serializer = SSTTrackingStatusSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        new_status = serializer.validated_data["status"]
        closing_obs = serializer.validated_data["closing_observation"]
        if tracking.status == SSTTracking.Status.CLOSED:
            raise ValidationError("El seguimiento ya está cerrado.")

        tracking.status = new_status
        if new_status == SSTTracking.Status.CLOSED:
            tracking.closing_observation = closing_obs
            tracking.closed_by = request.user
            tracking.closed_at = timezone.now()
            SSTObservation.objects.create(
                tracking=tracking,
                note=closing_obs,
                is_closing=True,
                created_by=request.user,
            )
            # Sincroniza cierre en el reporte origen
            if tracking.record_type == SSTTracking.RecordType.NEWS:
                News.objects.filter(pk=tracking.record_id).update(status=News.Status.CLOSED)
            else:
                Incident.objects.filter(pk=tracking.record_id).update(status=Incident.Status.CLOSED)

        tracking.save()
        attend_equipment_critical_alerts(
            equipment=tracking.equipment,
            user=request.user,
            source=f"Estado SST #{tracking.pk}",
        )
        return Response(SSTTrackingSerializer(tracking).data)


# ==============================================================================
# HU-28: Consulta de estado de equipos para SST (solo lectura)
# ==============================================================================
class SSTEquipmentStatusViewSet(viewsets.ReadOnlyModelViewSet):
    serializer_class = SSTEquipmentStatusSerializer
    permission_classes = (HasSSTPermission,)
    lookup_value_regex = "[^/]+"

    def get_queryset(self):
        qs = Equipment.objects.select_related("equipment_type").order_by("identifier")
        params = self.request.query_params
        tipo = params.get("tipo") or params.get("equipment_type")
        if tipo:
            qs = qs.filter(equipment_type_id=tipo)

        estado = params.get("estado") or params.get("status")
        if estado:
            if estado == "con_falla_critica":
                qs = qs.filter(
                    critical_alerts__status=CriticalAlert.Status.PENDING
                ).distinct()
            else:
                qs = qs.filter(status=estado)
        return qs


class DocumentRequirementViewSet(viewsets.ModelViewSet):
    """Configuration of mandatory document categories; no defaults are assumed."""

    queryset = DocumentRequirement.objects.select_related("equipment_type")
    serializer_class = DocumentRequirementSerializer
    permission_classes = (HasModulePermission,)
    module = Module.DOCUMENTS
    filterset_fields = ("entity_type", "equipment_type", "operator_role", "category")


# ==============================================================================
# HU-29: Carga, consulta y reemplazo versionado de documentos
# ==============================================================================
class AssociatedDocumentViewSet(
    mixins.CreateModelMixin,
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    viewsets.GenericViewSet,
):
    serializer_class = AssociatedDocumentSerializer
    permission_classes = (HasModulePermission,)
    parser_classes = (MultiPartParser, FormParser)
    module = Module.DOCUMENTS
    filterset_fields = ("category", "equipment", "operator")
    search_fields = ("title",)

    def get_queryset(self):
        return AssociatedDocument.objects.select_related(
            "equipment", "operator", "created_by"
        ).prefetch_related("versions__uploaded_by")

    @action(detail=False, methods=("get",), url_path="pending")
    def pending(self, request):
        """Lists configured required categories that are missing or expired."""
        params = request.query_params
        entity_type = params.get("entity_type") or params.get("tipo_entidad")
        category = params.get("category") or params.get("categoria")
        reason = params.get("reason") or params.get("motivo")
        equipment_value = params.get("equipment") or params.get("equipo")
        operator_value = params.get("operator") or params.get("operario")
        search = (params.get("search") or params.get("q") or "").strip()

        if entity_type and entity_type not in DocumentRequirement.EntityType.values:
            raise ValidationError({"entity_type": "Usa 'equipment' o 'operator'."})
        if category and category not in AssociatedDocument.Category.values:
            raise ValidationError({"category": "La categoría documental no existe."})
        if reason and reason not in ("missing", "expired"):
            raise ValidationError({"reason": "Usa 'missing' o 'expired'."})
        if equipment_value and operator_value:
            raise ValidationError("No combines los filtros de equipo y operario.")
        if equipment_value and entity_type == DocumentRequirement.EntityType.OPERATOR:
            raise ValidationError("El filtro de equipo no es compatible con entity_type=operator.")
        if operator_value and entity_type == DocumentRequirement.EntityType.EQUIPMENT:
            raise ValidationError("El filtro de operario no es compatible con entity_type=equipment.")

        equipment = None
        if equipment_value:
            equipment = Equipment.objects.select_related("equipment_type").filter(
                pk=equipment_value
            ).first()
            if equipment is None:
                raise NotFound("El equipo no existe.")

        operator = None
        if operator_value:
            operator_qs = User.objects.filter(is_active=True)
            if operator_value.isdigit():
                operator_qs = operator_qs.filter(Q(pk=operator_value) | Q(document=operator_value))
            else:
                operator_qs = operator_qs.filter(document=operator_value)
            operator = operator_qs.first()
            if operator is None:
                raise NotFound("El operario no existe.")

        requirements = DocumentRequirement.objects.select_related("equipment_type")
        if entity_type:
            requirements = requirements.filter(entity_type=entity_type)
        if category:
            requirements = requirements.filter(category=category)
        if equipment is not None:
            requirements = requirements.filter(
                entity_type=DocumentRequirement.EntityType.EQUIPMENT,
                equipment_type=equipment.equipment_type,
            )
        if operator is not None:
            requirements = requirements.filter(
                entity_type=DocumentRequirement.EntityType.OPERATOR,
                operator_role=operator.role,
            )
        configured_requirements = list(requirements)
        today = timezone.localdate()
        rows = []

        equipment_requirements = {}
        operator_requirements = {}
        for requirement in configured_requirements:
            if requirement.entity_type == DocumentRequirement.EntityType.EQUIPMENT:
                equipment_requirements.setdefault(requirement.equipment_type_id, []).append(requirement)
            else:
                operator_requirements.setdefault(requirement.operator_role, []).append(requirement)

        equipment_qs = Equipment.objects.select_related("equipment_type")
        if equipment is not None:
            equipment_qs = equipment_qs.filter(pk=equipment.pk)
        if search and (entity_type in (None, DocumentRequirement.EntityType.EQUIPMENT)):
            equipment_qs = equipment_qs.filter(
                Q(identifier__icontains=search) | Q(plate__icontains=search) | Q(model__icontains=search)
            )
        if entity_type != DocumentRequirement.EntityType.OPERATOR and operator is None:
            for item in equipment_qs:
                for requirement in equipment_requirements.get(item.equipment_type_id, []):
                    rows.extend(self._pending_requirement_rows(
                        requirement, equipment=item, today=today
                    ))

        operator_qs = User.objects.filter(is_active=True)
        if operator is not None:
            operator_qs = operator_qs.filter(pk=operator.pk)
        if search and (entity_type in (None, DocumentRequirement.EntityType.OPERATOR)):
            operator_qs = operator_qs.filter(
                Q(full_name__icontains=search) | Q(document__icontains=search)
            )
        if entity_type != DocumentRequirement.EntityType.EQUIPMENT and equipment is None:
            roles = list(operator_requirements)
            operator_qs = operator_qs.filter(role__in=roles)
            for item in operator_qs:
                for requirement in operator_requirements.get(item.role, []):
                    rows.extend(self._pending_requirement_rows(
                        requirement, operator=item, today=today
                    ))

        if reason:
            rows = [row for row in rows if row["reason"] == reason]
        rows.sort(key=lambda row: (
            row["entity_type"], str(row["entity"]["id"]), row["category"]
        ))
        missing_count = sum(row["reason"] == "missing" for row in rows)
        expired_count = sum(row["reason"] == "expired" for row in rows)
        return Response({
            "count": len(rows),
            "missing_count": missing_count,
            "expired_count": expired_count,
            "requirements_configured": bool(configured_requirements),
            "results": rows,
        })

    @staticmethod
    def _pending_requirement_rows(requirement, *, today, equipment=None, operator=None):
        category_display = dict(AssociatedDocument.Category.choices).get(requirement.category, requirement.category)
        documents = AssociatedDocument.objects.filter(category=requirement.category)
        if equipment is not None:
            documents = documents.filter(equipment=equipment)
            entity = {"id": equipment.identifier, "name": equipment.identifier}
            entity_type = DocumentRequirement.EntityType.EQUIPMENT
        else:
            documents = documents.filter(operator=operator)
            entity = {"id": operator.pk, "name": operator.full_name, "document": operator.document}
            entity_type = DocumentRequirement.EntityType.OPERATOR
        documents = list(documents.order_by("-created_at", "-pk"))
        if any(document.expiration_date is None or document.expiration_date >= today for document in documents):
            return []
        expired = next((document for document in documents if document.expiration_date is not None), None)
        return [{
            "requirement_id": requirement.pk,
            "entity_type": entity_type,
            "entity": entity,
            "category": requirement.category,
            "category_display": category_display,
            "reason": "expired" if expired else "missing",
            "document_id": expired.pk if expired else None,
            "document_name": expired.title if expired else None,
            "expiration_date": expired.expiration_date if expired else None,
            "document_status": "Vencido" if expired else None,
        }]

    @action(detail=False, methods=("get",), url_path="grouped")
    def grouped(self, request):
        """Consulta documental organizada por categoría para un equipo u operario."""
        equipment = request.query_params.get("equipment") or request.query_params.get("equipo")
        operator = request.query_params.get("operator") or request.query_params.get("operario")
        if bool(equipment) == bool(operator):
            raise ValidationError("Indica exactamente un equipo o un operario.")

        queryset = self.get_queryset()
        if equipment:
            if not Equipment.objects.filter(pk=equipment).exists():
                raise NotFound("El equipo no existe.")
            target = {"type": "equipment", "id": equipment}
            documents = queryset.filter(equipment_id=equipment)
        else:
            from accounts.models import User
            from django.db.models import Q

            if not operator.isdigit():
                match = User.objects.filter(document=operator).first()
            else:
                match = User.objects.filter(Q(pk=operator) | Q(document=operator)).first()
            if match is None:
                raise NotFound("El operario no existe.")
            target = {"type": "operator", "id": match.pk, "name": match.full_name}
            documents = queryset.filter(operator=match)

        serialized = self.get_serializer(documents, many=True).data
        categories = {}
        for document in serialized:
            category = document["category"]
            categories.setdefault(category, {
                "category": category,
                "category_display": document["category_display"],
                "documents": [],
            })["documents"].append(document)
        return Response({"target": target, "categories": list(categories.values())})

    def _document_file_response(self, *, as_attachment, version_number=None):
        document = self.get_object()
        version_number = version_number or document.current_version
        version = document.versions.filter(version=version_number).first()
        if version is None or not version.file:
            raise NotFound("El archivo del documento no está disponible.")
        try:
            if not version.file.storage.exists(version.file.name):
                raise NotFound("El archivo del documento no está disponible.")
            file_handle = version.file.open("rb")
        except (OSError, ValueError):
            raise NotFound("El archivo del documento no está disponible.")
        filename = version.original_filename or version.file.name.rsplit("/", 1)[-1]
        content_type = mimetypes.guess_type(filename)[0] or "application/octet-stream"
        return FileResponse(
            file_handle,
            as_attachment=as_attachment,
            filename=filename,
            content_type=content_type,
        )

    @action(detail=True, methods=("get",), url_path="view")
    def view_file(self, request, pk=None):
        return self._document_file_response(as_attachment=False)

    @action(detail=True, methods=("get",), url_path="download")
    def download(self, request, pk=None):
        return self._document_file_response(as_attachment=True)

    @action(
        detail=True, methods=("get",),
        url_path=r"versions/(?P<version_number>\d+)/view",
    )
    def view_version(self, request, pk=None, version_number=None):
        return self._document_file_response(
            as_attachment=False, version_number=version_number
        )

    @action(
        detail=True, methods=("get",),
        url_path=r"versions/(?P<version_number>\d+)/download",
    )
    def download_version(self, request, pk=None, version_number=None):
        return self._document_file_response(
            as_attachment=True, version_number=version_number
        )

    @action(detail=False, methods=("get",), url_path="expiring")
    def expiring(self, request):
        today = timezone.localdate()
        days = SystemParameter.get_solo().alert_advance_days
        documents = self.filter_queryset(self.get_queryset()).filter(
            expiration_date__gte=today,
            expiration_date__lte=today + timedelta(days=days),
        )
        return Response(self.get_serializer(documents, many=True).data)

    @extend_schema(
        request={"multipart/form-data": AssociatedDocumentSerializer},
        responses=AssociatedDocumentSerializer,
    )
    def create(self, request, *args, **kwargs):
        return super().create(request, *args, **kwargs)

    @extend_schema(
        request={"multipart/form-data": ReplaceDocumentSerializer},
        responses=AssociatedDocumentSerializer,
    )
    @action(detail=True, methods=("post",), url_path="replace")
    def replace(self, request, pk=None):
        document = self.get_object()
        serializer = ReplaceDocumentSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        serializer.save(document=document, user=request.user)
        updated_doc = self.get_object()
        return Response(
            AssociatedDocumentSerializer(updated_doc, context={"request": request}).data,
            status=status.HTTP_200_OK,
        )

# ==============================================================================
# HU-32 & HU-33: Notificaciones y Alertas Tempranas Críticas
# ==============================================================================
class NotificationViewSet(viewsets.ReadOnlyModelViewSet):
    serializer_class = NotificationSerializer
    permission_classes = (IsAuthenticated,)

    def get_queryset(self):
        qs = Notification.objects.filter(recipient=self.request.user)
        unread_only = self.request.query_params.get("unread")
        if unread_only and unread_only.lower() in ("1", "true", "si"):
            qs = qs.filter(is_read=False)
        return qs

    @action(detail=False, methods=("get",), url_path="unread-count")
    def unread_count(self, request):
        count = Notification.objects.filter(recipient=request.user, is_read=False).count()
        return Response({"unread_count": count})

    @action(detail=True, methods=("post",), url_path="mark-read")
    def mark_read(self, request, pk=None):
        notification = self.get_object()
        if not notification.is_read:
            notification.is_read = True
            notification.read_at = timezone.now()
            notification.save(update_fields=["is_read", "read_at"])
        return Response(NotificationSerializer(notification).data)

    @action(detail=False, methods=("post",), url_path="mark-all-read")
    def mark_all_read(self, request):
        updated = Notification.objects.filter(
            recipient=request.user, is_read=False
        ).update(is_read=True, read_at=timezone.now())
        return Response({"marked_read": updated})


class CriticalAlertViewSet(viewsets.ReadOnlyModelViewSet):
    serializer_class = CriticalAlertSerializer
    permission_classes = (IsAuthenticated,)

    def get_queryset(self):
        user = self.request.user
        allowed = (
            user.is_admin
            or user.role in (User.Role.SST, User.Role.JEFE_TALLER)
            or user.access_level(Module.SST) in (AccessLevel.VIEW, AccessLevel.MANAGE)
            or user.access_level(Module.MAINTENANCE) in (AccessLevel.VIEW, AccessLevel.MANAGE)
        )
        if not allowed:
            raise PermissionDenied("No tienes acceso a las alertas críticas.")

        qs = CriticalAlert.objects.select_related(
            "equipment__equipment_type", "reported_by", "attended_by"
        )
        status_filter = self.request.query_params.get("status")
        if status_filter:
            qs = qs.filter(status=status_filter)
        return qs

    @action(detail=False, methods=("get",))
    def active(self, request):
        """Alertas pendientes que deben mostrarse destacadas en la interfaz hasta ser atendidas."""
        qs = self.get_queryset().filter(
            status=CriticalAlert.Status.PENDING, is_highlighted=True
        )
        return Response(CriticalAlertSerializer(qs, many=True).data)
