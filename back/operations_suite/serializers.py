from datetime import date, timedelta
from django.contrib.contenttypes.models import ContentType
from django.db import transaction
from django.utils import timezone
from django.utils.text import slugify
from rest_framework import serializers
from common.evidence import evidence_file_error

from accounts.models import RoleModel, User
from catalog.models import Equipment
from inspections.models import Evidence as InspectionEvidence, Inspection, InspectionResponse
from maintenance.models import Maintenance
from operational_reports.models import Evidence as OperationalEvidence, Incident, News

from .models import (
    AssociatedDocument,
    AssociatedDocumentVersion,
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
from .signals import attend_equipment_critical_alerts


# ==============================================================================
# HU-07: Parámetros del sistema y catálogos
# ==============================================================================
class SystemParameterSerializer(serializers.ModelSerializer):
    updated_by_name = serializers.CharField(source="updated_by.full_name", read_only=True)

    class Meta:
        model = SystemParameter
        fields = (
            "id",
            "session_inactivity_minutes",
            "alert_advance_days",
            "max_evidence_size_mb",
            "allowed_evidence_formats",
            "updated_at",
            "updated_by",
            "updated_by_name",
        )
        read_only_fields = ("id", "updated_at", "updated_by", "updated_by_name")

    def validate_session_inactivity_minutes(self, value):
        if not 5 <= value <= 480:
            raise serializers.ValidationError("La inactividad de sesión debe estar entre 5 y 480 minutos.")
        return value

    def validate_alert_advance_days(self, value):
        if not 1 <= value <= 365:
            raise serializers.ValidationError("Los días de anticipación deben estar entre 1 y 365.")
        return value

    def validate_max_evidence_size_mb(self, value):
        if not 1 <= value <= 50:
            raise serializers.ValidationError("El tamaño máximo de evidencia debe estar entre 1 y 50 MB.")
        return value

    def validate_allowed_evidence_formats(self, value):
        if not isinstance(value, list) or not value:
            raise serializers.ValidationError("Indica al menos un formato permitido.")
        allowed_pool = {"pdf", "jpg", "jpeg", "png", "webp"}
        cleaned = []
        for fmt in value:
            ext = str(fmt).strip().lower().lstrip(".")
            if ext not in allowed_pool:
                raise serializers.ValidationError(f"Formato no soportado: {fmt}.")
            if ext not in cleaned:
                cleaned.append(ext)
        return cleaned

    def update(self, instance, validated_data):
        request = self.context.get("request")
        if request and request.user.is_authenticated:
            instance.updated_by = request.user
        return super().update(instance, validated_data)


class SystemParameterHistorySerializer(serializers.Serializer):
    history_id = serializers.IntegerField()
    history_date = serializers.DateTimeField()
    history_user = serializers.SerializerMethodField()
    session_inactivity_minutes = serializers.IntegerField()
    alert_advance_days = serializers.IntegerField()
    max_evidence_size_mb = serializers.IntegerField()
    allowed_evidence_formats = serializers.JSONField()

    def get_history_user(self, obj):
        return obj.history_user.full_name if obj.history_user else None


class NewsTypeCatalogSerializer(serializers.ModelSerializer):
    code = serializers.SlugField(required=False)

    class Meta:
        model = NewsTypeCatalog
        fields = ("id", "code", "name", "description", "is_active")
        read_only_fields = ("id",)

    def validate_name(self, value):
        value = value.strip()
        if not value:
            raise serializers.ValidationError("El nombre es obligatorio.")
        qs = NewsTypeCatalog.objects.filter(name__iexact=value)
        if self.instance:
            qs = qs.exclude(pk=self.instance.pk)
        if qs.exists():
            raise serializers.ValidationError("Ya existe un tipo de novedad con ese nombre.")
        return value

    def create(self, validated_data):
        if not validated_data.get("code"):
            base = slugify(validated_data["name"]).replace("-", "_")[:32] or "tipo"
            code, idx = base, 2
            while NewsTypeCatalog.objects.filter(code=code).exists():
                code, idx = f"{base}_{idx}", idx + 1
            validated_data["code"] = code
        return super().create(validated_data)


class SeverityCatalogSerializer(serializers.ModelSerializer):
    code = serializers.SlugField(required=False)

    class Meta:
        model = SeverityCatalog
        fields = ("id", "code", "name", "level", "color_hex", "is_active")
        read_only_fields = ("id",)

    def validate_name(self, value):
        value = value.strip()
        if not value:
            raise serializers.ValidationError("El nombre es obligatorio.")
        qs = SeverityCatalog.objects.filter(name__iexact=value)
        if self.instance:
            qs = qs.exclude(pk=self.instance.pk)
        if qs.exists():
            raise serializers.ValidationError("Ya existe una severidad con ese nombre.")
        return value

    def create(self, validated_data):
        if not validated_data.get("code"):
            base = slugify(validated_data["name"]).replace("-", "_")[:32] or "sev"
            code, idx = base, 2
            while SeverityCatalog.objects.filter(code=code).exists():
                code, idx = f"{base}_{idx}", idx + 1
            validated_data["code"] = code
        return super().create(validated_data)


# ==============================================================================
# HU-16 & HU-17: Consulta y Evaluación de Novedades por Jefe de Taller
# ==============================================================================
class NewsEvaluationSerializer(serializers.ModelSerializer):
    evaluated_by_name = serializers.CharField(source="evaluated_by.full_name", read_only=True)
    decision_display = serializers.CharField(source="get_decision_display", read_only=True)
    maintenance_type_display = serializers.CharField(
        source="get_maintenance_type_display", read_only=True
    )

    class Meta:
        model = NewsEvaluation
        fields = (
            "id",
            "decision",
            "decision_display",
            "maintenance_type",
            "maintenance_type_display",
            "justification",
            "generated_maintenance",
            "evaluated_by",
            "evaluated_by_name",
            "evaluated_at",
        )


class WorkshopNewsListSerializer(serializers.ModelSerializer):
    equipment_code = serializers.CharField(source="equipment.identifier", read_only=True)
    equipment_type_name = serializers.CharField(
        source="equipment.equipment_type.name", read_only=True
    )
    operator_id = serializers.IntegerField(source="reported_by_id", read_only=True)
    operator_name = serializers.CharField(source="reported_by.full_name", read_only=True)
    type_display = serializers.SerializerMethodField()
    estado = serializers.SerializerMethodField()
    originated_from_critical_item = serializers.SerializerMethodField()
    critical_items = serializers.SerializerMethodField()
    evidences = serializers.SerializerMethodField()
    evaluation = NewsEvaluationSerializer(source="workshop_evaluation", read_only=True)
    maintenance_id = serializers.SerializerMethodField()

    class Meta:
        model = News
        fields = (
            "id",
            "equipment",
            "equipment_code",
            "equipment_type_name",
            "type",
            "type_display",
            "description",
            "notes",
            "reported_at",
            "operator_id",
            "operator_name",
            "status",
            "estado",
            "originated_from_critical_item",
            "critical_items",
            "evidences",
            "evaluation",
            "maintenance_id",
        )

    def get_maintenance_id(self, obj):
        return obj.maintenances.order_by("-created_at").values_list("pk", flat=True).first()

    def get_estado(self, obj):
        if hasattr(obj, "workshop_evaluation"):
            return "Evaluada"
        return obj.get_status_display()

    def get_type_display(self, obj):
        catalog = NewsTypeCatalog.objects.filter(code=obj.type).first()
        return catalog.name if catalog else obj.get_type_display()

    def _related_critical_inspection(self, obj):
        if not hasattr(obj, "_cached_crit_inspection"):
            obj._cached_crit_inspection = obj.source_inspection
        return obj._cached_crit_inspection

    def get_originated_from_critical_item(self, obj) -> bool:
        if "[ÍTEM CRÍTICO]" in (obj.notes or "") or "[ITEM CRITICO]" in (obj.notes or ""):
            return True
        insp = self._related_critical_inspection(obj)
        if insp is None:
            return False
        # Solo es crítica si la inspección de origen falló en un ítem crítico o quedó
        # con resultado crítico (el mismo criterio de las alertas críticas). Una
        # inspección con fallas solo en ítems no críticos no la vuelve crítica.
        return (
            insp.global_result == Inspection.GlobalResult.CRITICAL_FAILURE
            or bool(self.get_critical_items(obj))
        )

    def get_critical_items(self, obj) -> list[dict]:
        if not hasattr(obj, "_cached_critical_items"):
            insp = self._related_critical_inspection(obj)
            failed = [] if not insp else InspectionResponse.objects.filter(
                inspection=insp,
                item__is_critical=True,
                result=InspectionResponse.Result.DOES_NOT_COMPLY,
            ).select_related("item")
            obj._cached_critical_items = [{"identifier": r.item.identifier, "name": r.item.name} for r in failed]
        return obj._cached_critical_items

    def get_evidences(self, obj) -> list[dict]:
        ct_news = ContentType.objects.get_for_model(News)
        op_evs = OperationalEvidence.objects.filter(
            content_type=ct_news, object_id=obj.pk
        ).select_related("uploaded_by")
        result = [
            {
                "id": ev.id,
                "source": "operational_report",
                "file": ev.file.url if ev.file else None,
                "uploaded_by": ev.uploaded_by.full_name,
                "uploaded_at": ev.uploaded_at,
            }
            for ev in op_evs
        ]
        # Si viene de una inspección crítica del día, incluir también sus evidencias
        insp = self._related_critical_inspection(obj)
        if insp:
            ct_insp = ContentType.objects.get_for_model(Inspection)
            insp_evs = InspectionEvidence.objects.filter(
                content_type=ct_insp, object_id=insp.pk
            ).select_related("uploaded_by")
            for ev in insp_evs:
                result.append(
                    {
                        "id": ev.id,
                        "source": "inspection",
                        "file": ev.file.url if ev.file else None,
                        "uploaded_by": ev.uploaded_by.full_name,
                        "uploaded_at": ev.uploaded_at,
                    }
                )
        return result


class EvaluateNewsSerializer(serializers.Serializer):
    decision = serializers.ChoiceField(choices=NewsEvaluation.Decision.choices)
    maintenance_type = serializers.ChoiceField(
        choices=Maintenance.MaintenanceType.choices,
        required=False,
        allow_blank=True,
    )
    justification = serializers.CharField(required=False, allow_blank=True, default="")
    scheduled_date = serializers.DateField(required=False)
    priority = serializers.ChoiceField(
        choices=Maintenance.Priority.choices,
        required=False,
        default=Maintenance.Priority.HIGH,
    )

    def validate(self, attrs):
        decision = attrs["decision"]
        justification = attrs.get("justification", "").strip()
        maintenance_type = attrs.get("maintenance_type", "")

        if decision == NewsEvaluation.Decision.DISCARD:
            if not justification:
                raise serializers.ValidationError(
                    {"justification": "Descartar una novedad exige una justificación obligatoria."}
                )
        else:
            if not maintenance_type:
                raise serializers.ValidationError(
                    {"maintenance_type": "Selecciona el tipo de mantenimiento (preventivo o correctivo)."}
                )
        attrs["justification"] = justification
        return attrs

    @transaction.atomic
    def save(self, news: News, user):
        if hasattr(news, "workshop_evaluation"):
            raise serializers.ValidationError("Esta novedad ya fue evaluada.")

        decision = self.validated_data["decision"]
        maintenance = None
        # Si la novedad ya tiene un mantenimiento abierto (programado a mano antes de
        # evaluarla), la evaluación lo reutiliza en lugar de crear uno duplicado.
        open_maintenance = (
            news.maintenances.filter(
                status__in=(Maintenance.Status.SCHEDULED, Maintenance.Status.IN_PROGRESS)
            )
            .order_by("-created_at", "-pk")
            .first()
        )
        if decision == NewsEvaluation.Decision.DISCARD and open_maintenance:
            raise serializers.ValidationError(
                {
                    "decision": (
                        f"La novedad tiene el mantenimiento #{open_maintenance.pk} abierto. "
                        "Cancélalo antes de descartarla."
                    )
                }
            )

        if decision == NewsEvaluation.Decision.APPROVE_MAINTENANCE:
            maintenance = open_maintenance or Maintenance.objects.create(
                equipment=news.equipment,
                maintenance_type=self.validated_data["maintenance_type"],
                scheduled_date=self.validated_data.get("scheduled_date") or timezone.localdate(),
                priority=self.validated_data.get("priority", Maintenance.Priority.HIGH),
                # La evaluación del jefe de taller describe el trabajo a realizar.
                description=self.validated_data["justification"],
                created_by=user,
                novedad=news,
            )
            news.status = News.Status.IN_REVIEW
        else:
            news.status = News.Status.CLOSED

        news.save(update_fields=["status"])

        evaluation = NewsEvaluation.objects.create(
            news=news,
            decision=decision,
            maintenance_type=self.validated_data.get("maintenance_type", ""),
            justification=self.validated_data["justification"],
            generated_maintenance=maintenance,
            evaluated_by=user,
        )

        # HU-33 CA4: Al registrar evaluación, marcar atendidas alertas críticas del equipo
        attend_equipment_critical_alerts(
            equipment=news.equipment,
            user=user,
            source=f"Evaluación de novedad #{news.pk}",
        )
        return evaluation


# ==============================================================================
# HU-27: Seguimiento SST (Observaciones inmutables, Acciones y Cierre)
# ==============================================================================
class SSTObservationSerializer(serializers.ModelSerializer):
    created_by_name = serializers.CharField(source="created_by.full_name", read_only=True)

    class Meta:
        model = SSTObservation
        fields = ("id", "note", "is_closing", "created_by", "created_by_name", "created_at")
        read_only_fields = ("id", "is_closing", "created_by", "created_by_name", "created_at")

    def validate_note(self, value):
        if not value.strip():
            raise serializers.ValidationError("La observación no puede estar vacía.")
        return value.strip()


class SSTActionSerializer(serializers.ModelSerializer):
    responsible_name = serializers.CharField(source="responsible.full_name", read_only=True)
    created_by_name = serializers.CharField(source="created_by.full_name", read_only=True)

    class Meta:
        model = SSTAction
        fields = (
            "id",
            "description",
            "responsible",
            "responsible_name",
            "commitment_date",
            "completed",
            "created_by",
            "created_by_name",
            "created_at",
        )
        read_only_fields = ("id", "created_by", "created_by_name", "created_at")

    def validate_description(self, value):
        if not value.strip():
            raise serializers.ValidationError("La descripción de la acción es obligatoria.")
        return value.strip()

    def validate_responsible(self, user):
        if not user.is_active:
            raise serializers.ValidationError("El responsable debe ser un usuario activo.")
        if user.role != User.Role.JEFE_TALLER:
            raise serializers.ValidationError("El responsable debe tener el rol Jefe de Taller.")
        return user


class SSTTrackingStatusSerializer(serializers.Serializer):
    status = serializers.ChoiceField(choices=SSTTracking.Status.choices)
    closing_observation = serializers.CharField(required=False, allow_blank=True, default="")

    def validate(self, attrs):
        if attrs["status"] == SSTTracking.Status.CLOSED:
            if not attrs.get("closing_observation", "").strip():
                raise serializers.ValidationError(
                    {"closing_observation": "Cerrar el seguimiento exige una observación de cierre."}
                )
        attrs["closing_observation"] = attrs.get("closing_observation", "").strip()
        return attrs


class SSTTrackingSerializer(serializers.ModelSerializer):
    status_display = serializers.CharField(source="get_status_display", read_only=True)
    observations = SSTObservationSerializer(many=True, read_only=True)
    actions = SSTActionSerializer(many=True, read_only=True)
    closed_by_name = serializers.CharField(source="closed_by.full_name", read_only=True)

    class Meta:
        model = SSTTracking
        fields = (
            "id",
            "record_type",
            "record_id",
            "equipment",
            "status",
            "status_display",
            "closing_observation",
            "closed_by",
            "closed_by_name",
            "closed_at",
            "created_at",
            "updated_at",
            "observations",
            "actions",
        )


# ==============================================================================
# HU-28: Consulta del estado operativo de los equipos para SST
# ==============================================================================
class SSTEquipmentStatusSerializer(serializers.ModelSerializer):
    equipment_type_name = serializers.CharField(source="equipment_type.name", read_only=True)
    status_display = serializers.SerializerMethodField()
    has_critical_failure = serializers.SerializerMethodField()
    last_inspection = serializers.SerializerMethodField()
    active_maintenance = serializers.SerializerMethodField()

    class Meta:
        model = Equipment
        fields = (
            "identifier",
            "plate",
            "equipment_type",
            "equipment_type_name",
            "model",
            "status",
            "status_display",
            "has_critical_failure",
            "last_inspection",
            "active_maintenance",
        )

    def get_has_critical_failure(self, obj) -> bool:
        return CriticalAlert.objects.filter(
            equipment=obj, status=CriticalAlert.Status.PENDING
        ).exists()

    def get_status_display(self, obj) -> str:
        # HU-33 CA3: Si tiene falla crítica activa, se muestra claramente
        if self.get_has_critical_failure(obj):
            return "Con falla crítica"
        return obj.get_status_display()

    def get_last_inspection(self, obj) -> dict | None:
        insp = (
            Inspection.objects.filter(equipment=obj, status=Inspection.Status.COMPLETED)
            .select_related("performed_by")
            .order_by("-performed_at")
            .first()
        )
        if not insp:
            return None
        return {
            "id": insp.id,
            "performed_at": insp.performed_at,
            "performed_by": insp.performed_by.full_name,
            "global_result": insp.global_result,
            "global_result_display": insp.get_global_result_display(),
        }

    def get_active_maintenance(self, obj) -> dict | None:
        maint = (
            Maintenance.objects.filter(
                equipment=obj,
                status__in=(Maintenance.Status.SCHEDULED, Maintenance.Status.IN_PROGRESS),
            )
            .order_by("scheduled_date")
            .first()
        )
        if not maint:
            return None
        return {
            "id": maint.id,
            "maintenance_type": maint.maintenance_type,
            "maintenance_type_display": maint.get_maintenance_type_display(),
            "status": maint.status,
            "status_display": maint.get_status_display(),
            "scheduled_date": maint.scheduled_date,
            "priority": maint.priority,
            "readonly_url": f"/api/maintenance/{maint.id}/",
        }


# ==============================================================================
# HU-29: Documentos asociados a equipos y operarios
# ==============================================================================
class AssociatedDocumentVersionSerializer(serializers.ModelSerializer):
    file_url = serializers.SerializerMethodField()
    download_url = serializers.SerializerMethodField()
    uploaded_by_name = serializers.CharField(source="uploaded_by.full_name", read_only=True)

    class Meta:
        model = AssociatedDocumentVersion
        fields = (
            "id",
            "version",
            "file_url",
            "download_url",
            "original_filename",
            "file_size",
            "issue_date",
            "expiration_date",
            "uploaded_by",
            "uploaded_by_name",
            "uploaded_at",
        )

    def get_file_url(self, obj) -> str:
        return f"/api/suite/documents/{obj.document_id}/versions/{obj.version}/view/"

    def get_download_url(self, obj) -> str:
        return f"/api/suite/documents/{obj.document_id}/versions/{obj.version}/download/"


def _validate_document_file(file):
    error = evidence_file_error(file)
    if error:
        raise serializers.ValidationError(error)


class DocumentRequirementSerializer(serializers.ModelSerializer):
    equipment_type_name = serializers.CharField(source="equipment_type.name", read_only=True)
    category_display = serializers.CharField(source="get_category_display", read_only=True)

    class Meta:
        model = DocumentRequirement
        fields = (
            "id", "entity_type", "equipment_type", "equipment_type_name",
            "operator_role", "category", "category_display",
        )
        read_only_fields = ("id",)

    def validate(self, attrs):
        entity_type = attrs.get("entity_type", getattr(self.instance, "entity_type", None))
        equipment_type = attrs.get("equipment_type", getattr(self.instance, "equipment_type", None))
        operator_role = attrs.get("operator_role", getattr(self.instance, "operator_role", ""))
        category = attrs.get("category", getattr(self.instance, "category", None))
        if entity_type == DocumentRequirement.EntityType.EQUIPMENT:
            if equipment_type is None or operator_role:
                raise serializers.ValidationError(
                    "Los requisitos de equipo requieren tipo de equipo y no aceptan rol de operario."
                )
        elif entity_type == DocumentRequirement.EntityType.OPERATOR:
            if equipment_type is not None or not operator_role:
                raise serializers.ValidationError(
                    "Los requisitos de operario requieren un rol y no aceptan tipo de equipo."
                )
            if operator_role not in User.Role.values and not RoleModel.objects.filter(code=operator_role).exists():
                raise serializers.ValidationError({"operator_role": "El rol indicado no existe."})
        else:
            raise serializers.ValidationError({"entity_type": "Tipo de entidad inválido."})

        duplicates = DocumentRequirement.objects.filter(entity_type=entity_type, category=category)
        if entity_type == DocumentRequirement.EntityType.EQUIPMENT:
            duplicates = duplicates.filter(equipment_type=equipment_type)
        else:
            duplicates = duplicates.filter(operator_role=operator_role)
        if self.instance:
            duplicates = duplicates.exclude(pk=self.instance.pk)
        if duplicates.exists():
            raise serializers.ValidationError("Ese requisito ya está configurado para la entidad.")
        return attrs


class AssociatedDocumentSerializer(serializers.ModelSerializer):
    file = serializers.FileField(write_only=True, required=True)
    category_display = serializers.CharField(source="get_category_display", read_only=True)
    equipment_code = serializers.CharField(source="equipment.identifier", read_only=True)
    operator_name = serializers.CharField(source="operator.full_name", read_only=True)
    created_by_name = serializers.CharField(source="created_by.full_name", read_only=True)
    versions = AssociatedDocumentVersionSerializer(many=True, read_only=True)
    is_expired = serializers.SerializerMethodField()
    validity_status = serializers.SerializerMethodField()
    view_url = serializers.SerializerMethodField()
    download_url = serializers.SerializerMethodField()
    expires_within_alert_window = serializers.SerializerMethodField()

    class Meta:
        model = AssociatedDocument
        fields = (
            "id",
            "title",
            "category",
            "category_display",
            "equipment",
            "equipment_code",
            "operator",
            "operator_name",
            "issue_date",
            "expiration_date",
            "is_expired",
            "validity_status",
            "expires_within_alert_window",
            "current_version",
            "created_by",
            "created_by_name",
            "created_at",
            "file",
            "versions",
            "view_url",
            "download_url",
        )
        read_only_fields = ("id", "current_version", "created_by", "created_at")

    def get_is_expired(self, obj) -> bool:
        return bool(obj.expiration_date and obj.expiration_date < timezone.localdate())

    def get_validity_status(self, obj) -> str | None:
        if obj.expiration_date is None:
            return None
        return "Vencido" if obj.expiration_date < timezone.localdate() else "Vigente"

    def get_view_url(self, obj) -> str:
        return f"/api/suite/documents/{obj.pk}/view/"

    def get_download_url(self, obj) -> str:
        return f"/api/suite/documents/{obj.pk}/download/"

    def get_expires_within_alert_window(self, obj) -> bool:
        if not obj.expiration_date:
            return False
        days = self.context.get("alert_advance_days")
        if days is None:
            days = SystemParameter.get_solo().alert_advance_days
            self.context["alert_advance_days"] = days
        today = timezone.localdate()
        return today <= obj.expiration_date <= today + timedelta(days=days)

    def validate_file(self, value):
        _validate_document_file(value)
        return value

    def validate(self, attrs):
        equipment = attrs.get("equipment")
        operator = attrs.get("operator")
        if bool(equipment) == bool(operator):
            raise serializers.ValidationError(
                "Debes asociar el documento exactamente a un equipo o a un operario (no ambos ni ninguno)."
            )
        issue_date = attrs.get("issue_date")
        expiration_date = attrs.get("expiration_date")
        if issue_date and expiration_date and expiration_date < issue_date:
            raise serializers.ValidationError(
                {"expiration_date": "La fecha de vencimiento no puede ser anterior a la emisión."}
            )
        return attrs

    @transaction.atomic
    def create(self, validated_data):
        uploaded_file = validated_data.pop("file")
        user = self.context["request"].user
        doc = AssociatedDocument.objects.create(
            created_by=user,
            current_version=1,
            **validated_data,
        )
        AssociatedDocumentVersion.objects.create(
            document=doc,
            version=1,
            file=uploaded_file,
            original_filename=uploaded_file.name,
            file_size=uploaded_file.size,
            issue_date=doc.issue_date,
            expiration_date=doc.expiration_date,
            uploaded_by=user,
        )
        return doc


class ReplaceDocumentSerializer(serializers.Serializer):
    file = serializers.FileField(required=True)
    issue_date = serializers.DateField(required=True)
    expiration_date = serializers.DateField(required=False, allow_null=True)

    def validate_file(self, value):
        _validate_document_file(value)
        return value

    def validate(self, attrs):
        if attrs.get("expiration_date") and attrs["expiration_date"] < attrs["issue_date"]:
            raise serializers.ValidationError(
                {"expiration_date": "La fecha de vencimiento no puede ser anterior a la emisión."}
            )
        return attrs

    @transaction.atomic
    def save(self, document: AssociatedDocument, user):
        uploaded_file = self.validated_data["file"]
        next_version = document.current_version + 1
        document.current_version = next_version
        document.issue_date = self.validated_data["issue_date"]
        document.expiration_date = self.validated_data.get("expiration_date")
        document.save(update_fields=["current_version", "issue_date", "expiration_date"])

        AssociatedDocumentVersion.objects.create(
            document=document,
            version=next_version,
            file=uploaded_file,
            original_filename=uploaded_file.name,
            file_size=uploaded_file.size,
            issue_date=document.issue_date,
            expiration_date=document.expiration_date,
            uploaded_by=user,
        )
        return document


# ==============================================================================
# HU-32 & HU-33: Notificaciones y Alertas Tempranas Críticas
# ==============================================================================
class NotificationSerializer(serializers.ModelSerializer):
    category_display = serializers.CharField(source="get_category_display", read_only=True)

    class Meta:
        model = Notification
        fields = (
            "id",
            "category",
            "category_display",
            "title",
            "message",
            "record_type",
            "record_id",
            "target_url",
            "is_read",
            "read_at",
            "created_at",
        )


class CriticalAlertSerializer(serializers.ModelSerializer):
    equipment_code = serializers.CharField(source="equipment.identifier", read_only=True)
    equipment_type_name = serializers.CharField(
        source="equipment.equipment_type.name", read_only=True
    )
    reported_by_name = serializers.CharField(source="reported_by.full_name", read_only=True)
    attended_by_name = serializers.CharField(source="attended_by.full_name", read_only=True)
    status_display = serializers.CharField(source="get_status_display", read_only=True)

    class Meta:
        model = CriticalAlert
        fields = (
            "id",
            "inspection",
            "equipment",
            "equipment_code",
            "equipment_type_name",
            "failed_items",
            "reported_by",
            "reported_by_name",
            "triggered_at",
            "status",
            "status_display",
            "is_highlighted",
            "attended_by",
            "attended_by_name",
            "attended_at",
            "attention_source",
        )
