from datetime import date

from rest_framework import status
from rest_framework.test import APITestCase

from accounts.models import User
from catalog.models import Equipment, EquipmentType
from operational_reports.models import News
from .models import Maintenance, MaintenanceActivity, MaintenanceAssignment, MaintenanceMaterial, MaintenanceStatusHistory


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
