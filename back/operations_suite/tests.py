import tempfile
from datetime import date, timedelta

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings
from rest_framework import status
from rest_framework.test import APITestCase

from accounts.models import User
from catalog.models import (
    ChecklistItem,
    ChecklistItemOrder,
    Equipment,
    EquipmentType,
    InspectionChecklist,
    ItemCategory,
)
from maintenance.models import Maintenance
from operational_reports.models import Incident, News

from .models import CriticalAlert, Notification, SSTTracking, SystemParameter


class OperationsSuiteApiTests(APITestCase):
    def setUp(self):
        media_dir = tempfile.TemporaryDirectory()
        self.addCleanup(media_dir.cleanup)
        media_override = override_settings(MEDIA_ROOT=media_dir.name)
        media_override.enable()
        self.addCleanup(media_override.disable)

        self.admin = User.objects.create_user(
            username="admin",
            password="Admin-password-123",
            document="90000001",
            full_name="Admin Suite",
            role=User.Role.ADMINISTRADOR,
        )
        self.jefe = User.objects.create_user(
            username="jefe",
            password="Jefe-password-123",
            document="90000002",
            full_name="Jefe Taller",
            role=User.Role.JEFE_TALLER,
        )
        self.sst = User.objects.create_user(
            username="sst",
            password="Sst-password-123",
            document="90000003",
            full_name="Encargado SST",
            role=User.Role.SST,
        )
        self.operario = User.objects.create_user(
            username="operario",
            password="Operario-password-123",
            document="90000004",
            full_name="Operario Uno",
            role=User.Role.OPERARIO,
        )

        self.eq_type = EquipmentType.objects.create(name="Excavadora")
        self.equipment = Equipment.objects.create(
            identifier="EXC-001",
            equipment_type=self.eq_type,
            model="CAT 320",
        )

    # --- HU-07 ---
    def test_hu07_admin_can_configure_parameters_with_range_validation_and_history(self):
        self.client.force_authenticate(self.admin)
        invalid = self.client.patch(
            "/api/suite/parameters/",
            {"session_inactivity_minutes": 1},
            format="json",
        )
        self.assertEqual(invalid.status_code, status.HTTP_400_BAD_REQUEST)

        valid = self.client.patch(
            "/api/suite/parameters/",
            {
                "session_inactivity_minutes": 45,
                "alert_advance_days": 20,
                "max_evidence_size_mb": 10,
                "allowed_evidence_formats": ["pdf", "png"],
            },
            format="json",
        )
        self.assertEqual(valid.status_code, status.HTTP_200_OK)
        self.assertEqual(SystemParameter.get_solo().max_evidence_size_mb, 10)

        history = self.client.get("/api/suite/parameters/history/")
        self.assertEqual(history.status_code, status.HTTP_200_OK)
        self.assertGreaterEqual(len(history.data), 2)

    # --- HU-16 & HU-17 ---
    def test_hu16_hu17_workshop_lists_and_evaluates_news(self):
        news = News.objects.create(
            equipment=self.equipment,
            reported_by=self.operario,
            type=News.Type.MECHANICAL_FAILURE,
            description="Fuga hidráulica en brazo",
        )
        self.client.force_authenticate(self.jefe)

        listing = self.client.get(f"/api/suite/workshop/news/?equipo={self.equipment.identifier}")
        self.assertEqual(listing.status_code, status.HTTP_200_OK)
        self.assertEqual(len(listing.data), 1)

        # Descartar sin justificación falla (CA3)
        bad_discard = self.client.post(
            f"/api/suite/workshop/news/{news.pk}/evaluate/",
            {"decision": "descartar", "justification": ""},
            format="json",
        )
        self.assertEqual(bad_discard.status_code, status.HTTP_400_BAD_REQUEST)

        # Evaluar con mantenimiento correctivo pasa a 'Evaluada' (CA1, CA2, CA4)
        evaluate_resp = self.client.post(
            f"/api/suite/workshop/news/{news.pk}/evaluate/",
            {"decision": "evaluar", "maintenance_type": "correctivo"},
            format="json",
        )
        self.assertEqual(evaluate_resp.status_code, status.HTTP_201_CREATED)
        self.assertEqual(Maintenance.objects.filter(novedad=news).count(), 1)

        detail = self.client.get(f"/api/suite/workshop/news/{news.pk}/")
        self.assertEqual(detail.data["estado"], "Evaluada")

    # --- HU-27 ---
    def test_hu27_sst_tracking_observations_actions_and_closing_rule(self):
        incident = Incident.objects.create(
            equipment=self.equipment,
            reported_by=self.operario,
            occurred_at="2026-12-01T10:00:00Z",
            description="Conato de incendio en motor",
            severity=Incident.Severity.HIGH,
        )
        self.client.force_authenticate(self.sst)

        obs_resp = self.client.post(
            f"/api/suite/sst/reports/incident/{incident.pk}/tracking/observations/",
            {"note": "Se inspecciona extintor y cableado."},
            format="json",
        )
        self.assertEqual(obs_resp.status_code, status.HTTP_201_CREATED)

        act_resp = self.client.post(
            f"/api/suite/sst/reports/incident/{incident.pk}/tracking/actions/",
            {
                "description": "Reemplazar arnés eléctrico",
                "responsible": self.jefe.pk,
                "commitment_date": str(date.today() + timedelta(days=3)),
            },
            format="json",
        )
        self.assertEqual(act_resp.status_code, status.HTTP_201_CREATED)

        # Cerrar sin observación exige justificación (CA4)
        close_fail = self.client.post(
            f"/api/suite/sst/reports/incident/{incident.pk}/tracking/status/",
            {"status": SSTTracking.Status.CLOSED},
            format="json",
        )
        self.assertEqual(close_fail.status_code, status.HTTP_400_BAD_REQUEST)

        close_ok = self.client.post(
            f"/api/suite/sst/reports/incident/{incident.pk}/tracking/status/",
            {
                "status": SSTTracking.Status.CLOSED,
                "closing_observation": "Arnés reemplazado y verificado por SST.",
            },
            format="json",
        )
        self.assertEqual(close_ok.status_code, status.HTTP_200_OK)
        self.assertEqual(close_ok.data["status"], SSTTracking.Status.CLOSED)

    # --- HU-28 ---
    def test_hu28_sst_queries_equipment_status_and_readonly_maintenance(self):
        Maintenance.objects.create(
            equipment=self.equipment,
            maintenance_type=Maintenance.MaintenanceType.PREVENTIVE,
            scheduled_date=date.today(),
            priority=Maintenance.Priority.MEDIUM,
            created_by=self.jefe,
        )
        self.client.force_authenticate(self.sst)
        resp = self.client.get(f"/api/suite/sst/equipments-status/?tipo={self.eq_type.pk}")
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.assertEqual(resp.data[0]["identifier"], self.equipment.identifier)
        self.assertIsNotNone(resp.data[0]["active_maintenance"])

    # --- HU-29 ---
    def test_hu29_document_upload_and_versioned_replacement(self):
        self.client.force_authenticate(self.admin)
        file_v1 = SimpleUploadedFile("soat_v1.pdf", b"%PDF-1.4 v1", content_type="application/pdf")
        create_resp = self.client.post(
            "/api/suite/documents/",
            {
                "title": "SOAT Excavadora 2026",
                "category": "soat",
                "equipment": self.equipment.identifier,
                "issue_date": "2026-01-01",
                "expiration_date": "2026-12-31",
                "file": file_v1,
            },
            format="multipart",
        )
        self.assertEqual(create_resp.status_code, status.HTTP_201_CREATED)
        doc_id = create_resp.data["id"]

        file_v2 = SimpleUploadedFile("soat_v2.pdf", b"%PDF-1.4 v2", content_type="application/pdf")
        replace_resp = self.client.post(
            f"/api/suite/documents/{doc_id}/replace/",
            {
                "issue_date": "2026-12-01",
                "expiration_date": "2027-12-01",
                "file": file_v2,
            },
            format="multipart",
        )
        self.assertEqual(replace_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(replace_resp.data["current_version"], 2)
        self.assertEqual(len(replace_resp.data["versions"]), 2)

    # --- HU-32 & HU-33 ---
    def test_hu32_hu33_notifications_and_critical_alert_lifecycle(self):
        # HU-32: Al crear novedad, SST recibe notificación
        News.objects.create(
            equipment=self.equipment,
            reported_by=self.operario,
            type=News.Type.DAMAGE,
            description="Espejo retrovisor roto",
        )
        self.client.force_authenticate(self.sst)
        unread = self.client.get("/api/suite/notifications/unread-count/")
        self.assertEqual(unread.data["unread_count"], 1)

        # HU-33: Inspección con ítem crítico en falla genera alerta destacada y marca equipo
        cat = ItemCategory.objects.create(name="Frenos")
        crit_item = ChecklistItem.objects.create(
            identifier="ITM-FRN-01", name="Freno de emergencia", category=cat, is_critical=True
        )
        chk = InspectionChecklist.objects.create(identifier="CHK-EXC", name="Lista Excavadora")
        chk.equipment_types.add(self.eq_type)
        ChecklistItemOrder.objects.create(checklist=chk, item=crit_item, position=1)

        self.client.force_authenticate(self.operario)
        insp_resp = self.client.post(
            "/api/inspections/records/",
            {
                "equipment": self.equipment.identifier,
                "checklist": chk.identifier,
                "responses": [{"item": crit_item.identifier, "result": "does_not_comply"}],
            },
            format="json",
        )
        self.assertEqual(insp_resp.status_code, status.HTTP_201_CREATED)

        self.equipment.refresh_from_db()
        self.assertEqual(self.equipment.status, Equipment.Status.NOT_USABLE)

        self.client.force_authenticate(self.sst)
        active_alerts = self.client.get("/api/suite/critical-alerts/active/")
        self.assertEqual(len(active_alerts.data), 1)
        self.assertTrue(active_alerts.data[0]["is_highlighted"])