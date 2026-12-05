from datetime import timedelta

from django.db.models import Q
from django.utils import timezone
from django.utils.dateparse import parse_date
from rest_framework import mixins, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.models import AccessLevel, Module, User
from accounts.permissions import HasModulePermission, HasSSTPermission, IsAdministrator
from catalog.models import Equipment
from inspections.models import Inspection
from operational_reports.models import Incident, News

from drf_spectacular.utils import extend_schema
from rest_framework.parsers import FormParser, MultiPartParser

from .models import (
    AssociatedDocument,
    CriticalAlert,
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
            qs = qs.filter(
                Q(source_inspection__global_result=Inspection.GlobalResult.CRITICAL_FAILURE)
                | Q(notes__icontains="ÍTEM CRÍTICO")
                | Q(notes__icontains="ITEM CRITICO")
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