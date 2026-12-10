from datetime import datetime
from io import BytesIO

from django.db.models import Avg, Count, ExpressionWrapper, F, OuterRef, Q, Subquery
from django.db.models.fields import DurationField
from django.db.models.functions import Coalesce, TruncMonth
from django.http import HttpResponse
from django.utils import timezone
from django.utils.dateparse import parse_date
from rest_framework.exceptions import ValidationError
from rest_framework.permissions import BasePermission
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.models import AccessLevel, Module, User
from accounts.permissions import HasSSTPermission
from catalog.models import Equipment
from inspections.models import Inspection
from maintenance.models import Maintenance, MaintenanceStatusHistory
from operational_reports.models import Incident, News
from operations_suite.models import NewsTypeCatalog, SeverityCatalog


class MaintenanceReadPermission(BasePermission):
    message = "No tienes permiso para consultar estadísticas de mantenimiento."

    def has_permission(self, request, view):
        user = request.user
        return bool(
            user and user.is_authenticated
            and (user.is_admin or user.access_level(Module.MAINTENANCE) in (AccessLevel.VIEW, AccessLevel.MANAGE))
        )


def _filters(request):
    params = request.query_params
    date_from = params.get("fecha_desde") or params.get("date_from")
    date_to = params.get("fecha_hasta") or params.get("date_to")
    date_from = parse_date(date_from) if date_from else None
    date_to = parse_date(date_to) if date_to else None
    if (params.get("fecha_desde") or params.get("date_from")) and date_from is None:
        raise ValidationError({"fecha_desde": "Usa el formato YYYY-MM-DD."})
    if (params.get("fecha_hasta") or params.get("date_to")) and date_to is None:
        raise ValidationError({"fecha_hasta": "Usa el formato YYYY-MM-DD."})
    if date_from and date_to and date_from > date_to:
        raise ValidationError({"fecha_desde": "La fecha inicial no puede ser posterior a la final."})

    equipment_id = params.get("equipo") or params.get("equipment")
    if equipment_id:
        if not Equipment.objects.filter(pk=equipment_id).exists():
            raise ValidationError({"equipo": "El equipo indicado no existe."})
    return date_from, date_to, equipment_id


def _apply_filters(queryset, date_field, date_from, date_to, equipment_id):
    if date_from:
        queryset = queryset.filter(**{f"{date_field}__date__gte": date_from})
    if date_to:
        queryset = queryset.filter(**{f"{date_field}__date__lte": date_to})
    if equipment_id:
        queryset = queryset.filter(equipment_id=equipment_id)
    return queryset


def _visible_sst_records(request, date_from, date_to, equipment_id):
    user = request.user
    inspections = Inspection.objects.select_related("equipment", "checklist").all()
    if not (
        user.is_admin
        or user.role in (User.Role.ADMINISTRADOR, User.Role.JEFE_TALLER, User.Role.SST)
        or user.access_level(Module.INSPECTIONS) == AccessLevel.VIEW
    ):
        inspections = inspections.filter(performed_by=user)
    # Match the inspection list's special visibility for unfinished check-ins.
    inspections = inspections.exclude(
        Q(status=Inspection.Status.IN_PROGRESS, checkin__isnull=False, checkin__closed_at__isnull=True)
        & ~Q(performed_by=user)
    )
    inspections = _apply_filters(inspections, "performed_at", date_from, date_to, equipment_id)

    news = News.objects.select_related("equipment", "reported_by")
    incidents = Incident.objects.select_related("equipment", "reported_by")
    if not (user.is_admin or user.access_level(Module.INCIDENTS) == AccessLevel.VIEW):
        news = news.filter(reported_by=user)
        incidents = incidents.filter(reported_by=user)
    news = _apply_filters(news, "reported_at", date_from, date_to, equipment_id)
    incidents = _apply_filters(incidents, "reported_at", date_from, date_to, equipment_id)
    return inspections, news, incidents


def _group_count(queryset, field, key):
    return [
        {key: row[field] or "", "total": row["total"]}
        for row in queryset.values(field).annotate(total=Count("pk")).order_by("-total", field)
    ]


def _valid_news_types():
    values = set(News.Type.values)
    values.update(NewsTypeCatalog.objects.filter(is_active=True).values_list("code", flat=True))
    values.update(News.objects.values_list("type", flat=True).distinct())
    return values


def _by_period(queryset, date_field):
    rows = queryset.annotate(period=TruncMonth(date_field)).values("period").annotate(
        total=Count("pk")
    ).order_by("period")
    return [
        {"period": row["period"].strftime("%Y-%m"), "total": row["total"]}
        for row in rows
    ]


