from django.db.models import Q
from django.db.models.signals import post_migrate, post_save
from django.dispatch import receiver
from django.utils import timezone

from accounts.models import AccessLevel, Module, Role, User
from catalog.models import Equipment
from inspections.models import Inspection, InspectionResponse
from operational_reports.models import Incident, News

from .models import (
    CriticalAlert,
    NewsTypeCatalog,
    Notification,
    SeverityCatalog,
    SystemParameter,
)


def _users_for_roles_or_module(role_codes, module=None):
    """Obtiene usuarios activos destinatarios por rol base o permiso de módulo."""
    q = Q(role__in=role_codes) | Q(is_superuser=True)
    if module:
        matching_roles = [
            r.code
            for r in Role.objects.all()
            if r.level_for(module) in (AccessLevel.VIEW, AccessLevel.MANAGE)
        ]
        if matching_roles:
            q |= Q(role__in=matching_roles)
    return User.objects.filter(is_active=True).filter(q).distinct()


# ==============================================================================
# HU-07 CA3: Precarga automática de parámetros y catálogos por defecto
# ==============================================================================
@receiver(post_migrate)
def seed_default_system_parameters(sender, **kwargs):
    if sender.name != "operations_suite":
        return

    SystemParameter.get_solo()

    default_news_types = [
        ("mechanical_failure", "Falla mecánica", "Avería o mal funcionamiento mecánico del equipo."),
        ("unsafe_condition", "Condición insegura", "Condición de riesgo operativo o de seguridad."),
        ("damage", "Daño", "Golpe, fisura o deterioro físico del equipo."),
        ("environmental", "Observación ambiental", "Fuga de fluidos, emisiones o impacto ambiental."),
    ]
    for code, name, desc in default_news_types:
        NewsTypeCatalog.objects.get_or_create(
            code=code,
            defaults={"name": name, "description": desc, "is_active": True},
        )

    default_severities = [
        ("leve", "Leve", 1, "#10B981"),
        ("media", "Media", 2, "#F59E0B"),
        ("grave", "Grave", 3, "#EF4444"),
    ]
    for code, name, level, color in default_severities:
        SeverityCatalog.objects.get_or_create(
            code=code,
            defaults={"name": name, "level": level, "color_hex": color, "is_active": True},
        )


# ==============================================================================
# HU-32: Notificación inmediata a SST al registrarse Novedades o Incidentes
# ==============================================================================
@receiver(post_save, sender=News)
def notify_sst_on_news_created(sender, instance, created, **kwargs):
    if not created:
        return
    recipients = _users_for_roles_or_module([User.Role.SST], module=Module.SST)
    notifications = [
        Notification(
            recipient=user,
            category=Notification.Category.NEWS,
            title=f"Nueva novedad en {instance.equipment_id}",
            message=f"{instance.reported_by.full_name} reportó una novedad: {instance.description[:140]}",
            record_type="news",
            record_id=instance.pk,
            target_url=f"/novedades/{instance.pk}",
        )
        for user in recipients
    ]
    if notifications:
        Notification.objects.bulk_create(notifications)


@receiver(post_save, sender=Incident)
def notify_sst_on_incident_created(sender, instance, created, **kwargs):
    if not created:
        return
    recipients = _users_for_roles_or_module([User.Role.SST], module=Module.SST)
    notifications = [
        Notification(
            recipient=user,
            category=Notification.Category.INCIDENT,
            title=f"Incidente ({instance.get_severity_display()}) en {instance.equipment_id}",
            message=f"{instance.reported_by.full_name} reportó un incidente: {instance.description[:140]}",
            record_type="incident",
            record_id=instance.pk,
            target_url=f"/incidentes/{instance.pk}",
        )
        for user in recipients
    ]
    if notifications:
        Notification.objects.bulk_create(notifications)


# ==============================================================================
# HU-33: Alerta temprana cuando una inspección registra un ítem crítico en falla
# ==============================================================================
def trigger_critical_inspection_alert(inspection: Inspection):
    if inspection.status != Inspection.Status.COMPLETED:
        return
    if inspection.global_result != Inspection.GlobalResult.CRITICAL_FAILURE:
        return
    if hasattr(inspection, "critical_alert"):
        return

    failed_qs = InspectionResponse.objects.filter(
        inspection=inspection,
        item__is_critical=True,
        result=InspectionResponse.Result.DOES_NOT_COMPLY,
    ).select_related("item")

    failed_items = [
        {
            "item_identifier": resp.item.identifier,
            "item_name": resp.item.name,
            "notes": resp.notes,
        }
        for resp in failed_qs
    ]

    alert = CriticalAlert.objects.create(
        inspection=inspection,
        equipment=inspection.equipment,
        failed_items=failed_items,
        reported_by=inspection.performed_by,
        status=CriticalAlert.Status.PENDING,
        is_highlighted=True,
    )

    # CA3: El equipo queda marcado fuera de servicio / con falla crítica
    Equipment.objects.filter(pk=inspection.equipment_id).update(
        status=Equipment.Status.NOT_USABLE
    )

    # CA1: Notificar a SST y Jefe de Taller
    items_summary = ", ".join(i["item_name"] for i in failed_items) or "Ítem crítico en falla"
    recipients = _users_for_roles_or_module([User.Role.SST, User.Role.JEFE_TALLER])
    notifications = [
        Notification(
            recipient=user,
            category=Notification.Category.CRITICAL_ALERT,
            title=f"ALERTA CRÍTICA: Equipo {inspection.equipment_id}",
            message=(
                f"Falla crítica detectada por {inspection.performed_by.full_name} "
                f"en ítems: {items_summary}"
            ),
            record_type="critical_alert",
            record_id=alert.pk,
            target_url=f"/alertas-criticas/{alert.pk}",
        )
        for user in recipients
    ]
    if notifications:
        Notification.objects.bulk_create(notifications)


@receiver(post_save, sender=Inspection)
def handle_inspection_saved_for_critical_alert(sender, instance, created, **kwargs):
    if instance.status == Inspection.Status.COMPLETED:
        trigger_critical_inspection_alert(instance)


@receiver(post_save, sender=InspectionResponse)
def handle_response_saved_for_critical_alert(sender, instance, created, **kwargs):
    # Cuando InspectionSerializer crea Inspection y luego bulk_create de InspectionResponse,
    # aseguramos que failed_items se rellene si se creó primero la alerta vacía.
    inspection = instance.inspection
    if (
        inspection.status == Inspection.Status.COMPLETED
        and inspection.global_result == Inspection.GlobalResult.CRITICAL_FAILURE
    ):
        alert = CriticalAlert.objects.filter(inspection=inspection).first()
        if alert and not alert.failed_items:
            failed_qs = InspectionResponse.objects.filter(
                inspection=inspection,
                item__is_critical=True,
                result=InspectionResponse.Result.DOES_NOT_COMPLY,
            ).select_related("item")
            alert.failed_items = [
                {
                    "item_identifier": r.item.identifier,
                    "item_name": r.item.name,
                    "notes": r.notes,
                }
                for r in failed_qs
            ]
            alert.save(update_fields=["failed_items"])


def attend_equipment_critical_alerts(equipment_id: str, user, source_label: str):
    """HU-33 CA4: Marca atendidas las alertas críticas pendientes del equipo al evaluar o dar seguimiento."""
    CriticalAlert.objects.filter(
        equipment_id=equipment_id,
        status=CriticalAlert.Status.PENDING,
    ).update(
        status=CriticalAlert.Status.ATTENDED,
        is_highlighted=False,
        attended_by=user,
        attended_at=timezone.now(),
        attention_source=source_label,
    )