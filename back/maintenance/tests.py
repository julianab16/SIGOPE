import csv
import json
from datetime import date
from io import StringIO

import tempfile

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings
from rest_framework import status
from rest_framework.test import APITestCase

from accounts.models import User
from catalog.models import Equipment, EquipmentType
from operational_reports.models import News
from .models import Maintenance, MaintenanceActivity, MaintenanceAssignment, MaintenanceMaterial, MaintenanceStatusHistory


@override_settings(SUPABASE_STORAGE_ENABLED=False)
class MaintenanceWorkflowTests(APITestCase):
    def setUp(self):
        self.user = User.objects.create_user(
            username="workshop-admin", password="Password-12345", document="99990001",
            full_name="Workshop Admin", role=User.Role.ADMINISTRADOR,
        )
        self.client.force_authenticate(self.user)
        kind = EquipmentType.objects.create(name="Camioneta")
        self.equipment = Equipment.objects.create(
            identifier="CAM-HU20", equipment_type=kind, model="Modelo", status=Equipment.Status.USABLE,
        )
        self.maintenance = Maintenance.objects.create(
            equipment=self.equipment, maintenance_type=Maintenance.MaintenanceType.PREVENTIVE,
            scheduled_date=date(2026, 11, 30), priority=Maintenance.Priority.HIGH, created_by=self.user,
        )

    def test_start_requires_responsible_and_records_history_and_equipment_state(self):
        url = f"/api/maintenance/{self.maintenance.pk}/status/"
        denied = self.client.post(url, {"status": Maintenance.Status.IN_PROGRESS}, format="json")
        self.assertEqual(denied.status_code, status.HTTP_400_BAD_REQUEST)
        MaintenanceAssignment.objects.create(maintenance=self.maintenance, user=self.user, assigned_by=self.user)
        started = self.client.post(url, {"status": Maintenance.Status.IN_PROGRESS}, format="json")
        self.assertEqual(started.status_code, status.HTTP_200_OK)
        self.equipment.refresh_from_db()
        self.assertEqual(self.equipment.status, Equipment.Status.MAINTENANCE)
        history = MaintenanceStatusHistory.objects.get(maintenance=self.maintenance)
        self.assertEqual(history.changed_by, self.user)

    def test_generic_update_cannot_set_status_and_cancellation_requires_reason(self):
        direct = self.client.patch(
            f"/api/maintenance/{self.maintenance.pk}/", {"status": Maintenance.Status.FINISHED}, format="json"
        )
        cancel = self.client.post(
            f"/api/maintenance/{self.maintenance.pk}/status/", {"status": Maintenance.Status.CANCELLED}, format="json"
        )
        self.assertEqual(direct.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(cancel.status_code, status.HTTP_400_BAD_REQUEST)

    def test_activities_materials_and_finish_close_related_records(self):
        MaintenanceAssignment.objects.create(maintenance=self.maintenance, user=self.user, assigned_by=self.user)
        self.client.post(
            f"/api/maintenance/{self.maintenance.pk}/status/",
            {"status": Maintenance.Status.IN_PROGRESS}, format="json",
        )
        activity = self.client.post(
            "/api/maintenance/activities/",
            {"maintenance": self.maintenance.pk, "description": "Cambio de filtro", "performed_on": "2026-11-26"},
            format="json",
        )
        material = self.client.post(
            "/api/maintenance/materials/",
            {"maintenance": self.maintenance.pk, "description": "Filtro", "quantity": "1"}, format="json",
        )
        self.assertEqual(activity.status_code, status.HTTP_201_CREATED)
        self.assertEqual(material.status_code, status.HTTP_201_CREATED)
        finish = self.client.post(f"/api/maintenance/{self.maintenance.pk}/finish/", {"final_observations": "Operativo"}, format="json")
        self.assertEqual(finish.status_code, status.HTTP_200_OK)
        self.maintenance.refresh_from_db()
        self.assertEqual(self.maintenance.status, Maintenance.Status.FINISHED)
        self.assertIsNotNone(self.maintenance.finished_at)
        denied = self.client.patch(f"/api/maintenance/activities/{activity.data['id']}/", {"description": "Editado"}, format="json")
        self.assertEqual(denied.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertTrue(MaintenanceMaterial.objects.filter(maintenance=self.maintenance).exists())

    def test_finish_requires_activity_and_updates_equipment_and_news(self):
        MaintenanceAssignment.objects.create(maintenance=self.maintenance, user=self.user, assigned_by=self.user)
        self.client.post(f"/api/maintenance/{self.maintenance.pk}/status/", {"status": Maintenance.Status.IN_PROGRESS}, format="json")
        rejected = self.client.post(f"/api/maintenance/{self.maintenance.pk}/finish/", {}, format="json")
        self.assertEqual(rejected.status_code, status.HTTP_400_BAD_REQUEST)
        MaintenanceActivity.objects.create(maintenance=self.maintenance, description="Reparación", performed_on=date.today())
        news = News.objects.create(equipment=self.equipment, reported_by=self.user, description="Falla")
        self.maintenance.novedad = news
        self.maintenance.save(update_fields=("novedad",))
        response = self.client.post(f"/api/maintenance/{self.maintenance.pk}/finish/", {"out_of_service": True}, format="json")
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.equipment.refresh_from_db()
        news.refresh_from_db()
        self.assertEqual(self.equipment.status, Equipment.Status.NOT_USABLE)
        self.assertEqual(news.status, News.Status.RESOLVED)

    def test_equipment_history_filters_and_orders_newest_first(self):
        later = Maintenance.objects.create(
            equipment=self.equipment, maintenance_type=Maintenance.MaintenanceType.CORRECTIVE,
            scheduled_date=date(2026, 12, 1), priority=Maintenance.Priority.LOW, created_by=self.user,
        )
        response = self.client.get(f"/api/maintenance/equipment/{self.equipment.pk}/history/?maintenance_type=correctivo")
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual([row["id"] for row in response.data], [later.pk])
        invalid_date = self.client.get(
            f"/api/maintenance/equipment/{self.equipment.pk}/history/?date_from=no-es-fecha"
        )
        self.assertEqual(invalid_date.status_code, status.HTTP_400_BAD_REQUEST)

    def test_maintenance_report_filters_real_records_and_exports_csv_and_json(self):
        MaintenanceAssignment.objects.create(
            maintenance=self.maintenance,
            user=self.user,
            assigned_by=self.user,
        )
        MaintenanceActivity.objects.create(
            maintenance=self.maintenance,
            description="Cambio de filtro y revisión",
            performed_on=date(2026, 11, 30),
        )
        MaintenanceMaterial.objects.create(
            maintenance=self.maintenance,
            description="Filtro de aceite",
            quantity="1.000",
        )
        self.maintenance.description = "=HYPERLINK(\"https://example.invalid\")"
        self.maintenance.details = "Trabajo preventivo completado"
        self.maintenance.save(update_fields=("description", "details"))

        filters = (
            "equipment=CAM-HU20&maintenance_type=preventivo&status=programado"
            "&date_from=2026-11-30&date_to=2026-11-30&responsible={}".format(self.user.pk)
        )
        report = self.client.get(f"/api/maintenance/reports/?{filters}")
        self.assertEqual(report.status_code, status.HTTP_200_OK)
        self.assertEqual(report.data["count"], 1)
        self.assertEqual(report.data["results"][0]["equipment_code"], "CAM-HU20")
        self.assertEqual(report.data["results"][0]["equipment_status"], Equipment.Status.USABLE)
        self.assertEqual(
            report.data["results"][0]["activities"][0]["description"],
            "Cambio de filtro y revisión",
        )
        self.assertEqual(
            report.data["results"][0]["materials"][0]["description"],
            "Filtro de aceite",
        )

        empty = self.client.get(
            "/api/maintenance/reports/?date_from=2026-12-01&date_to=2026-12-31"
        )
        self.assertEqual(empty.status_code, status.HTTP_200_OK)
        self.assertEqual(empty.data["count"], 0)
        self.assertEqual(empty.data["results"], [])

        json_export = self.client.get(
            f"/api/maintenance/reports/export/?{filters}&formato=json"
        )
        self.assertEqual(json_export.status_code, status.HTTP_200_OK)
        self.assertTrue(json_export["Content-Disposition"].endswith(".json\""))
        self.assertEqual(json.loads(json_export.content)["results"], report.data["results"])

        csv_export = self.client.get(f"/api/maintenance/reports/export/?{filters}&formato=csv")
        self.assertEqual(csv_export.status_code, status.HTTP_200_OK)
        self.assertTrue(csv_export["Content-Disposition"].endswith(".csv\""))
        csv_rows = list(csv.reader(StringIO(csv_export.content.decode("utf-8-sig"))))
        self.assertEqual(len(csv_rows), 2)
        self.assertIn("equipment_code", csv_rows[0])
        description_index = csv_rows[0].index("description")
        self.assertTrue(csv_rows[1][description_index].startswith("'=HYPERLINK"))

    def test_maintenance_report_validates_filters_and_uses_existing_permissions(self):
        invalid_date = self.client.get("/api/maintenance/reports/?date_from=ayer")
        self.assertEqual(invalid_date.status_code, status.HTTP_400_BAD_REQUEST)
        reversed_range = self.client.get(
            "/api/maintenance/reports/?date_from=2026-12-10&date_to=2026-12-01"
        )
        self.assertEqual(reversed_range.status_code, status.HTTP_400_BAD_REQUEST)
        missing_equipment = self.client.get("/api/maintenance/reports/?equipment=NO-EXISTE")
        self.assertEqual(missing_equipment.status_code, status.HTTP_404_NOT_FOUND)
        unsupported_format = self.client.get("/api/maintenance/reports/export/?formato=xlsx")
        self.assertEqual(unsupported_format.status_code, status.HTTP_400_BAD_REQUEST)

        workshop_user = User.objects.create_user(
            username="jefe-taller", password="Password-12345", document="99990002",
            full_name="Jefe Taller", role=User.Role.JEFE_TALLER,
        )
        self.client.force_authenticate(workshop_user)
        self.assertEqual(
            self.client.get("/api/maintenance/reports/").status_code,
            status.HTTP_200_OK,
        )
        operator = User.objects.create_user(
            username="operator", password="Password-12345", document="99990003",
            full_name="Operario", role=User.Role.OPERARIO,
        )
        self.client.force_authenticate(operator)
        self.assertEqual(
            self.client.get("/api/maintenance/reports/").status_code,
            status.HTTP_403_FORBIDDEN,
        )
        self.client.force_authenticate(None)
        self.assertEqual(
            self.client.get("/api/maintenance/reports/export/").status_code,
            status.HTTP_401_UNAUTHORIZED,
        )

    def test_reschedule_updates_date_and_keeps_audit_record(self):
        response = self.client.post(
            f"/api/maintenance/{self.maintenance.pk}/reschedule/",
            {"scheduled_date": "2026-12-10", "reason": "Disponibilidad de repuestos"},
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.maintenance.refresh_from_db()
        self.assertEqual(self.maintenance.scheduled_date, date(2026, 12, 10))
        history = self.maintenance.reschedules.get()
        self.assertEqual(history.previous_date, date(2026, 11, 30))
        self.assertEqual(history.new_date, date(2026, 12, 10))
        self.assertEqual(history.reason, "Disponibilidad de repuestos")
        self.assertEqual(history.changed_by, self.user)

    def test_reschedule_rejects_same_date_and_blank_reason(self):
        same_date = self.client.post(
            f"/api/maintenance/{self.maintenance.pk}/reschedule/",
            {"scheduled_date": "2026-11-30", "reason": "Cambio"},
            format="json",
        )
        blank_reason = self.client.post(
            f"/api/maintenance/{self.maintenance.pk}/reschedule/",
            {"scheduled_date": "2026-12-10", "reason": "   "},
            format="json",
        )
        self.assertEqual(same_date.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(blank_reason.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertFalse(self.maintenance.reschedules.exists())

    def test_ui_contract_exposes_details_active_responsibles_and_history(self):
        second_user = User.objects.create_user(
            username="second-tech", password="Password-12345", document="99990002",
            full_name="Second Technician", role=User.Role.OPERARIO,
        )
        self.maintenance.description = "Revisión general"
        self.maintenance.details = "Cambiar filtros"
        self.maintenance.save()
        old_assignment = MaintenanceAssignment.objects.create(
            maintenance=self.maintenance, user=self.user, assigned_by=self.user, active=False,
        )
        current_assignment = MaintenanceAssignment.objects.create(
            maintenance=self.maintenance, user=second_user, assigned_by=self.user,
        )

        response = self.client.get(f"/api/maintenance/{self.maintenance.pk}/")

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data["description"], "Revisión general")
        self.assertEqual(response.data["details"], "Cambiar filtros")
        self.assertEqual(response.data["responsible_users"], [second_user.pk])
        self.assertEqual(response.data["responsible_users_detail"][0]["name"], "Second Technician")
        self.assertEqual({row["user"] for row in response.data["assignments"]}, {self.user.pk, second_user.pk})
        self.assertNotEqual(old_assignment.pk, current_assignment.pk)

        updated = self.client.patch(
            f"/api/maintenance/{self.maintenance.pk}/",
            {"details": "Reemplazo de filtros"},
            format="json",
        )
        self.assertEqual(updated.status_code, status.HTTP_200_OK)
        self.assertEqual(updated.data["details"], "Reemplazo de filtros")

    def test_responsibles_endpoint_returns_active_users(self):
        inactive = User.objects.create_user(
            username="inactive-tech", password="Password-12345", document="99990003",
            full_name="Inactive Technician", role=User.Role.OPERARIO, is_active=False,
        )

        response = self.client.get("/api/maintenance/responsibles/")

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertIn({"id": self.user.pk, "name": self.user.full_name, "role": self.user.role_name}, response.data)
        self.assertNotIn(inactive.pk, [row["id"] for row in response.data])

    def test_responsibles_endpoint_filters_by_role_when_requested(self):
        manager = User.objects.create_user(
            username="workshop-manager", password="Password-12345", document="99990004",
            full_name="Workshop Manager", role=User.Role.JEFE_TALLER,
        )

        response = self.client.get("/api/maintenance/responsibles/?role=jefe_taller")

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual([row["id"] for row in response.data], [manager.pk])

    def test_assign_replaces_previous_responsibles_and_rejects_invalid_users(self):
        second_user = User.objects.create_user(
            username="second-tech", password="Password-12345", document="99990002",
            full_name="Second Technician", role=User.Role.OPERARIO,
        )
        MaintenanceAssignment.objects.create(
            maintenance=self.maintenance, user=self.user, assigned_by=self.user,
        )
        response = self.client.put(
            f"/api/maintenance/{self.maintenance.pk}/assign/",
            {"responsible_ids": [second_user.pk]}, format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        active_responsibles = MaintenanceAssignment.objects.filter(
            maintenance=self.maintenance,
            active=True
        ).values_list("user_id", flat=True)

        self.assertEqual(list(active_responsibles), [second_user.pk])
        old_assignment = MaintenanceAssignment.objects.get(maintenance=self.maintenance, user=self.user)
        self.assertFalse(old_assignment.active)
        self.assertTrue(MaintenanceAssignment.objects.get(maintenance=self.maintenance, user=second_user).active)

        duplicate_ids = self.client.put(
            f"/api/maintenance/{self.maintenance.pk}/assign/",
            {"responsible_ids": [second_user.pk, second_user.pk]}, format="json",
        )
        inactive = User.objects.create_user(
            username="inactive-tech", password="Password-12345", document="99990003",
            full_name="Inactive Technician", role=User.Role.OPERARIO, is_active=False,
        )
        inactive_user = self.client.put(
            f"/api/maintenance/{self.maintenance.pk}/assign/",
            {"responsible_ids": [inactive.pk]}, format="json",
        )
        self.assertEqual(duplicate_ids.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(inactive_user.status_code, status.HTTP_400_BAD_REQUEST)

    def test_uploaded_evidence_can_be_opened_from_its_url(self):
        with tempfile.TemporaryDirectory() as media_root, override_settings(MEDIA_ROOT=media_root):
            uploaded = self.client.post(
                "/api/evidence/",
                {
                    "record_type": "maintenance",
                    "record_id": self.maintenance.pk,
                    "file": SimpleUploadedFile("foto.png", b"\x89PNG\r\n\x1a\n", content_type="image/png"),
                },
                format="multipart",
            )
            self.assertEqual(uploaded.status_code, status.HTTP_201_CREATED)
            detail = self.client.get(f"/api/maintenance/{self.maintenance.pk}/")
            url = detail.data["evidences"][0]["url"]
            self.assertIn("/media/evidence/maintenance/", url)
            opened = self.client.get(url.split("testserver", 1)[-1])
            self.assertEqual(opened.status_code, status.HTTP_200_OK)
            self.assertEqual(b"".join(opened.streaming_content), b"\x89PNG\r\n\x1a\n")
            # Fuera de evidence/ no se publica nada (los documentos van por su endpoint protegido)
            self.assertEqual(self.client.get("/media/documents/x.pdf").status_code, status.HTTP_404_NOT_FOUND)

    def test_cancelling_in_progress_maintenance_releases_equipment(self):
        MaintenanceAssignment.objects.create(maintenance=self.maintenance, user=self.user, assigned_by=self.user)
        url = f"/api/maintenance/{self.maintenance.pk}/status/"
        self.client.post(url, {"status": Maintenance.Status.IN_PROGRESS}, format="json")
        self.equipment.refresh_from_db()
        self.assertEqual(self.equipment.status, Equipment.Status.MAINTENANCE)

        cancelled = self.client.post(url, {"status": Maintenance.Status.CANCELLED, "reason": "Se envía a garantía"}, format="json")
        self.assertEqual(cancelled.status_code, status.HTTP_200_OK)
        self.equipment.refresh_from_db()
        self.assertEqual(self.equipment.status, Equipment.Status.USABLE)

    def test_cancelling_keeps_equipment_in_maintenance_if_another_is_in_progress(self):
        other = Maintenance.objects.create(
            equipment=self.equipment, maintenance_type=Maintenance.MaintenanceType.CORRECTIVE,
            scheduled_date=date(2026, 12, 1), priority=Maintenance.Priority.HIGH, created_by=self.user,
        )
        for item in (self.maintenance, other):
            MaintenanceAssignment.objects.create(maintenance=item, user=self.user, assigned_by=self.user)
            self.client.post(f"/api/maintenance/{item.pk}/status/", {"status": Maintenance.Status.IN_PROGRESS}, format="json")

        self.client.post(
            f"/api/maintenance/{self.maintenance.pk}/status/",
            {"status": Maintenance.Status.CANCELLED, "reason": "Duplicado"},
            format="json",
        )
        self.equipment.refresh_from_db()
        self.assertEqual(self.equipment.status, Equipment.Status.MAINTENANCE)

    def test_action_responses_include_the_change_just_made(self):
        other = User.objects.create_user(
            username="mechanic", password="Password-12345", document="99990002",
            full_name="Mecanico Uno", role=User.Role.OPERARIO,
        )
        base = f"/api/maintenance/{self.maintenance.pk}"
        assigned = self.client.put(f"{base}/assign/", {"responsible_ids": [other.pk]}, format="json")
        self.assertEqual(assigned.data["responsible_users"], [other.pk])
        self.assertEqual(len(assigned.data["assignments"]), 1)

        rescheduled = self.client.post(f"{base}/reschedule/", {"scheduled_date": "2026-12-20", "reason": "Repuesto"}, format="json")
        self.assertEqual(rescheduled.data["scheduled_date"], "2026-12-20")
        self.assertEqual(len(rescheduled.data["reschedules"]), 1)

        started = self.client.post(f"{base}/status/", {"status": Maintenance.Status.IN_PROGRESS}, format="json")
        self.assertEqual(started.data["status"], Maintenance.Status.IN_PROGRESS)
        self.assertEqual(started.data["status_history"][-1]["new_status"], Maintenance.Status.IN_PROGRESS)
        self.assertEqual(started.data["equipment_status"], Equipment.Status.MAINTENANCE)

        MaintenanceActivity.objects.create(maintenance=self.maintenance, description="Cambio de filtro", performed_on=date(2026, 12, 20))
        finished = self.client.post(f"{base}/finish/", {"final_observations": "OK"}, format="json")
        self.assertEqual(finished.data["status"], Maintenance.Status.FINISHED)
        self.assertEqual(finished.data["status_history"][-1]["new_status"], Maintenance.Status.FINISHED)
        self.assertEqual(finished.data["equipment_status"], Equipment.Status.USABLE)
