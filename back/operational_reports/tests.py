from datetime import timedelta
import tempfile

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings
from django.utils import timezone
from rest_framework import status
from rest_framework.test import APITestCase

from accounts.models import User
from catalog.models import (
    ChecklistItem, ChecklistItemOrder, Equipment, EquipmentType,
    InspectionChecklist, ItemCategory,
)
from inspections.models import Inspection, InspectionResponse
from .models import Evidence, Incident, News


@override_settings(SUPABASE_STORAGE_ENABLED=False)
class OperationalReportsApiTests(APITestCase):
    def setUp(self):
        media_directory = tempfile.TemporaryDirectory()
        self.addCleanup(media_directory.cleanup)
        media_override = override_settings(MEDIA_ROOT=media_directory.name)
        media_override.enable()
        self.addCleanup(media_override.disable)

        self.admin = User.objects.create_user(
            username="reports-admin", password="Password-12345", document="80000001",
            full_name="Reports Admin", role=User.Role.ADMINISTRADOR,
        )
        self.operator = User.objects.create_user(
            username="reports-operator", password="Password-12345", document="80000002",
            full_name="Reports Operator", role=User.Role.OPERARIO,
        )
        equipment_type = EquipmentType.objects.create(name="Volqueta")
        self.equipment = Equipment.objects.create(
            identifier="VOL-REP-01", equipment_type=equipment_type, model="Volqueta",
        )
        self.client.force_authenticate(self.admin)

    def test_news_creation_assigns_authenticated_reporter_and_returns_equipment_data(self):
        response = self.client.post(
            "/api/news/",
            {"equipment": self.equipment.pk, "tipo": News.Type.MECHANICAL_FAILURE,
             "description": "Fuga de aceite", "general_notes": "Revisar manguera"},
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        news = News.objects.get(pk=response.data["id"])
        self.assertEqual(news.reported_by, self.admin)
        self.assertEqual(news.status, News.Status.REPORTED)
        self.assertEqual(response.data["equipment_code"], self.equipment.identifier)
        self.assertEqual(response.data["tipo"], News.Type.MECHANICAL_FAILURE)

    def test_news_requires_type_description_and_existing_equipment(self):
        missing_description = self.client.post(
            "/api/news/", {"equipment": self.equipment.pk, "tipo": News.Type.DAMAGE}, format="json"
        )
        missing_type = self.client.post(
            "/api/news/", {"equipment": self.equipment.pk, "description": "Daño"}, format="json"
        )
        missing_equipment = self.client.post(
            "/api/news/", {"equipment": "NO-EXISTE", "tipo": News.Type.DAMAGE,
                            "description": "Daño"}, format="json"
        )
        self.assertEqual(missing_description.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(missing_type.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(missing_equipment.status_code, status.HTTP_400_BAD_REQUEST)

    def test_news_rejects_source_inspection_from_another_equipment(self):
        category = ItemCategory.objects.create(name="Inspección")
        item = ChecklistItem.objects.create(
            identifier="ITEM-SOURCE-01", name="Revisar manguera", category=category,
        )
        checklist = InspectionChecklist.objects.create(
            identifier="CHK-SOURCE-01", name="Lista de origen",
        )
        checklist.equipment_types.add(self.equipment.equipment_type)
        ChecklistItemOrder.objects.create(checklist=checklist, item=item, position=1)
        other_equipment = Equipment.objects.create(
            identifier="VOL-REP-02", equipment_type=self.equipment.equipment_type,
            model="Volqueta adicional",
        )
        inspection = Inspection.objects.create(
            equipment=other_equipment, checklist=checklist,
            checklist_version=checklist.version, performed_by=self.admin,
        )
        InspectionResponse.objects.create(
            inspection=inspection, item=item,
            result=InspectionResponse.Result.DOES_NOT_COMPLY,
        )

        response = self.client.post(
            "/api/news/",
            {
                "equipment": self.equipment.pk,
                "tipo": News.Type.DAMAGE,
                "description": "Falla observada durante la inspección.",
                "source_inspection": inspection.pk,
            },
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("source_inspection", response.data["error"])
        self.assertFalse(News.objects.exists())

    def test_news_rejects_source_inspection_without_noncompliant_answers(self):
        category = ItemCategory.objects.create(name="Inspección")
        item = ChecklistItem.objects.create(
            identifier="ITEM-SOURCE-02", name="Revisar luces", category=category,
        )
        checklist = InspectionChecklist.objects.create(
            identifier="CHK-SOURCE-02", name="Lista sin fallas",
        )
        checklist.equipment_types.add(self.equipment.equipment_type)
        ChecklistItemOrder.objects.create(checklist=checklist, item=item, position=1)
        inspection = Inspection.objects.create(
            equipment=self.equipment, checklist=checklist,
            checklist_version=checklist.version, performed_by=self.admin,
        )
        InspectionResponse.objects.create(
            inspection=inspection, item=item,
            result=InspectionResponse.Result.COMPLIES,
        )

        response = self.client.post(
            "/api/news/",
            {
                "equipment": self.equipment.pk,
                "tipo": News.Type.DAMAGE,
                "description": "Novedad sin falla asociada.",
                "source_inspection": inspection.pk,
            },
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("source_inspection", response.data["error"])
        self.assertFalse(News.objects.exists())

    def test_incident_creation_assigns_reporter_and_starts_as_reported(self):
        occurred_at = timezone.now().isoformat()
        response = self.client.post(
            "/api/incidents/",
            {"equipment": self.equipment.pk, "occurred_at": occurred_at,
             "description": "Golpe durante maniobra", "severidad": Incident.Severity.HIGH,
             "general_notes": "Sin lesionados"},
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        incident = Incident.objects.get(pk=response.data["id"])
        self.assertEqual(incident.reported_by, self.admin)
        self.assertEqual(incident.status, Incident.Status.REPORTED)
        self.assertEqual(incident.severity, Incident.Severity.HIGH)

    def test_incident_requires_occurred_at_description_and_severity(self):
        missing_occurred_at = self.client.post(
            "/api/incidents/", {"equipment": self.equipment.pk, "description": "Incidente",
                                "severidad": Incident.Severity.LOW}, format="json"
        )
        missing_description = self.client.post(
            "/api/incidents/", {"equipment": self.equipment.pk,
                                "occurred_at": timezone.now().isoformat(),
                                "severidad": Incident.Severity.LOW}, format="json"
        )
        missing_severity = self.client.post(
            "/api/incidents/", {"equipment": self.equipment.pk,
                                "occurred_at": timezone.now().isoformat(),
                                "description": "Incidente"}, format="json"
        )
        self.assertEqual(missing_occurred_at.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(missing_description.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(missing_severity.status_code, status.HTTP_400_BAD_REQUEST)

    def test_news_filters_by_type_and_rejects_invalid_date_range(self):
        first = News.objects.create(
            equipment=self.equipment, reported_by=self.admin, type=News.Type.DAMAGE,
            description="Daño en puerta",
        )
        News.objects.create(
            equipment=self.equipment, reported_by=self.admin,
            type=News.Type.ENVIRONMENTAL, description="Derrame",
        )
        filtered = self.client.get("/api/news/", {"tipo": News.Type.DAMAGE})
        self.assertEqual(filtered.status_code, status.HTTP_200_OK)
        self.assertEqual([item["id"] for item in filtered.data], [first.pk])

        invalid_date = self.client.get("/api/news/?fecha_desde=fecha-invalida")
        reversed_range = self.client.get("/api/news/?fecha_desde=2026-12-10&fecha_hasta=2026-12-01")
        self.assertEqual(invalid_date.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(reversed_range.status_code, status.HTTP_400_BAD_REQUEST)

    def test_incident_filters_by_severity_and_status(self):
        low = Incident.objects.create(
            equipment=self.equipment, reported_by=self.admin, occurred_at=timezone.now(),
            description="Incidente leve", severity=Incident.Severity.LOW,
        )
        Incident.objects.create(
            equipment=self.equipment, reported_by=self.admin, occurred_at=timezone.now(),
            description="Incidente grave", severity=Incident.Severity.HIGH,
            status=Incident.Status.IN_REVIEW,
        )
        by_severity = self.client.get("/api/incidents/", {"severidad": Incident.Severity.LOW})
        by_status = self.client.get("/api/incidents/", {"estado": Incident.Status.IN_REVIEW})
        self.assertEqual(by_severity.status_code, status.HTTP_200_OK)
        self.assertEqual([item["id"] for item in by_severity.data], [low.pk])
        self.assertEqual(by_status.status_code, status.HTTP_200_OK)
        self.assertEqual(len(by_status.data), 1)
        invalid_severity = self.client.get("/api/incidents/?severidad=extrema")
        self.assertEqual(invalid_severity.status_code, status.HTTP_400_BAD_REQUEST)

    def test_operator_can_only_see_own_reports_without_view_permission(self):
        own = News.objects.create(
            equipment=self.equipment, reported_by=self.operator, description="Reporte propio",
        )
        News.objects.create(
            equipment=self.equipment, reported_by=self.admin, description="Reporte administrativo",
        )
        self.client.force_authenticate(self.operator)
        response = self.client.get("/api/news/")
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual([item["id"] for item in response.data], [own.pk])

    def test_operator_cannot_edit_own_incident_after_reporting(self):
        incident = Incident.objects.create(
            equipment=self.equipment, reported_by=self.operator, occurred_at=timezone.now(),
            description="Incidente reportado", severity=Incident.Severity.MEDIUM,
        )
        self.client.force_authenticate(self.operator)
        response = self.client.patch(
            f"/api/incidents/{incident.pk}/", {"description": "Intento de edición"}, format="json"
        )
        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)
        incident.refresh_from_db()
        self.assertEqual(incident.description, "Incidente reportado")

    def test_evidence_creation_links_record_and_assigns_uploader(self):
        news = News.objects.create(
            equipment=self.equipment, reported_by=self.admin, description="Falla reportada",
        )
        upload = SimpleUploadedFile("evidencia.jpg", b"imagen", content_type="image/jpeg")
        response = self.client.post(
            "/api/evidence/",
            {"record_type": "news", "record_id": news.pk, "file": upload},
            format="multipart",
        )
        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        evidence = Evidence.objects.get(pk=response.data["id"])
        self.assertEqual(evidence.uploaded_by, self.admin)
        self.assertEqual(evidence.object_id, news.pk)
        self.assertEqual(evidence.content_type.model, "news")
        self.assertEqual(response.data["record_type"], "news")

    def test_evidence_rejects_unknown_record_and_invalid_extension(self):
        unknown_record = SimpleUploadedFile("evidencia.jpg", b"imagen", content_type="image/jpeg")
        missing = self.client.post(
            "/api/evidence/", {"record_type": "news", "record_id": 999999, "file": unknown_record},
            format="multipart",
        )
        invalid_file = SimpleUploadedFile("evidencia.exe", b"programa", content_type="application/octet-stream")
        news = News.objects.create(equipment=self.equipment, reported_by=self.admin, description="Reporte")
        invalid = self.client.post(
            "/api/evidence/", {"record_type": "news", "record_id": news.pk, "file": invalid_file},
            format="multipart",
        )
        self.assertEqual(missing.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(invalid.status_code, status.HTTP_400_BAD_REQUEST)

    def test_evidence_cannot_be_added_to_closed_maintenance(self):
        from maintenance.models import Maintenance
        maintenance = Maintenance.objects.create(
            equipment=self.equipment, maintenance_type=Maintenance.MaintenanceType.PREVENTIVE,
            scheduled_date=timezone.localdate(), priority=Maintenance.Priority.MEDIUM,
            created_by=self.admin, status=Maintenance.Status.CANCELLED,
        )
        upload = SimpleUploadedFile("evidencia.pdf", b"documento", content_type="application/pdf")
        response = self.client.post(
            "/api/evidence/",
            {"record_type": "maintenance", "record_id": maintenance.pk, "file": upload},
            format="multipart",
        )
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
