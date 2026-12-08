from django.conf import settings
from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models
from simple_history.models import HistoricalRecords

from catalog.models import Equipment, EquipmentType
from inspections.models import Inspection
from maintenance.models import Maintenance
from operational_reports.models import News


# ==============================================================================
# HU-07: Parámetros del sistema y catálogos configurables
# ==============================================================================
class SystemParameter(models.Model):
    """Configuración global del sistema (Singleton id=1) auditada con simple_history."""

    DEFAULT_FORMATS = ["pdf", "jpg", "jpeg", "png"]

    session_inactivity_minutes = models.PositiveIntegerField(
        "inactividad de sesión (minutos)",
        default=30,
        validators=[MinValueValidator(5), MaxValueValidator(480)],
    )
    alert_advance_days = models.PositiveIntegerField(
        "días de anticipación de alertas",
        default=15,
        validators=[MinValueValidator(1), MaxValueValidator(365)],
    )
    max_evidence_size_mb = models.PositiveIntegerField(
        "tamaño máximo de evidencias (MB)",
        default=5,
        validators=[MinValueValidator(1), MaxValueValidator(50)],
    )
    allowed_evidence_formats = models.JSONField(
        "formatos permitidos de evidencia",
        default=list,
    )
    updated_at = models.DateTimeField(auto_now=True)
    updated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="updated_system_parameters",
    )
    history = HistoricalRecords()

    class Meta:
        verbose_name = "parámetro del sistema"
        verbose_name_plural = "parámetros del sistema"

    @classmethod
    def get_solo(cls):
        obj, _ = cls.objects.get_or_create(
            pk=1,
            defaults={
                "session_inactivity_minutes": 30,
                "alert_advance_days": 15,
                "max_evidence_size_mb": 5,
                "allowed_evidence_formats": list(cls.DEFAULT_FORMATS),
            },
        )
        return obj


class NewsTypeCatalog(models.Model):
    code = models.SlugField("código", max_length=30, unique=True)
    name = models.CharField("nombre", max_length=100, unique=True)
    description = models.TextField("descripción", blank=True, default="")
    is_active = models.BooleanField(default=True)
    history = HistoricalRecords()

    class Meta:
        ordering = ("name",)
        verbose_name = "tipo de novedad (catálogo)"
        verbose_name_plural = "tipos de novedad (catálogo)"

    def __str__(self):
        return self.name


class SeverityCatalog(models.Model):
    code = models.SlugField("código", max_length=20, unique=True)
    name = models.CharField("nombre", max_length=100, unique=True)
    level = models.PositiveSmallIntegerField(
        "nivel de prioridad",
        default=1,
        validators=[MinValueValidator(1), MaxValueValidator(10)],
    )
    color_hex = models.CharField("color identificador", max_length=7, default="#F59E0B")
    is_active = models.BooleanField(default=True)
    history = HistoricalRecords()

    class Meta:
        ordering = ("level", "name")
        verbose_name = "severidad (catálogo)"
        verbose_name_plural = "severidades (catálogo)"

    def __str__(self):
        return self.name


# ==============================================================================
# HU-17: Evaluación de falla y definición de mantenimiento por Jefe de Taller
# ==============================================================================
class NewsEvaluation(models.Model):
    class Decision(models.TextChoices):
        APPROVE_MAINTENANCE = "evaluar", "Evaluar y programar mantenimiento"
        DISCARD = "descartar", "Descartar novedad"

    news = models.OneToOneField(
        News,
        on_delete=models.CASCADE,
        related_name="workshop_evaluation",
    )
    decision = models.CharField(max_length=20, choices=Decision.choices)
    maintenance_type = models.CharField(
        max_length=20,
        choices=Maintenance.MaintenanceType.choices,
        blank=True,
        default="",
    )
    justification = models.TextField(blank=True, default="")
    generated_maintenance = models.ForeignKey(
        Maintenance,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="source_evaluation",
    )
    evaluated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name="news_evaluations",
    )
    evaluated_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("-evaluated_at",)


# ==============================================================================
# HU-27: Seguimiento SST sobre reportes (Novedades / Incidentes)
# ==============================================================================
class SSTTracking(models.Model):
    class RecordType(models.TextChoices):
        NEWS = "news", "Novedad"
        INCIDENT = "incident", "Incidente"

    class Status(models.TextChoices):
        OPEN = "abierto", "Abierto"
        IN_FOLLOWUP = "en_seguimiento", "En seguimiento"
        CLOSED = "cerrado", "Cerrado"

    record_type = models.CharField(max_length=20, choices=RecordType.choices)
    record_id = models.PositiveBigIntegerField()
    equipment = models.ForeignKey(
        Equipment,
        on_delete=models.PROTECT,
        related_name="sst_trackings",
    )
    status = models.CharField(
        max_length=20,
        choices=Status.choices,
        default=Status.OPEN,
    )
    closing_observation = models.TextField(blank=True, default="")
    closed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="closed_sst_trackings",
    )
    closed_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=("record_type", "record_id"),
                name="unique_sst_tracking_per_report",
            )
        ]
        ordering = ("-updated_at",)


class SSTObservation(models.Model):
    """Observación inmutable: una vez creada no se edita ni se elimina."""

    tracking = models.ForeignKey(
        SSTTracking,
        on_delete=models.CASCADE,
        related_name="observations",
    )
    note = models.TextField()
    is_closing = models.BooleanField(default=False)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name="sst_observations",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("created_at", "pk")