def _by_equipment(queryset):
    return list(
        queryset.values(
            "equipment_id", "equipment__identifier", "equipment__model",
            "equipment__equipment_type__name",
        ).annotate(total=Count("pk")).order_by("-total", "equipment__identifier")
    )


class SSTStatisticsView(APIView):
    permission_classes = (HasSSTPermission,)

    def get(self, request):
        date_from, date_to, equipment_id = _filters(request)
        inspections, news, incidents = _visible_sst_records(
            request, date_from, date_to, equipment_id
        )
        news_type = request.query_params.get("tipo")
        if news_type:
            if news_type not in _valid_news_types():
                raise ValidationError({"tipo": "Tipo de novedad inválido."})
            news = news.filter(type=news_type)
        severity = request.query_params.get("severidad")
        if severity:
            valid_severities = set(Incident.objects.values_list("severity", flat=True).distinct())
            valid_severities.update(SeverityCatalog.objects.values_list("code", flat=True))
            valid_severities.update(value for value, _ in Incident.Severity.choices)
            if severity not in valid_severities:
                raise ValidationError({"severidad": "Severidad inválida."})
            incidents = incidents.filter(severity=severity)

        severities = dict(SeverityCatalog.objects.values_list("code", "name"))
        for value, label in Incident.Severity.choices:
            severities.setdefault(value, label)
        incident_severity_rows = [
            {"severity": row["severity"] or "", "label": severities.get(row["severity"], row["severity"]), "total": row["total"]}
            for row in incidents.values("severity").annotate(total=Count("pk")).order_by("-total", "severity")
        ]
        return Response({
            "generated_at": timezone.now().isoformat(),
            "filters": _filter_payload(request, date_from, date_to, equipment_id),
            "inspections": {
                "total": inspections.count(),
                "by_period": _by_period(inspections, "performed_at"),
                "by_equipment": _by_equipment(inspections),
                "by_type": _group_count(inspections, "checklist__name", "type"),
                "by_status": _group_count(inspections, "status", "status"),
                "by_result": _group_count(inspections, "global_result", "result"),
            },
            "news": {
                "total": news.count(),
                "by_period": _by_period(news, "reported_at"),
                "by_equipment": _by_equipment(news),
                "by_type": _group_count(news, "type", "type"),
                "by_status": _group_count(news, "status", "status"),
            },
            "incidents": {
                "total": incidents.count(),
                "by_period": _by_period(incidents, "reported_at"),
                "by_equipment": _by_equipment(incidents),
                "by_severity": incident_severity_rows,
                "by_status": _group_count(incidents, "status", "status"),
            },
        })


def _filter_payload(request, date_from, date_to, equipment_id):
    return {
        "date_from": date_from.isoformat() if date_from else None,
        "date_to": date_to.isoformat() if date_to else None,
        "equipment": equipment_id,
        "tipo": request.query_params.get("tipo"),
        "severidad": request.query_params.get("severidad"),
        "estado": request.query_params.get("estado"),
        "tipo_registro": request.query_params.get("tipo_registro") or request.query_params.get("record_type"),
    }


class MaintenanceStatisticsView(APIView):
    permission_classes = (MaintenanceReadPermission,)

    def get(self, request):
        date_from, date_to, equipment_id = _filters(request)
        maintenances = Maintenance.objects.select_related("equipment")
        if date_from:
            maintenances = maintenances.filter(scheduled_date__gte=date_from)
        if date_to:
            maintenances = maintenances.filter(scheduled_date__lte=date_to)
        if equipment_id:
            maintenances = maintenances.filter(equipment_id=equipment_id)

        failures = News.objects.filter(type=News.Type.MECHANICAL_FAILURE)
        if date_from:
            failures = failures.filter(reported_at__date__gte=date_from)
        if date_to:
            failures = failures.filter(reported_at__date__lte=date_to)
        if equipment_id:
            failures = failures.filter(equipment_id=equipment_id)

        if not (
            request.user.is_admin
            or request.user.access_level(Module.INCIDENTS) == AccessLevel.VIEW
        ):
            failures = failures.filter(reported_by=request.user)

        started_at = Subquery(
            MaintenanceStatusHistory.objects.filter(
                maintenance_id=OuterRef("pk"), new_status=Maintenance.Status.IN_PROGRESS
            ).order_by("changed_at").values("changed_at")[:1]
        )
        completed = maintenances.filter(
            status=Maintenance.Status.FINISHED, finished_at__isnull=False
        ).annotate(
            maintenance_started_at=Coalesce(started_at, F("created_at")),
            duration=ExpressionWrapper(
                F("finished_at") - F("maintenance_started_at"), output_field=DurationField()
            ),
        )
        duration = completed.aggregate(average=Avg("duration"))["average"]
        return Response({
            "generated_at": timezone.now().isoformat(),
            "filters": {
                "date_from": date_from.isoformat() if date_from else None,
                "date_to": date_to.isoformat() if date_to else None,
                "equipment": equipment_id,
            },
            "total": maintenances.count(),
            "by_period": _by_period(maintenances, "scheduled_date"),
            "by_type": _group_count(maintenances, "maintenance_type", "type"),
            "by_status": _group_count(maintenances, "status", "status"),
            "most_maintenances": _by_equipment(maintenances)[:10],
            "most_failures": _by_equipment(failures)[:10],
            "average_duration": {
                "seconds": duration.total_seconds() if duration else None,
                "hours": duration.total_seconds() / 3600 if duration else None,
                "completed_count": completed.count(),
                "basis": "desde el primer inicio registrado; si falta, desde la creación",
            },
        })


