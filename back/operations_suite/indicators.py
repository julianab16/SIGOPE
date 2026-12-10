"""Shared database-backed aggregates used by the operational summaries."""

from django.db.models import Count

from catalog.models import Equipment
from inspections.models import Inspection


def count_inspections_between(start_date, end_date):
    """Count inspections in the local calendar interval [start_date, end_date)."""
    return Inspection.objects.filter(
        performed_at__date__gte=start_date,
        performed_at__date__lt=end_date,
    ).count()


def equipment_counts_by_status():
    """Return one count per defined equipment status, plus any legacy values."""
    totals = dict(
        Equipment.objects.values("status")
        .annotate(total=Count("pk"))
        .values_list("status", "total")
    )
    result = [
        {"status": value, "label": label, "total": totals.pop(value, 0)}
        for value, label in Equipment.Status.choices
    ]
    result.extend(
        {"status": value, "label": value, "total": total}
        for value, total in sorted(totals.items())
    )
    return result