class SSTAction(models.Model):
    tracking = models.ForeignKey(
        SSTTracking,
        on_delete=models.CASCADE,
        related_name="actions",
    )
    description = models.TextField()
    responsible = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name="assigned_sst_actions",
    )
    commitment_date = models.DateField()
    completed = models.BooleanField(default=False)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name="created_sst_actions",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("commitment_date", "pk")


# ==============================================================================
# HU-29: Gestión documental asociada a equipos y operarios con versionamiento
# ==============================================================================
def associated_document_upload_path(instance, filename):
    target_folder = (
        f"equipment_{instance.document.equipment_id}"
        if instance.document.equipment_id
        else f"operator_{instance.document.operator_id}"
    )
    return f"documents/{target_folder}/v{instance.version}_{filename}"


class AssociatedDocument(models.Model):
    class Category(models.TextChoices):
        SOAT = "soat", "SOAT"
        TECNOMECANICA = "tecnomecanica", "Revisión Técnico-Mecánica"
        POLIZA = "poliza", "Póliza / Seguro"
        CERTIFICADO_OPERACION = "certificado_operacion", "Certificado de Operación / Altura"
        LICENCIA = "licencia", "Licencia de Conducción"
        MANUAL = "manual", "Manual / Ficha Técnica"
        OTRO = "otro", "Otro Documento"

    title = models.CharField("nombre o título", max_length=150)
    category = models.CharField(max_length=40, choices=Category.choices, default=Category.OTRO)
    equipment = models.ForeignKey(
        Equipment,
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="associated_documents",
    )
    operator = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="associated_documents",
    )
    issue_date = models.DateField("fecha de emisión")
    expiration_date = models.DateField("fecha de vencimiento", null=True, blank=True)
    current_version = models.PositiveIntegerField(default=1)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name="created_associated_documents",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("-created_at",)


class DocumentRequirement(models.Model):
    """Configured mandatory document categories for equipment types and operator roles."""

    class EntityType(models.TextChoices):
        EQUIPMENT = "equipment", "Equipo"
        OPERATOR = "operator", "Operario"

    entity_type = models.CharField(max_length=20, choices=EntityType.choices)
    equipment_type = models.ForeignKey(
        EquipmentType,
        null=True,
        blank=True,
        on_delete=models.CASCADE,
        related_name="document_requirements",
    )
    operator_role = models.CharField(max_length=30, blank=True, default="")
    category = models.CharField(max_length=40, choices=AssociatedDocument.Category.choices)

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=(
                    models.Q(entity_type="equipment", equipment_type__isnull=False, operator_role="")
                    | models.Q(entity_type="operator", equipment_type__isnull=True, operator_role__gt="")
                ),
                name="document_requirement_target_matches_type",
            ),
            models.UniqueConstraint(
                fields=("equipment_type", "category"),
                condition=models.Q(entity_type="equipment"),
                name="unique_equipment_document_requirement",
            ),
            models.UniqueConstraint(
                fields=("operator_role", "category"),
                condition=models.Q(entity_type="operator"),
                name="unique_operator_document_requirement",
            ),
        ]
        ordering = ("entity_type", "category", "pk")


class AssociatedDocumentVersion(models.Model):
    document = models.ForeignKey(
        AssociatedDocument,
        on_delete=models.CASCADE,
        related_name="versions",
    )
    version = models.PositiveIntegerField()
    file = models.FileField(upload_to=associated_document_upload_path)
    original_filename = models.CharField(max_length=255)
    file_size = models.PositiveBigIntegerField()
    issue_date = models.DateField()
    expiration_date = models.DateField(null=True, blank=True)
    uploaded_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name="uploaded_document_versions",
    )
    uploaded_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("-version",)
        constraints = [
            models.UniqueConstraint(
                fields=("document", "version"),
                name="unique_associated_document_version",
            )
        ]


# ==============================================================================
# HU-32 & HU-33: Notificaciones SST y Alertas Tempranas por Falla Crítica
# ==============================================================================
class Notification(models.Model):
    class Category(models.TextChoices):
        NEWS = "news", "Nueva novedad"
        INCIDENT = "incident", "Nuevo incidente"
        CRITICAL_ALERT = "critical_alert", "Alerta temprana crítica"

    recipient = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="suite_notifications",
    )
    category = models.CharField(max_length=30, choices=Category.choices)
    title = models.CharField(max_length=200)
    message = models.TextField()
    record_type = models.CharField(max_length=30)
    record_id = models.PositiveBigIntegerField()
    target_url = models.CharField(max_length=255)
    is_read = models.BooleanField(default=False)
    read_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("-created_at",)


class CriticalAlert(models.Model):
    class Status(models.TextChoices):
        PENDING = "pendiente", "Pendiente de atención"
        ATTENDED = "atendida", "Atendida"

    inspection = models.OneToOneField(
        Inspection,
        on_delete=models.CASCADE,
        related_name="critical_alert",
    )
    equipment = models.ForeignKey(
        Equipment,
        on_delete=models.PROTECT,
        related_name="critical_alerts",
    )
    failed_items = models.JSONField(default=list)
    reported_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name="triggered_critical_alerts",
    )
    triggered_at = models.DateTimeField(auto_now_add=True)
    status = models.CharField(
        max_length=20,
        choices=Status.choices,
        default=Status.PENDING,
    )
    is_highlighted = models.BooleanField(default=True)
    attended_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="attended_critical_alerts",
    )
    attended_at = models.DateTimeField(null=True, blank=True)
    attention_source = models.CharField(max_length=100, blank=True, default="")

    class Meta:
        ordering = ("-is_highlighted", "-triggered_at")