def _report_rows(request, date_from, date_to, equipment_id):
    inspections, news, incidents = _visible_sst_records(
        request, date_from, date_to, equipment_id
    )
    record_type = request.query_params.get("tipo_registro") or request.query_params.get("record_type")
    if record_type and record_type not in ("inspection", "news", "incident"):
        raise ValidationError({"tipo_registro": "Usa inspection, news o incident."})

    news_type = request.query_params.get("tipo")
    if news_type:
        if news_type not in _valid_news_types():
            raise ValidationError({"tipo": "Tipo de novedad inválido."})
        if record_type in (None, "news"):
            news = news.filter(type=news_type)
            if record_type is None:
                inspections = inspections.none()
                incidents = incidents.none()
        else:
            inspections = inspections.none()
            news = news.none()
            incidents = incidents.none()
    status_value = request.query_params.get("estado")
    severity = request.query_params.get("severidad")
    if status_value:
        valid_statuses = {
            value for choices in (Inspection.Status.choices, News.Status.choices, Incident.Status.choices)
            for value, _ in choices
        }
        if status_value not in valid_statuses:
            raise ValidationError({"estado": "Estado inválido."})
        inspections = inspections.filter(status=status_value) if record_type in (None, "inspection") else inspections.none()
        news = news.filter(status=status_value) if record_type in (None, "news") else news.none()
        incidents = incidents.filter(status=status_value) if record_type in (None, "incident") else incidents.none()
    if severity:
        valid_severities = set(Incident.objects.values_list("severity", flat=True).distinct())
        valid_severities.update(SeverityCatalog.objects.values_list("code", flat=True))
        valid_severities.update(value for value, _ in Incident.Severity.choices)
        if severity not in valid_severities:
            raise ValidationError({"severidad": "Severidad inválida."})
        if record_type in (None, "incident"):
            incidents = incidents.filter(severity=severity)
            if record_type is None:
                inspections = inspections.none()
                news = news.none()
        else:
            inspections = inspections.none()
            news = news.none()
            incidents = incidents.none()

    rows = []
    if record_type in (None, "inspection"):
        rows.extend({
            "record_type": "inspection", "id": row.pk,
            "date": row.performed_at, "equipment": row.equipment.identifier,
            "category": row.checklist.name, "status": row.status,
            "severity": row.global_result or "", "description": row.general_notes,
            "reported_by": row.performed_by.full_name,
        } for row in inspections.select_related("performed_by", "checklist").order_by("performed_at", "pk"))
    if record_type in (None, "news"):
        rows.extend({
            "record_type": "news", "id": row.pk,
            "date": row.reported_at, "equipment": row.equipment.identifier,
            "category": row.type, "status": row.status, "severity": "",
            "description": row.description, "reported_by": row.reported_by.full_name,
        } for row in news.order_by("reported_at", "pk"))
    if record_type in (None, "incident"):
        rows.extend({
            "record_type": "incident", "id": row.pk,
            "date": row.reported_at, "equipment": row.equipment.identifier,
            "category": "incidente", "status": row.status, "severity": row.severity,
            "description": row.description, "reported_by": row.reported_by.full_name,
        } for row in incidents.order_by("reported_at", "pk"))
    rows.sort(key=lambda row: (row["date"], row["record_type"], row["id"]))
    return rows


