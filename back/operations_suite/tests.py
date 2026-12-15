import tempfile
from datetime import date, datetime, time, timedelta
from datetime import timezone as dt_timezone
from unittest.mock import patch
from io import BytesIO

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings
from django.utils import timezone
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
from maintenance.models import Maintenance, MaintenanceStatusHistory
from operational_reports.models import Incident, News
from inspections.models import Inspection, InspectionResponse

from .models import AssociatedDocument, CriticalAlert, NewsEvaluation, NewsTypeCatalog, Notification, SeverityCatalog, SSTAction, SSTTracking, SystemParameter


@override_settings(SUPABASE_STORAGE_ENABLED=False)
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

    def test_hu07_catalog_changes_are_used_by_operational_reports(self):
        self.client.force_authenticate(self.admin)
        type_resp = self.client.post(
            "/api/suite/catalogs/news-types/",
            {"code": "derrame_quimico", "name": "Derrame químico", "is_active": True},
            format="json",
        )
        severity_resp = self.client.post(
            "/api/suite/catalogs/severities/",
            {"code": "critica", "name": "Crítica", "level": 4, "color_hex": "#DC2626"},
            format="json",
        )
        self.assertEqual(type_resp.status_code, status.HTTP_201_CREATED)
        self.assertEqual(severity_resp.status_code, status.HTTP_201_CREATED)

        news_resp = self.client.post(
            "/api/news/",
            {"equipment": self.equipment.identifier, "tipo": "derrame_quimico", "description": "Derrame"},
            format="json",
        )
        incident_resp = self.client.post(
            "/api/incidents/",
            {
                "equipment": self.equipment.identifier,
                "occurred_at": "2026-12-01T10:00:00Z",
                "description": "Derrame grave",
                "severidad": "critica",
            },
            format="json",
        )
        self.assertEqual(news_resp.status_code, status.HTTP_201_CREATED)
        self.assertEqual(incident_resp.status_code, status.HTTP_201_CREATED)
        filtered = self.client.get("/api/incidents/?severidad=critica")
        self.assertEqual([row["id"] for row in filtered.data], [incident_resp.data["id"]])

    def test_document_expiration_alert_uses_configured_advance_days(self):
        params = SystemParameter.get_solo()
        params.alert_advance_days = 2
        params.save(update_fields=["alert_advance_days"])
        today = timezone.localdate()
        expiring = AssociatedDocument.objects.create(
            title="SOAT próximo a vencer",
            equipment=self.equipment,
            issue_date=today - timedelta(days=30),
            expiration_date=today + timedelta(days=2),
            created_by=self.admin,
        )
        AssociatedDocument.objects.create(
            title="SOAT fuera de ventana",
            equipment=self.equipment,
            issue_date=today - timedelta(days=30),
            expiration_date=today + timedelta(days=3),
            created_by=self.admin,
        )

        self.client.force_authenticate(self.admin)
        response = self.client.get("/api/suite/documents/expiring/")
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual([row["id"] for row in response.data], [expiring.pk])
        self.assertTrue(response.data[0]["expires_within_alert_window"])

    def test_configured_evidence_formats_apply_to_report_and_inspection_uploads(self):
        params = SystemParameter.get_solo()
        params.max_evidence_size_mb = 1
        params.allowed_evidence_formats = ["webp"]
        params.save(update_fields=["max_evidence_size_mb", "allowed_evidence_formats"])
        news = News.objects.create(
            equipment=self.equipment,
            reported_by=self.operario,
            type=News.Type.DAMAGE,
            description="Falla con evidencia WebP",
        )
        self.client.force_authenticate(self.admin)

        report_upload = self.client.post(
            "/api/evidence/",
            {
                "record_type": "news",
                "record_id": news.pk,
                "file": SimpleUploadedFile("report.webp", b"webp", content_type="image/webp"),
            },
            format="multipart",
        )
        inspection_upload = self.client.post(
            "/api/inspections/evidence/",
            {
                "record_type": "news",
                "record_id": news.pk,
                "file": SimpleUploadedFile("inspection.webp", b"webp", content_type="image/webp"),
            },
            format="multipart",
        )
        self.assertEqual(report_upload.status_code, status.HTTP_201_CREATED)
        self.assertEqual(inspection_upload.status_code, status.HTTP_201_CREATED)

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
        self.assertEqual(detail.data["maintenance_id"], Maintenance.objects.get(novedad=news).pk)
        evaluated = self.client.get("/api/suite/workshop/news/?estado=evaluada")
        self.assertEqual([row["id"] for row in evaluated.data], [news.pk])

        discarded_news = News.objects.create(
            equipment=self.equipment,
            reported_by=self.operario,
            type=News.Type.DAMAGE,
            description="Rayón en cabina",
        )
        self.client.post(
            f"/api/suite/workshop/news/{discarded_news.pk}/evaluate/",
            {"decision": "descartar", "justification": "Daño superficial sin intervención."},
            format="json",
        )
        discarded = self.client.get("/api/suite/workshop/news/?estado=descartada")
        self.assertEqual([row["id"] for row in discarded.data], [discarded_news.pk])

    def test_hu17_scheduling_from_news_counts_as_evaluation_and_avoids_duplicates(self):
        news = News.objects.create(
            equipment=self.equipment,
            reported_by=self.operario,
            type=News.Type.MECHANICAL_FAILURE,
            description="Ruido en caja de cambios",
        )
        self.client.force_authenticate(self.jefe)
        payload = {
            "equipment": self.equipment.identifier,
            "maintenance_type": "correctivo",
            "scheduled_date": "2026-12-15",
            "priority": "media",
            "description": "Revisar sincronizadores",
            "novedad": news.pk,
        }

        # Programar desde la novedad la deja evaluada: ya no está pendiente
        manual = self.client.post("/api/maintenance/", payload, format="json")
        self.assertEqual(manual.status_code, status.HTTP_201_CREATED)
        news.refresh_from_db()
        self.assertEqual(news.status, News.Status.IN_REVIEW)
        evaluation = NewsEvaluation.objects.get(news=news)
        self.assertEqual(evaluation.decision, NewsEvaluation.Decision.APPROVE_MAINTENANCE)
        self.assertEqual(evaluation.maintenance_type, "correctivo")
        self.assertEqual(evaluation.justification, "Revisar sincronizadores")
        self.assertEqual(evaluation.generated_maintenance_id, manual.data["id"])
        self.assertEqual(evaluation.evaluated_by, self.jefe)
        detail = self.client.get(f"/api/suite/workshop/news/{news.pk}/")
        self.assertEqual(detail.data["estado"], "Evaluada")
        pending = self.client.get("/api/suite/workshop/news/?estado=reported")
        self.assertNotIn(news.pk, [row["id"] for row in pending.data])

        # No se puede volver a evaluar ni descartar, ni abrir un segundo mantenimiento
        for body in (
            {"decision": "evaluar", "maintenance_type": "correctivo"},
            {"decision": "descartar", "justification": "No requiere intervención."},
        ):
            again = self.client.post(f"/api/suite/workshop/news/{news.pk}/evaluate/", body, format="json")
            self.assertEqual(again.status_code, status.HTTP_400_BAD_REQUEST)
        duplicate = self.client.post("/api/maintenance/", payload, format="json")
        self.assertEqual(duplicate.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(Maintenance.objects.filter(novedad=news).count(), 1)

        # Con el mantenimiento cancelado puede programarse otro sin duplicar la evaluación
        Maintenance.objects.filter(pk=manual.data["id"]).update(status=Maintenance.Status.CANCELLED)
        replacement = self.client.post("/api/maintenance/", payload, format="json")
        self.assertEqual(replacement.status_code, status.HTTP_201_CREATED)
        self.assertEqual(NewsEvaluation.objects.filter(news=news).count(), 1)

    def test_hu17_evaluation_copies_its_text_to_the_generated_maintenance(self):
        news = News.objects.create(
            equipment=self.equipment,
            reported_by=self.operario,
            type=News.Type.MECHANICAL_FAILURE,
            description="Luces de freno apagadas",
        )
        self.client.force_authenticate(self.jefe)
        evaluated = self.client.post(
            f"/api/suite/workshop/news/{news.pk}/evaluate/",
            {"decision": "evaluar", "maintenance_type": "correctivo", "justification": "Cambiar bombillos y revisar fusible"},
            format="json",
        )
        self.assertEqual(evaluated.status_code, status.HTTP_201_CREATED)
        maintenance = Maintenance.objects.get(pk=evaluated.data["generated_maintenance"])
        self.assertEqual(maintenance.description, "Cambiar bombillos y revisar fusible")

    def test_hu17_evaluation_schedules_with_colombia_date_not_server_date(self):
        news = News.objects.create(
            equipment=self.equipment,
            reported_by=self.operario,
            type=News.Type.MECHANICAL_FAILURE,
            description="Pérdida de presión",
        )
        self.client.force_authenticate(self.jefe)
        # 8 de diciembre 01:00 UTC = 7 de diciembre 20:00 en Bogotá
        ahora_utc = datetime(2026, 12, 8, 1, 0, tzinfo=dt_timezone.utc)
        with patch("django.utils.timezone.now", return_value=ahora_utc):
            evaluated = self.client.post(
                f"/api/suite/workshop/news/{news.pk}/evaluate/",
                {"decision": "evaluar", "maintenance_type": "correctivo"},
                format="json",
            )
        self.assertEqual(evaluated.status_code, status.HTTP_201_CREATED)
        maintenance = Maintenance.objects.get(pk=evaluated.data["generated_maintenance"])
        self.assertEqual(maintenance.scheduled_date, date(2026, 12, 7))

    def test_hu16_news_is_critical_only_when_a_critical_item_failed(self):
        cat = ItemCategory.objects.create(name="General")
        limpieza = ChecklistItem.objects.create(identifier="ITM-LIM-01", name="Limpieza", category=cat, is_critical=False)
        freno = ChecklistItem.objects.create(identifier="ITM-FRE-01", name="Freno de servicio", category=cat, is_critical=True)
        checklist = InspectionChecklist.objects.create(identifier="CHK-CRIT", name="Lista criticidad")

        def novedad_desde_inspeccion(item, descripcion):
            inspection = Inspection.objects.create(
                equipment=self.equipment, checklist=checklist, checklist_version=1,
                performed_by=self.operario, status=Inspection.Status.COMPLETED,
            )
            InspectionResponse.objects.create(
                inspection=inspection, item=item, result=InspectionResponse.Result.DOES_NOT_COMPLY,
            )
            return News.objects.create(
                equipment=self.equipment, reported_by=self.operario, type=News.Type.DAMAGE,
                description=descripcion, source_inspection=inspection,
            )

        no_critica = novedad_desde_inspeccion(limpieza, "Cabina sucia")
        critica = novedad_desde_inspeccion(freno, "Freno no responde")
        self.client.force_authenticate(self.jefe)

        detalle = self.client.get(f"/api/suite/workshop/news/{no_critica.pk}/")
        self.assertFalse(detalle.data["originated_from_critical_item"])
        self.assertEqual(detalle.data["critical_items"], [])

        detalle = self.client.get(f"/api/suite/workshop/news/{critica.pk}/")
        self.assertTrue(detalle.data["originated_from_critical_item"])
        self.assertEqual([item["name"] for item in detalle.data["critical_items"]], ["Freno de servicio"])

        # El filtro de la API aplica el mismo criterio
        filtradas = self.client.get("/api/suite/workshop/news/?solo_criticas=true")
        self.assertEqual([row["id"] for row in filtradas.data], [critica.pk])

    def test_hu17_evaluation_reuses_open_maintenance_from_previous_data(self):
        # Datos anteriores al cambio: novedad con mantenimiento abierto y sin evaluación
        news = News.objects.create(
            equipment=self.equipment,
            reported_by=self.operario,
            type=News.Type.MECHANICAL_FAILURE,
            description="Fuga en manguera",
        )
        existing = Maintenance.objects.create(
            equipment=self.equipment,
            maintenance_type=Maintenance.MaintenanceType.CORRECTIVE,
            scheduled_date=date(2026, 12, 15),
            priority=Maintenance.Priority.HIGH,
            created_by=self.jefe,
            novedad=news,
        )
        self.client.force_authenticate(self.jefe)

        discard = self.client.post(
            f"/api/suite/workshop/news/{news.pk}/evaluate/",
            {"decision": "descartar", "justification": "No aplica."},
            format="json",
        )
        self.assertEqual(discard.status_code, status.HTTP_400_BAD_REQUEST)

        evaluate = self.client.post(
            f"/api/suite/workshop/news/{news.pk}/evaluate/",
            {"decision": "evaluar", "maintenance_type": "correctivo"},
            format="json",
        )
        self.assertEqual(evaluate.status_code, status.HTTP_201_CREATED)
        self.assertEqual(evaluate.data["generated_maintenance"], existing.pk)
        self.assertEqual(Maintenance.objects.filter(novedad=news).count(), 1)

    def test_hu17_discarded_news_cannot_get_a_maintenance(self):
        news = News.objects.create(
            equipment=self.equipment,
            reported_by=self.operario,
            type=News.Type.DAMAGE,
            description="Rayón en cabina",
        )
        self.client.force_authenticate(self.jefe)
        self.client.post(
            f"/api/suite/workshop/news/{news.pk}/evaluate/",
            {"decision": "descartar", "justification": "Daño superficial."},
            format="json",
        )
        created = self.client.post(
            "/api/maintenance/",
            {
                "equipment": self.equipment.identifier,
                "maintenance_type": "correctivo",
                "scheduled_date": "2026-12-15",
                "priority": "baja",
                "novedad": news.pk,
            },
            format="json",
        )
        self.assertEqual(created.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertFalse(Maintenance.objects.filter(novedad=news).exists())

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

        invalid_action = self.client.post(
            f"/api/suite/sst/reports/incident/{incident.pk}/tracking/actions/",
            {
                "description": "Asignación a un operario no permitida",
                "responsible": self.operario.pk,
                "commitment_date": str(date.today() + timedelta(days=3)),
            },
            format="json",
        )
        self.assertEqual(invalid_action.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(SSTAction.objects.count(), 0)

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
        reopen = self.client.post(
            f"/api/suite/sst/reports/incident/{incident.pk}/tracking/status/",
            {"status": SSTTracking.Status.OPEN},
            format="json",
        )
        self.assertEqual(reopen.status_code, status.HTTP_400_BAD_REQUEST)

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

    def test_hu30_grouped_documents_status_and_protected_file_access(self):
        self.client.force_authenticate(self.admin)
        today = timezone.localdate()
        created = []
        for target_field, target_value, title, expiration in (
            ("equipment", self.equipment.identifier, "SOAT equipo", today.isoformat()),
            ("operator", self.operario.pk, "Licencia operario", (today - timedelta(days=1)).isoformat()),
            ("operator", self.operario.pk, "Certificado sin vencimiento", ""),
        ):
            payload = {
                "title": title,
                "category": "soat" if target_field == "equipment" else "licencia",
                target_field: target_value,
                "issue_date": (today - timedelta(days=30)).isoformat(),
                "file": SimpleUploadedFile(f"{title}.pdf", b"%PDF-1.4 document", content_type="application/pdf"),
            }
            if expiration:
                payload["expiration_date"] = expiration
            response = self.client.post("/api/suite/documents/", payload, format="multipart")
            self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.data)
            created.append(response.data)

        equipment_docs = self.client.get(
            f"/api/suite/documents/grouped/?equipo={self.equipment.identifier}"
        )
        self.assertEqual(equipment_docs.status_code, status.HTTP_200_OK)
        equipment_document = equipment_docs.data["categories"][0]["documents"][0]
        self.assertEqual(equipment_document["validity_status"], "Vigente")

        operator_docs = self.client.get(
            f"/api/suite/documents/grouped/?operario={self.operario.document}"
        )
        self.assertEqual(operator_docs.status_code, status.HTTP_200_OK)
        grouped = {row["category"]: row["documents"] for row in operator_docs.data["categories"]}
        statuses = {row["title"]: row["validity_status"] for row in grouped["licencia"]}
        self.assertEqual(statuses["Licencia operario"], "Vencido")
        self.assertIsNone(statuses["Certificado sin vencimiento"])

        document_id = created[0]["id"]
        viewed = self.client.get(f"/api/suite/documents/{document_id}/view/")
        downloaded = self.client.get(f"/api/suite/documents/{document_id}/download/")
        version_viewed = self.client.get(created[0]["versions"][0]["file_url"])
        self.assertEqual(viewed.status_code, status.HTTP_200_OK)
        self.assertTrue(viewed["Content-Disposition"].startswith("inline;"))
        self.assertEqual(downloaded.status_code, status.HTTP_200_OK)
        self.assertTrue(downloaded["Content-Disposition"].startswith("attachment;"))
        self.assertIn("SOAT equipo.pdf", downloaded["Content-Disposition"])
        self.assertEqual(version_viewed.status_code, status.HTTP_200_OK)
        # Leer el contenido cierra el archivo. No se usa response.close(): dispara la
        # señal request_finished, que cierra la conexión a la base de datos y hacía
        # fallar todas las pruebas que corrían después.
        for response in (viewed, downloaded, version_viewed):
            self.assertTrue(b"".join(response.streaming_content))

        self.client.force_authenticate(self.operario)
        denied = self.client.get(f"/api/suite/documents/{document_id}/download/")
        self.assertEqual(denied.status_code, status.HTTP_403_FORBIDDEN)

    def test_hu30_grouped_documents_validates_target_and_not_found(self):
        self.client.force_authenticate(self.sst)
        self.assertEqual(
            self.client.get("/api/suite/documents/grouped/").status_code,
            status.HTTP_400_BAD_REQUEST,
        )
        missing_equipment = self.client.get("/api/suite/documents/grouped/?equipo=NO-EXISTE")
        self.assertEqual(missing_equipment.status_code, status.HTTP_404_NOT_FOUND)
        missing_operator = self.client.get("/api/suite/documents/grouped/?operario=999999")
        self.assertEqual(missing_operator.status_code, status.HTTP_404_NOT_FOUND)
        missing_document = self.client.get("/api/suite/documents/999999/download/")
        self.assertEqual(missing_document.status_code, status.HTTP_404_NOT_FOUND)

    def test_hu31_pending_documents_use_explicit_requirements_and_update_after_upload(self):
        self.client.force_authenticate(self.admin)
        unconfigured = self.client.get("/api/suite/documents/pending/")
        self.assertEqual(unconfigured.status_code, status.HTTP_200_OK)
        self.assertFalse(unconfigured.data["requirements_configured"])
        self.assertEqual(unconfigured.data["count"], 0)

        equipment_requirement = self.client.post(
            "/api/suite/document-requirements/",
            {
                "entity_type": "equipment",
                "equipment_type": self.eq_type.pk,
                "category": "soat",
            },
            format="json",
        )
        operator_requirement = self.client.post(
            "/api/suite/document-requirements/",
            {"entity_type": "operator", "operator_role": User.Role.OPERARIO, "category": "licencia"},
            format="json",
        )
        self.assertEqual(equipment_requirement.status_code, status.HTTP_201_CREATED, equipment_requirement.data)
        self.assertEqual(operator_requirement.status_code, status.HTTP_201_CREATED, operator_requirement.data)
        duplicate_requirement = self.client.post(
            "/api/suite/document-requirements/",
            {
                "entity_type": "equipment",
                "equipment_type": self.eq_type.pk,
                "category": "soat",
            },
            format="json",
        )
        self.assertEqual(duplicate_requirement.status_code, status.HTTP_400_BAD_REQUEST)

        pending = self.client.get("/api/suite/documents/pending/")
        self.assertTrue(pending.data["requirements_configured"])
        self.assertEqual(pending.data["count"], 2)
        self.assertEqual(pending.data["missing_count"], 2)
        self.assertEqual({row["reason"] for row in pending.data["results"]}, {"missing"})
        operator_pending = self.client.get(
            f"/api/suite/documents/pending/?operario={self.operario.document}"
        )
        self.assertEqual(operator_pending.data["count"], 1)
        search_pending = self.client.get("/api/suite/documents/pending/?search=EXC-001")
        self.assertEqual(search_pending.data["count"], 1)

        today = timezone.localdate()
        expired_upload = self.client.post(
            "/api/suite/documents/",
            {
                "title": "SOAT vencido",
                "category": "soat",
                "equipment": self.equipment.identifier,
                "issue_date": (today - timedelta(days=365)).isoformat(),
                "expiration_date": (today - timedelta(days=1)).isoformat(),
                "file": SimpleUploadedFile("soat-vencido.pdf", b"%PDF expired", content_type="application/pdf"),
            },
            format="multipart",
        )
        self.assertEqual(expired_upload.status_code, status.HTTP_201_CREATED, expired_upload.data)
        pending = self.client.get("/api/suite/documents/pending/?equipo=EXC-001")
        self.assertEqual(pending.data["count"], 1)
        self.assertEqual(pending.data["expired_count"], 1)
        self.assertEqual(pending.data["results"][0]["reason"], "expired")
        self.assertEqual(pending.data["results"][0]["document_name"], "SOAT vencido")

        valid_upload = self.client.post(
            "/api/suite/documents/",
            {
                "title": "Licencia vigente",
                "category": "licencia",
                "operator": self.operario.pk,
                "issue_date": today.isoformat(),
                "expiration_date": (today + timedelta(days=365)).isoformat(),
                "file": SimpleUploadedFile("licencia.pdf", b"%PDF valid", content_type="application/pdf"),
            },
            format="multipart",
        )
        self.assertEqual(valid_upload.status_code, status.HTTP_201_CREATED, valid_upload.data)
        all_pending = self.client.get("/api/suite/documents/pending/")
        self.assertEqual(all_pending.data["count"], 1)
        self.assertEqual(all_pending.data["results"][0]["reason"], "expired")

        filtered = self.client.get(
            "/api/suite/documents/pending/?categoria=soat&motivo=expired&tipo_entidad=equipment"
        )
        self.assertEqual(filtered.data["count"], 1)
        self.assertEqual(filtered.data["expired_count"], 1)
        no_match = self.client.get("/api/suite/documents/pending/?motivo=missing")
        self.assertEqual(no_match.data["count"], 0)

        valid_equipment_upload = self.client.post(
            "/api/suite/documents/",
            {
                "title": "SOAT vigente",
                "category": "soat",
                "equipment": self.equipment.identifier,
                "issue_date": today.isoformat(),
                "expiration_date": (today + timedelta(days=365)).isoformat(),
                "file": SimpleUploadedFile("soat-vigente.pdf", b"%PDF valid", content_type="application/pdf"),
            },
            format="multipart",
        )
        self.assertEqual(valid_equipment_upload.status_code, status.HTTP_201_CREATED, valid_equipment_upload.data)
        complete = self.client.get("/api/suite/documents/pending/")
        self.assertEqual(complete.data["count"], 0)

    def test_hu31_requirement_validation_and_permissions(self):
        self.client.force_authenticate(self.admin)
        invalid = self.client.post(
            "/api/suite/document-requirements/",
            {"entity_type": "equipment", "category": "soat"},
            format="json",
        )
        self.assertEqual(invalid.status_code, status.HTTP_400_BAD_REQUEST)
        invalid_filter = self.client.get("/api/suite/documents/pending/?motivo=unknown")
        self.assertEqual(invalid_filter.status_code, status.HTTP_400_BAD_REQUEST)
        missing_equipment = self.client.get("/api/suite/documents/pending/?equipo=NO-EXISTE")
        self.assertEqual(missing_equipment.status_code, status.HTTP_404_NOT_FOUND)

        self.client.force_authenticate(self.operario)
        self.assertEqual(
            self.client.get("/api/suite/documents/pending/").status_code,
            status.HTTP_403_FORBIDDEN,
        )
        denied_config = self.client.post(
            "/api/suite/document-requirements/",
            {"entity_type": "equipment", "equipment_type": self.eq_type.pk, "category": "soat"},
            format="json",
        )
        self.assertEqual(denied_config.status_code, status.HTTP_403_FORBIDDEN)

    def test_hu34_dashboard_returns_live_aggregated_indicators_for_sst_and_readonly(self):
        checklist = InspectionChecklist.objects.create(
            identifier="DASH-CHECK", name="Lista tablero"
        )
        inspection = Inspection.objects.create(
            equipment=self.equipment,
            checklist=checklist,
            checklist_version=1,
            performed_by=self.operario,
            status=Inspection.Status.COMPLETED,
        )
        News.objects.create(
            equipment=self.equipment,
            reported_by=self.operario,
            type=News.Type.DAMAGE,
            description="Novedad abierta para tablero",
        )
        Incident.objects.create(
            equipment=self.equipment,
            reported_by=self.operario,
            occurred_at=timezone.now(),
            description="Incidente grave para tablero",
            severity=Incident.Severity.HIGH,
        )
        SeverityCatalog.objects.create(code="critica", name="Crítica", level=4)
        Incident.objects.create(
            equipment=self.equipment,
            reported_by=self.operario,
            occurred_at=timezone.now(),
            description="Incidente de severidad configurable",
            severity="critica",
        )
        Equipment.objects.create(
            identifier="EXC-002",
            equipment_type=self.eq_type,
            model="CAT 320",
            status=Equipment.Status.NOT_USABLE,
        )
        Maintenance.objects.create(
            equipment=self.equipment,
            maintenance_type=Maintenance.MaintenanceType.PREVENTIVE,
            scheduled_date=timezone.localdate(),
            priority=Maintenance.Priority.MEDIUM,
            created_by=self.admin,
            status=Maintenance.Status.SCHEDULED,
        )
        Maintenance.objects.create(
            equipment=self.equipment,
            maintenance_type=Maintenance.MaintenanceType.CORRECTIVE,
            scheduled_date=timezone.localdate(),
            priority=Maintenance.Priority.HIGH,
            created_by=self.admin,
            status=Maintenance.Status.IN_PROGRESS,
        )
        CriticalAlert.objects.create(
            inspection=inspection,
            equipment=self.equipment,
            failed_items=[{"item": "freno"}],
            reported_by=self.operario,
            status=CriticalAlert.Status.PENDING,
            is_highlighted=True,
        )

        self.client.force_authenticate(self.sst)
        response = self.client.get("/api/suite/dashboard/")
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        data = response.data["indicators"]
        self.assertEqual(data["inspections_today"], 1)
        self.assertEqual(data["open_news"], 1)
        self.assertEqual(
            {row["severity"]: row["total"] for row in data["incidents_by_severity"]}["grave"],
            1,
        )
        custom_severity = next(
            row for row in data["incidents_by_severity"] if row["severity"] == "critica"
        )
        self.assertEqual(custom_severity["label"], "Crítica")
        self.assertEqual(custom_severity["total"], 1)
        self.assertEqual(
            {row["status"]: row["total"] for row in data["equipment_by_status"]}["no_usable"],
            1,
        )
        self.assertEqual(data["maintenance_scheduled"], 1)
        self.assertEqual(data["maintenance_in_progress"], 1)
        self.assertEqual(data["active_alerts"], 1)
        self.assertIn("generated_at", response.data)
        self.assertEqual(response["Cache-Control"], "no-store, max-age=0")

        read_only = User.objects.create_user(
            username="gerencia", password="Gerencia-password-123",
            document="90000005", full_name="Gerencia", role=User.Role.LECTURA,
        )
        self.client.force_authenticate(read_only)
        readonly_response = self.client.get("/api/suite/dashboard/")
        self.assertEqual(readonly_response.status_code, status.HTTP_200_OK)
        self.assertEqual(readonly_response.data["indicators"]["open_news"], 1)

        self.client.force_authenticate(self.admin)
        Inspection.objects.create(
            equipment=self.equipment,
            checklist=checklist,
            checklist_version=1,
            performed_by=self.operario,
        )
        refreshed = self.client.get("/api/suite/dashboard/")
        self.assertEqual(refreshed.data["indicators"]["inspections_today"], 2)

    def test_hu34_dashboard_permissions_and_empty_indicators(self):
        self.client.force_authenticate(self.sst)
        empty = self.client.get("/api/suite/dashboard/")
        self.assertEqual(empty.status_code, status.HTTP_200_OK)
        self.assertEqual(empty.data["indicators"]["open_news"], 0)
        self.assertEqual(empty.data["indicators"]["maintenance_scheduled"], 0)
        self.assertTrue(all(
            row["total"] == 0 for row in empty.data["indicators"]["incidents_by_severity"]
        ))

        self.client.force_authenticate(self.jefe)
        self.assertEqual(
            self.client.get("/api/suite/dashboard/").status_code,
            status.HTTP_403_FORBIDDEN,
        )
        self.client.force_authenticate(self.operario)
        self.assertEqual(
            self.client.get("/api/suite/dashboard/").status_code,
            status.HTTP_403_FORBIDDEN,
        )
        self.client.force_authenticate(None)
        self.assertEqual(
            self.client.get("/api/suite/dashboard/").status_code,
            status.HTTP_401_UNAUTHORIZED,
        )

    def test_hu08_admin_platform_summary_uses_active_roles_equipment_and_month_bounds(self):
        checklist = InspectionChecklist.objects.create(
            identifier="SUMMARY-CHECK", name="Lista resumen"
        )
        current_month_inspection = Inspection.objects.create(
            equipment=self.equipment,
            checklist=checklist,
            checklist_version=1,
            performed_by=self.operario,
        )
        previous_month_day = timezone.localdate().replace(day=1) - timedelta(days=1)
        outside_inspection = Inspection.objects.create(
            equipment=self.equipment,
            checklist=checklist,
            checklist_version=1,
            performed_by=self.operario,
        )
        Inspection.objects.filter(pk=outside_inspection.pk).update(
            performed_at=timezone.make_aware(
                datetime.combine(previous_month_day, time(23, 59, 59))
            )
        )
        Equipment.objects.create(
            identifier="EXC-SUMMARY",
            equipment_type=self.eq_type,
            model="CAT 320",
            status=Equipment.Status.NOT_USABLE,
        )
        User.objects.create_user(
            username="inactive-operator",
            password="Inactive-password-123",
            document="90000006",
            full_name="Operario Inactivo",
            role=User.Role.OPERARIO,
            is_active=False,
        )

        self.client.force_authenticate(self.admin)
        response = self.client.get("/api/accounts/platform-summary/")
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertIn("generated_at", response.data)
        role_counts = {
            row["role"]: row["total"] for row in response.data["active_users_by_role"]
        }
        self.assertEqual(role_counts[User.Role.ADMINISTRADOR], 1)
        self.assertEqual(role_counts[User.Role.SST], 1)
        self.assertEqual(role_counts[User.Role.OPERARIO], 1)
        equipment_counts = {
            row["status"]: row["total"] for row in response.data["equipment_by_status"]
        }
        self.assertEqual(equipment_counts[Equipment.Status.USABLE], 1)
        self.assertEqual(equipment_counts[Equipment.Status.NOT_USABLE], 1)
        self.assertEqual(response.data["inspections_this_month"], 1)

        self.client.force_authenticate(self.sst)
        self.assertEqual(
            self.client.get("/api/accounts/platform-summary/").status_code,
            status.HTTP_403_FORBIDDEN,
        )
        self.client.force_authenticate(self.operario)
        self.assertEqual(
            self.client.get("/api/accounts/platform-summary/").status_code,
            status.HTTP_403_FORBIDDEN,
        )
        self.client.force_authenticate(None)
        self.assertEqual(
            self.client.get("/api/accounts/platform-summary/").status_code,
            status.HTTP_401_UNAUTHORIZED,
        )

    # --- HU-32 & HU-33 ---
    def test_hu32_hu33_notifications_and_critical_alert_lifecycle(self):
        # HU-32: Al crear novedad, SST recibe notificación
        News.objects.create(
            equipment=self.equipment,
            reported_by=self.operario,
            type=News.Type.DAMAGE,
            description="Espejo retrovisor roto",
        )
        incident = Incident.objects.create(
            equipment=self.equipment,
            reported_by=self.operario,
            occurred_at=timezone.now(),
            description="Falla durante la operación",
            severity=Incident.Severity.MEDIUM,
        )
        self.client.force_authenticate(self.sst)
        unread = self.client.get("/api/suite/notifications/unread-count/")
        self.assertEqual(unread.data["unread_count"], 2)
        notifications = self.client.get("/api/suite/notifications/?unread=true")
        incident_notification = next(
            row for row in notifications.data if row["record_type"] == "incident"
        )
        self.assertEqual(incident_notification["target_url"], f"/incidentes/{incident.pk}")
        marked = self.client.post(
            f"/api/suite/notifications/{incident_notification['id']}/mark-read/"
        )
        self.assertTrue(marked.data["is_read"])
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
        self.assertEqual(
            active_alerts.data[0]["failed_items"],
            [
                {
                    "item_identifier": crit_item.identifier,
                    "item_text": crit_item.name,
                    "notes": "",
                }
            ],
        )

        inspection_id = insp_resp.data["id"]
        self.client.force_authenticate(self.operario)
        linked_news = self.client.post(
            "/api/news/",
            {
                "equipment": self.equipment.identifier,
                "tipo": "damage",
                "description": "Falla del freno detectada en inspección",
                "source_inspection": inspection_id,
            },
            format="json",
        )
        self.assertEqual(linked_news.status_code, status.HTTP_201_CREATED)

        self.client.force_authenticate(self.sst)
        workshop_news = self.client.get(
            f"/api/suite/workshop/news/?equipo={self.equipment.identifier}"
        )
        linked_row = next(row for row in workshop_news.data if row["id"] == linked_news.data["id"])
        self.assertTrue(linked_row["originated_from_critical_item"])
        self.assertEqual(linked_row["critical_items"][0]["identifier"], crit_item.identifier)
        unrelated_row = next(
            row for row in workshop_news.data if row["id"] != linked_news.data["id"]
        )
        self.assertFalse(unrelated_row["originated_from_critical_item"])
        only_critical = self.client.get(
            f"/api/suite/workshop/news/?equipo={self.equipment.identifier}&solo_criticas=1"
        )
        self.assertEqual([row["id"] for row in only_critical.data], [linked_news.data["id"]])

        self.client.force_authenticate(self.jefe)
        evaluation = self.client.post(
            f"/api/suite/workshop/news/{linked_news.data['id']}/evaluate/",
            {"decision": "evaluar", "maintenance_type": "correctivo"},
            format="json",
        )
        self.assertEqual(evaluation.status_code, status.HTTP_201_CREATED)
        alert = CriticalAlert.objects.get(inspection_id=inspection_id)
        self.assertEqual(alert.status, CriticalAlert.Status.ATTENDED)
        self.assertFalse(alert.is_highlighted)
        self.assertEqual(alert.attended_by, self.jefe)

    # --- HU-35 a HU-37 ---
    def test_hu35_sst_statistics_match_filtered_records_and_group_by_category(self):
        checklist = InspectionChecklist.objects.create(
            identifier="STAT-CHECK", name="Lista estadística"
        )
        inspection = Inspection.objects.create(
            equipment=self.equipment, checklist=checklist, checklist_version=1,
            performed_by=self.operario, status=Inspection.Status.COMPLETED,
        )
        outside_inspection = Inspection.objects.create(
            equipment=self.equipment, checklist=checklist, checklist_version=1,
            performed_by=self.operario, status=Inspection.Status.COMPLETED,
        )
        previous_day = timezone.localdate() - timedelta(days=1)
        Inspection.objects.filter(pk=outside_inspection.pk).update(
            performed_at=timezone.make_aware(datetime.combine(previous_day, time(12)))
        )
        news = News.objects.create(
            equipment=self.equipment, reported_by=self.operario,
            type=News.Type.DAMAGE, description="Daño actual",
        )
        outside_news = News.objects.create(
            equipment=self.equipment, reported_by=self.operario,
            type=News.Type.MECHANICAL_FAILURE, description="Falla anterior",
        )
        News.objects.filter(pk=outside_news.pk).update(
            reported_at=timezone.make_aware(datetime.combine(previous_day, time(12)))
        )
        incident = Incident.objects.create(
            equipment=self.equipment, reported_by=self.operario,
            occurred_at=timezone.now(), description="Incidente grave",
            severity=Incident.Severity.HIGH,
        )

        self.client.force_authenticate(self.sst)
        response = self.client.get(
            "/api/suite/statistics/sst/",
            {
                "fecha_desde": timezone.localdate().isoformat(),
                "fecha_hasta": timezone.localdate().isoformat(),
                "equipo": self.equipment.identifier,
            },
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data["inspections"]["total"], 1)
        self.assertEqual(response.data["inspections"]["by_type"], [{"type": checklist.name, "total": 1}])
        self.assertEqual(response.data["news"]["total"], 1)
        self.assertEqual(response.data["news"]["by_type"], [{"type": News.Type.DAMAGE, "total": 1}])
        self.assertEqual(response.data["incidents"]["total"], 1)
        self.assertEqual(
            response.data["incidents"]["by_severity"],
            [{"severity": Incident.Severity.HIGH, "label": "Grave", "total": 1}],
        )
        no_matches = self.client.get("/api/suite/statistics/sst/?severidad=leve")
        self.assertEqual(no_matches.status_code, status.HTTP_200_OK)
        self.assertEqual(no_matches.data["incidents"]["total"], 0)
        self.assertEqual(response.data["inspections"]["by_equipment"][0]["equipment__identifier"], self.equipment.identifier)
        self.assertEqual(inspection.equipment_id, news.equipment_id)
        self.assertEqual(incident.equipment_id, self.equipment.identifier)

        NewsTypeCatalog.objects.create(code="derrame_quimico", name="Derrame químico")
        News.objects.create(
            equipment=self.equipment, reported_by=self.operario,
            type="derrame_quimico", description="Derrame en el área de trabajo",
        )
        custom_type = self.client.get("/api/suite/statistics/sst/?tipo=derrame_quimico")
        self.assertEqual(custom_type.status_code, status.HTTP_200_OK)
        self.assertEqual(custom_type.data["news"]["total"], 1)

    def test_hu35_and_hu36_statistics_reject_invalid_filters(self):
        self.client.force_authenticate(self.sst)
        invalid_sst_filters = (
            "/api/suite/statistics/sst/?fecha_desde=no-es-fecha",
            "/api/suite/statistics/sst/?fecha_desde=2026-12-20&fecha_hasta=2026-12-01",
            "/api/suite/statistics/sst/?equipo=EQUIPO-INEXISTENTE",
            "/api/suite/statistics/sst/?tipo=tipo-inexistente",
            "/api/suite/statistics/sst/?severidad=severidad-inexistente",
        )
        for url in invalid_sst_filters:
            with self.subTest(url=url):
                self.assertEqual(self.client.get(url).status_code, status.HTTP_400_BAD_REQUEST)

        self.client.force_authenticate(self.jefe)
        invalid_maintenance_filters = (
            "/api/suite/statistics/maintenance/?fecha_hasta=ayer",
            "/api/suite/statistics/maintenance/?fecha_desde=2026-12-20&fecha_hasta=2026-12-01",
            "/api/suite/statistics/maintenance/?equipo=EQUIPO-INEXISTENTE",
        )
        for url in invalid_maintenance_filters:
            with self.subTest(url=url):
                self.assertEqual(self.client.get(url).status_code, status.HTTP_400_BAD_REQUEST)

    def test_hu36_maintenance_statistics_use_status_history_for_average_duration(self):
        today = timezone.localdate()
        finished_at = timezone.now()
        maintenance = Maintenance.objects.create(
            equipment=self.equipment,
            maintenance_type=Maintenance.MaintenanceType.CORRECTIVE,
            scheduled_date=today,
            priority=Maintenance.Priority.HIGH,
            created_by=self.admin,
            status=Maintenance.Status.FINISHED,
            finished_at=finished_at,
        )
        MaintenanceStatusHistory.objects.create(
            maintenance=maintenance,
            previous_status=Maintenance.Status.SCHEDULED,
            new_status=Maintenance.Status.IN_PROGRESS,
            changed_by=self.jefe,
        )
        MaintenanceStatusHistory.objects.filter(maintenance=maintenance).update(
            changed_at=finished_at - timedelta(hours=3)
        )
        News.objects.create(
            equipment=self.equipment,
            reported_by=self.operario,
            type=News.Type.MECHANICAL_FAILURE,
            description="Falla asociada al equipo",
        )

        self.client.force_authenticate(self.jefe)
        response = self.client.get(
            "/api/suite/statistics/maintenance/",
            {
                "fecha_desde": today.isoformat(), "fecha_hasta": today.isoformat(),
                "equipo": self.equipment.identifier,
            },
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data["total"], 1)
        self.assertEqual(response.data["by_type"], [{"type": Maintenance.MaintenanceType.CORRECTIVE, "total": 1}])
        self.assertEqual(response.data["by_status"], [{"status": Maintenance.Status.FINISHED, "total": 1}])
        self.assertEqual(response.data["most_maintenances"][0]["total"], 1)
        self.assertEqual(response.data["most_failures"][0]["total"], 1)
        self.assertAlmostEqual(response.data["average_duration"]["hours"], 3)

        self.client.force_authenticate(self.operario)
        denied = self.client.get("/api/suite/statistics/maintenance/")
        self.assertEqual(denied.status_code, status.HTTP_403_FORBIDDEN)

    def test_hu37_sst_report_exports_pdf_and_excel_with_generation_metadata(self):
        News.objects.create(
            equipment=self.equipment,
            reported_by=self.operario,
            type=News.Type.DAMAGE,
            description="Reporte exportable",
        )
        self.client.force_authenticate(self.sst)
        xlsx = self.client.get("/api/suite/sst/reports/export/?formato=xlsx")
        pdf = self.client.get("/api/suite/sst/reports/export/?formato=pdf")
        self.assertEqual(xlsx.status_code, status.HTTP_200_OK)
        self.assertIn("spreadsheetml.sheet", xlsx["Content-Type"])
        self.assertTrue(xlsx["Content-Disposition"].endswith(".xlsx\""))
        from openpyxl import load_workbook
        workbook = load_workbook(BytesIO(xlsx.content), read_only=True)
        sheet = workbook["Reporte SST"]
        self.assertEqual(sheet["A2"].value, "Usuario")
        self.assertEqual(sheet["B2"].value, f"{self.sst.full_name} ({self.sst.username})")
        self.assertEqual(sheet["A4"].value, "Cantidad de registros")
        self.assertEqual(sheet["B4"].value, 1)
        self.assertEqual(sheet["A7"].value, "news")
        self.assertEqual(pdf.status_code, status.HTTP_200_OK)
        self.assertEqual(pdf["Content-Type"], "application/pdf")
        self.assertTrue(pdf.content.startswith(b"%PDF"))
        invalid_format = self.client.get("/api/suite/sst/reports/export/?formato=csv")
        self.assertEqual(invalid_format.status_code, status.HTTP_400_BAD_REQUEST)
