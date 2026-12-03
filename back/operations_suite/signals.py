from django.db.models.signals import post_migrate, post_save
from django.dispatch import receiver
from django.utils import timezone

from accounts.models import AccessLevel, Module, User
from catalog.models import Equipment
from inspections.models import Inspection, InspectionResponse
from operational_reports.models import Incident, News

from .models import CriticalAlert, Notification, SystemParameter


def _get_recipients_for_modules(*modules: str):
    return [
        user
        for user in User.objects.filter(is_active=True)
        if user.is_admin
        or any(
            user.access_level(mod) in (AccessLevel.VIEW, AccessLevel.MANAGE)
            for mod in modules
        )
    ]


@receiver(post_migrate)
def seed_default_system_parameters(sender, **kwargs):
    if sender.name != "operations_suite":
        return
    try:
        SystemParameter.get_solo()
    except Exception:
        return


@receiver(post_save, sender=News)
def notify_sst_on_news_created(sender, instance, created, **kwargs):
    if not created:
        return
    recipients = _get_recipients_for_modules(Module.SST)
    reporter = instance.reported_by
    operator_name = reporter.get_full_name() or reporter.username
    Notification.objects.bulk_create(
        [
            Notification(
                recipient=user,
                category=Notification.Category.NEWS,
                title=f"Nueva novedad en {instance.equipment.identifier}",
                message=f"{operator_name} reportó una novedad: {instance.description[:140]}",
                record_type="news",
                record_id=instance.id,
                target_url=f"/novedades/{instance.id}",
            )
            for user in recipients
        ]
    )


@receiver(post_save, sender=Incident)
def notify_sst_on_incident_created(sender, instance, created, **kwargs):
    if not created:
        return
    recipients = _get_recipients_for_modules(Module.SST)
    reporter = instance.reported_by
    operator_name = reporter.get_full_name() or reporter.username
    equipment_label = instance.equipment.identifier if instance.equipment else "Sin equipo"
    Notification.objects.bulk_create(
        [
            Notification(
                recipient=user,
                category=Notification.Category.INCIDENT,
                title=f"Nuevo incidente ({equipment_label})",
                message=f"{operator_name} reportó un incidente: {instance.description[:140]}",
                record_type="incident",
                record_id=instance.id,
                target_url=f"/incidentes/{instance.id}",
            )
            for user in recipients
        ]
    )


def _sync_critical_alert_for_inspection(inspection: Inspection):
    if inspection.status != Inspection.Status.COMPLETED:
        return

    failed_responses = list(
        inspection.responses.select_related("item").filter(
            result=InspectionResponse.Result.DOES_NOT_COMPLY,
            item__is_critical=True,
        )
    )
    if not failed_responses and inspection.global_result != Inspection.GlobalResult.CRITICAL_FAILURE:
        return

    failed_items = [
        {
            "item_identifier": r.item.identifier,
            "item_text": r.item.name,
            "notes": r.notes,
        }
        for r in failed_responses
    ]

    reporter = inspection.performed_by
    alert, created = CriticalAlert.objects.get_or_create(
        inspection=inspection,
        defaults={
            "equipment": inspection.equipment,
            "reported_by": reporter,
            "failed_items": failed_items,
        },
    )
    if not created:
        alert.failed_items = failed_items
        alert.save(update_fields=["failed_items"])
        return

    equipment = inspection.equipment
    if equipment.status != Equipment.Status.NOT_USABLE:
        equipment.status = Equipment.Status.NOT_USABLE
        equipment.save(update_fields=["status"])

    recipients = _get_recipients_for_modules(Module.SST, Module.MAINTENANCE)
    operator_name = (reporter.get_full_name() or reporter.username) if reporter else "Operario"
    items_summary = ", ".join(i["item_identifier"] for i in failed_items) or "ítem crítico"
    Notification.objects.bulk_create(
        [
            Notification(
                recipient=user,
                category=Notification.Category.CRITICAL_ALERT,
                title=f"ALERTA CRÍTICA en {equipment.identifier}",
                message=(
                    f"{operator_name} reportó falla crítica en {equipment.identifier} "
                    f"({items_summary}). Equipo marcado fuera de servicio."
                ),
                record_type="critical_alert",
                record_id=alert.id,
                target_url=f"/alertas-criticas/{alert.id}",
            )
            for user in recipients
        ]
    )


@receiver(post_save, sender=InspectionResponse)
def handle_critical_item_response(sender, instance, created, **kwargs):
    if instance.result == InspectionResponse.Result.DOES_NOT_COMPLY and instance.item.is_critical:
        _sync_critical_alert_for_inspection(instance.inspection)


@receiver(post_save, sender=Inspection)
def handle_critical_inspection(sender, instance, **kwargs):
    if instance.global_result == Inspection.GlobalResult.CRITICAL_FAILURE:
        _sync_critical_alert_for_inspection(instance)


def attend_equipment_critical_alerts(equipment, user, source: str) -> int:
    """Marca como atendidas las alertas críticas pendientes de un equipo."""
    if not equipment:
        return 0
    equipment_id = getattr(equipment, "pk", equipment)
    return CriticalAlert.objects.filter(
        equipment_id=equipment_id,
        status=CriticalAlert.Status.PENDING,
    ).update(
        status=CriticalAlert.Status.ATTENDED,
        is_highlighted=False,
        attended_by=user,
        attended_at=timezone.now(),
        attention_source=source,
    )