class SSTReportExportView(APIView):
    permission_classes = (HasSSTPermission,)
    columns = ("record_type", "id", "date", "equipment", "category", "status", "severity", "description", "reported_by")

    def get(self, request):
        date_from, date_to, equipment_id = _filters(request)
        report_format = request.query_params.get("formato") or request.query_params.get("format")
        if report_format not in ("pdf", "xlsx"):
            raise ValidationError({"formato": "Formato no soportado. Usa pdf o xlsx."})
        rows = _report_rows(request, date_from, date_to, equipment_id)
        generated_at = timezone.now()
        report = {
            "generated_at": generated_at,
            "generated_by": f"{request.user.full_name} ({request.user.username})",
            "filters": _filter_payload(request, date_from, date_to, equipment_id),
            "rows": rows,
            "count": len(rows),
        }
        if report_format == "xlsx":
            content = _xlsx_report(report, self.columns)
            content_type = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            extension = "xlsx"
        else:
            content = _pdf_report(report, self.columns)
            content_type = "application/pdf"
            extension = "pdf"
        response = HttpResponse(content, content_type=content_type)
        response["Content-Disposition"] = f'attachment; filename="reporte-sst-{timezone.localdate().isoformat()}.{extension}"'
        return response


def _safe_spreadsheet_value(value):
    if isinstance(value, datetime):
        value = value.isoformat()
    if isinstance(value, str) and value.lstrip().startswith(("=", "+", "-", "@")):
        return "'" + value
    return value


def _xlsx_report(report, columns):
    from openpyxl import Workbook
    from openpyxl.styles import Font

    workbook = Workbook()
    sheet = workbook.active
    sheet.title = "Reporte SST"
    sheet.append(["Fecha de generación", report["generated_at"].isoformat()])
    sheet.append(["Usuario", report["generated_by"]])
    sheet.append(["Filtros", str(report["filters"])])
    sheet.append(["Cantidad de registros", report["count"]])
    sheet.append([])
    sheet.append(list(columns))
    for cell in sheet[6]:
        cell.font = Font(bold=True)
    for row in report["rows"]:
        sheet.append([_safe_spreadsheet_value(row[column]) for column in columns])
    sheet.freeze_panes = "A7"
    sheet.auto_filter.ref = f"A6:I{max(6, sheet.max_row)}"
    for column in sheet.columns:
        width = min(max(len(str(cell.value or "")) for cell in column) + 2, 60)
        sheet.column_dimensions[column[0].column_letter].width = width
    output = BytesIO()
    workbook.save(output)
    return output.getvalue()


def _pdf_report(report, columns):
    from reportlab.lib import colors
    from reportlab.lib.enums import TA_LEFT
    from reportlab.lib.pagesizes import landscape, letter
    from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
    from reportlab.lib.units import inch
    from reportlab.platypus import LongTable, Paragraph, SimpleDocTemplate, Spacer, TableStyle
    from xml.sax.saxutils import escape

    output = BytesIO()
    document = SimpleDocTemplate(
        output, pagesize=landscape(letter), leftMargin=0.35 * inch,
        rightMargin=0.35 * inch, topMargin=0.4 * inch, bottomMargin=0.4 * inch,
    )
    styles = getSampleStyleSheet()
    cell_style = ParagraphStyle("ReportCell", parent=styles["BodyText"], fontSize=7, leading=8, alignment=TA_LEFT)
    table_data = [[Paragraph(f"<b>{escape(column)}</b>", cell_style) for column in columns]]
    for row in report["rows"]:
        table_data.append([
            Paragraph(escape(str(row[column] if row[column] is not None else "")), cell_style)
            for column in columns
        ])
    table = LongTable(table_data, repeatRows=1, colWidths=[0.7 * inch, 0.35 * inch, 0.9 * inch, 0.8 * inch, 0.75 * inch, 0.7 * inch, 0.65 * inch, 2.6 * inch, 1 * inch])
    table.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#1f4e5f")),
        ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
        ("GRID", (0, 0), (-1, -1), 0.25, colors.HexColor("#b7c4c8")),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#eef3f4")]),
        ("LEFTPADDING", (0, 0), (-1, -1), 3), ("RIGHTPADDING", (0, 0), (-1, -1), 3),
        ("TOPPADDING", (0, 0), (-1, -1), 3), ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
    ]))
    metadata = [
        Paragraph("Reporte SST: inspecciones, novedades e incidentes", styles["Title"]),
        Paragraph(f"Generado: {escape(report['generated_at'].isoformat())} | Usuario: {escape(report['generated_by'])} | Registros: {report['count']}", styles["BodyText"]),
        Paragraph(f"Filtros: {escape(str(report['filters']))}", styles["BodyText"]),
        Spacer(1, 10),
        table,
    ]
    document.build(metadata)
    return output.getvalue()