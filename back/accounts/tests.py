from datetime import timedelta
from types import SimpleNamespace

from django.test import SimpleTestCase
from django.utils import timezone
from rest_framework import status
from rest_framework.test import APITestCase
from rest_framework_simplejwt.tokens import AccessToken

from operations_suite.models import SystemParameter

from .models import AccessLevel, AuthSession, Module, Role, User, permissions_with
from .permissions import (
    HasAnyReadModulePermission,
    HasModulePermission,
    HasRolePermission,
    HasSSTPermission,
    IsAdministrator,
)
from .serializers import RolePermissionsSerializer, UserSerializer


class PermissionUnitTests(SimpleTestCase):
    @staticmethod
    def make_request(user, method="GET"):
        return SimpleNamespace(user=user, method=method)

    @staticmethod
    def make_user(
        *,
        authenticated=True,
        superuser=False,
        admin=False,
        role="operario",
        levels=None,
    ):
        levels = levels or {}
        return SimpleNamespace(
            is_authenticated=authenticated,
            is_superuser=superuser,
            is_admin=admin,
            role=role,
            access_level=lambda module: levels.get(module, AccessLevel.NONE),
        )

    def test_role_permission_requires_an_allowed_role_or_superuser(self):
        permission = HasRolePermission()
        view = SimpleNamespace(allowed_roles=(User.Role.OPERARIO,))

        self.assertTrue(
            permission.has_permission(
                SimpleNamespace(user=self.make_user(), method="GET"), view
            )
        )
        self.assertFalse(
            permission.has_permission(
                SimpleNamespace(user=self.make_user(role=User.Role.SST), method="GET"),
                view,
            )
        )
        self.assertTrue(
            permission.has_permission(
                SimpleNamespace(user=self.make_user(superuser=True), method="GET"),
                view,
            )
        )
        self.assertFalse(
            permission.has_permission(
                self.make_request(self.make_user(authenticated=False)), view
            )
        )

    def test_module_permissions_distinguish_reads_from_writes(self):
        view = SimpleNamespace(module=Module.CATALOGS)
        permission = HasModulePermission()
        reader = self.make_user(levels={Module.CATALOGS: AccessLevel.VIEW})

        self.assertTrue(
            permission.has_permission(SimpleNamespace(user=reader, method="GET"), view)
        )
        self.assertFalse(
            permission.has_permission(SimpleNamespace(user=reader, method="POST"), view)
        )

        manager = self.make_user(levels={Module.CATALOGS: AccessLevel.MANAGE})
        self.assertTrue(
            permission.has_permission(
                SimpleNamespace(user=manager, method="POST"), view
            )
        )
        self.assertFalse(
            permission.has_permission(
                self.make_request(self.make_user(authenticated=False)), view
            )
        )

    def test_any_read_permission_uses_read_modules_but_writes_require_primary_module(self):
        permission = HasAnyReadModulePermission()
        view = SimpleNamespace(
            module=Module.CATALOGS,
            read_modules=(Module.INSPECTIONS, Module.INCIDENTS),
        )
        user = self.make_user(levels={Module.INSPECTIONS: AccessLevel.VIEW})

        self.assertTrue(
            permission.has_permission(SimpleNamespace(user=user, method="GET"), view)
        )
        self.assertFalse(
            permission.has_permission(SimpleNamespace(user=user, method="POST"), view)
        )

        manager = self.make_user(
            levels={
                Module.INSPECTIONS: AccessLevel.VIEW,
                Module.CATALOGS: AccessLevel.MANAGE,
            }
        )
        self.assertTrue(
            permission.has_permission(
                SimpleNamespace(user=manager, method="POST"), view
            )
        )
        self.assertFalse(
            permission.has_permission(
                self.make_request(self.make_user(authenticated=False)), view
            )
        )

    def test_admin_and_sst_permissions(self):
        view = SimpleNamespace()

        self.assertTrue(
            IsAdministrator().has_permission(
                self.make_request(self.make_user(admin=True)), view
            )
        )
        self.assertFalse(
            IsAdministrator().has_permission(self.make_request(self.make_user()), view)
        )
        self.assertTrue(
            HasSSTPermission().has_permission(
                self.make_request(
                    self.make_user(levels={Module.SST: AccessLevel.VIEW})
                ),
                view,
            )
        )
        self.assertFalse(
            HasSSTPermission().has_permission(self.make_request(self.make_user()), view)
        )
        self.assertFalse(
            HasSSTPermission().has_permission(
                self.make_request(self.make_user(authenticated=False)), view
            )
        )


class AccountApiTests(APITestCase):
    def setUp(self):
        self.admin = User.objects.create_user(
            username="admin",
            password="Admin-password-123",
            document="10000001",
            full_name="Admin User",
            role=User.Role.ADMINISTRADOR,
        )
        self.client.force_authenticate(self.admin)

    def test_cors_preflight_allows_local_vite_port_5174(self):
        response = self.client.options(
            "/api/auth/login/",
            HTTP_ORIGIN="http://localhost:5174",
            HTTP_ACCESS_CONTROL_REQUEST_METHOD="POST",
            HTTP_ACCESS_CONTROL_REQUEST_HEADERS="content-type",
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response["Access-Control-Allow-Origin"], "http://localhost:5174")

    def test_login_accepts_username_and_returns_permissions(self):
        self.client.force_authenticate(user=None)

        response = self.client.post(
            "/api/auth/login/",
            {"username": f" {self.admin.username.upper()} ", "password": "Admin-password-123"},
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data["user"]["role"], User.Role.ADMINISTRADOR)
        self.assertEqual(
            response.data["user"]["permissions"][Module.USERS], AccessLevel.MANAGE
        )

    def test_login_rejects_invalid_password(self):
        self.client.force_authenticate(user=None)

        response = self.client.post(
            "/api/auth/login/", {"username": "admin", "password": "wrong"}
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)

    def test_login_accepts_document_and_rejects_inactive_user(self):
        self.client.force_authenticate(user=None)
        response = self.client.post(
            "/api/auth/login/",
            {"username": self.admin.document, "password": "Admin-password-123"},
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK)

        self.admin.is_active = False
        self.admin.save(update_fields=["is_active"])
        response = self.client.post(
            "/api/auth/login/",
            {"username": self.admin.document, "password": "Admin-password-123"},
        )
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)

    def test_jwt_session_expires_after_configured_inactivity(self):
        params = SystemParameter.get_solo()
        params.session_inactivity_minutes = 5
        params.save(update_fields=["session_inactivity_minutes"])
        self.client.force_authenticate(user=None)
        login = self.client.post(
            "/api/auth/login/",
            {"username": self.admin.username, "password": "Admin-password-123"},
        )
        token = AccessToken(login.data["access"])
        session = AuthSession.objects.get(pk=token["sid"])
        self.assertEqual(token["exp"] - token["iat"], 5 * 60)

        session.last_activity = timezone.now() - timedelta(minutes=6)
        session.save(update_fields=["last_activity"])
        response = self.client.get(
            "/api/accounts/me/",
            HTTP_AUTHORIZATION=f"Bearer {login.data['access']}",
        )
        session.refresh_from_db()
        self.assertEqual(response.status_code, status.HTTP_401_UNAUTHORIZED)
        self.assertIsNotNone(session.revoked_at)

        refresh = self.client.post(
            "/api/auth/refresh/", {"refresh": login.data["refresh"]}, format="json"
        )
        self.assertEqual(refresh.status_code, status.HTTP_401_UNAUTHORIZED)

    def test_refresh_updates_session_activity_and_access_token_lifetime(self):
        params = SystemParameter.get_solo()
        params.session_inactivity_minutes = 5
        params.save(update_fields=["session_inactivity_minutes"])
        self.client.force_authenticate(user=None)
        login = self.client.post(
            "/api/auth/login/",
            {"username": self.admin.username, "password": "Admin-password-123"},
        )
        access = AccessToken(login.data["access"])
        session = AuthSession.objects.get(pk=access["sid"])
        previous_activity = timezone.now() - timedelta(minutes=1)
        session.last_activity = previous_activity
        session.save(update_fields=["last_activity"])

        response = self.client.post(
            "/api/auth/refresh/", {"refresh": login.data["refresh"]}, format="json"
        )

        session.refresh_from_db()
        refreshed_access = AccessToken(response.data["access"])
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertGreater(session.last_activity, previous_activity)
        self.assertEqual(refreshed_access["exp"] - refreshed_access["iat"], 5 * 60)

    def test_refresh_revokes_session_that_exceeded_inactivity_limit(self):
        params = SystemParameter.get_solo()
        params.session_inactivity_minutes = 5
        params.save(update_fields=["session_inactivity_minutes"])
        self.client.force_authenticate(user=None)
        login = self.client.post(
            "/api/auth/login/",
            {"username": self.admin.username, "password": "Admin-password-123"},
        )
        access = AccessToken(login.data["access"])
        session = AuthSession.objects.get(pk=access["sid"])
        session.last_activity = timezone.now() - timedelta(minutes=6)
        session.save(update_fields=["last_activity"])

        response = self.client.post(
            "/api/auth/refresh/", {"refresh": login.data["refresh"]}, format="json"
        )

        session.refresh_from_db()
        self.assertEqual(response.status_code, status.HTTP_401_UNAUTHORIZED)
        self.assertIsNotNone(session.revoked_at)

    def test_creating_user_generates_temporary_password(self):
        response = self.client.post(
            "/api/accounts/users/",
            {
                "username": "ignored.username",
                "full_name": " New User ",
                "document": " 10000002 ",
                "role": User.Role.OPERARIO,
            },
        )

        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        user = User.objects.get(document="10000002")
        self.assertEqual(user.username, "n10000002u")
        self.assertEqual(response.data["username"], "n10000002u")
        self.assertEqual(user.full_name, "New User")
        self.assertTrue(user.must_change_password)
        self.assertTrue(user.check_password(response.data["temporary_password"]))
        self.assertNotIn("password", response.data)
    def test_cannot_create_user_with_duplicate_document(self):
        response = self.client.post(
            "/api/accounts/users/",
            {
                "username": "another",
                "full_name": "Another User",
                "document": self.admin.document,
                "role": User.Role.OPERARIO,
                "password": "Another-password-123",
            },
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)

    def test_user_can_be_created_with_explicit_password(self):
        response = self.client.post(
            "/api/accounts/users/",
            {
                "username": "operator",
                "full_name": "Operator User",
                "document": "10000006",
                "role": User.Role.OPERARIO,
                "password": "Operator-password-123",
            },
        )

        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        user = User.objects.get(document="10000006")
        self.assertTrue(user.check_password("Operator-password-123"))
        self.assertNotIn("temporary_password", response.data)
        self.assertTrue(user.must_change_password)

    def test_user_creation_rejects_unknown_role_and_short_password(self):
        payload = {
            "username": "operator",
            "full_name": "Operator User",
            "document": "10000007",
            "role": "unknown",
            "password": "short",
        }

        response = self.client.post("/api/accounts/users/", payload)

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertFalse(User.objects.filter(document="10000007").exists())

    def test_user_can_change_password_and_clear_temporary_password_flag(self):
        user = User.objects.create_user(
            username="operator",
            password="Temporary-password-123",
            document="10000003",
            full_name="Operator User",
            role=User.Role.OPERARIO,
            must_change_password=True,
        )
        self.client.force_authenticate(user)

        response = self.client.post(
            "/api/accounts/me/change-password/",
            {
                "current_password": "Temporary-password-123",
                "new_password": "New-secure-password-456",
            },
        )

        user.refresh_from_db()
        self.assertEqual(response.status_code, status.HTTP_204_NO_CONTENT)
        self.assertTrue(user.check_password("New-secure-password-456"))
        self.assertFalse(user.must_change_password)

    def test_user_cannot_deactivate_self(self):
        response = self.client.delete(f"/api/accounts/users/{self.admin.pk}/")

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.admin.refresh_from_db()
        self.assertTrue(self.admin.is_active)

    def test_user_cannot_deactivate_self_with_partial_update(self):
        response = self.client.patch(
            f"/api/accounts/users/{self.admin.pk}/",
            {"is_active": False},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("is_active", response.data["error"])

    def test_updating_user_password_requires_a_change_on_next_login(self):
        user = User.objects.create_user(
            username="operator",
            password="Operator-password-123",
            document="10000013",
            full_name="Operator User",
            role=User.Role.OPERARIO,
        )

        response = self.client.patch(
            f"/api/accounts/users/{user.pk}/",
            {"password": "Updated-password-456"},
            format="json",
        )

        user.refresh_from_db()
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertTrue(user.check_password("Updated-password-456"))
        self.assertTrue(user.must_change_password)

    def test_user_can_view_session_and_reset_another_users_password(self):
        user = User.objects.create_user(
            username="operator",
            password="Operator-password-123",
            document="10000008",
            full_name="Operator User",
            role=User.Role.OPERARIO,
        )

        me_response = self.client.get("/api/accounts/me/")
        reset_response = self.client.post(
            f"/api/accounts/users/{user.pk}/reset-password/"
        )

        user.refresh_from_db()
        self.assertEqual(me_response.status_code, status.HTTP_200_OK)
        self.assertEqual(me_response.data["id"], self.admin.pk)
        self.assertEqual(reset_response.status_code, status.HTTP_200_OK)
        self.assertTrue(user.must_change_password)
        self.assertTrue(user.check_password(reset_response.data["temporary_password"]))

    def test_logout_without_refresh_succeeds(self):
        response = self.client.post("/api/accounts/logout/", {}, format="json")

        self.assertEqual(response.status_code, status.HTTP_204_NO_CONTENT)

    def test_logout_blacklists_provided_refresh_token(self):
        self.client.force_authenticate(user=None)
        login = self.client.post(
            "/api/auth/login/",
            {"username": self.admin.username, "password": "Admin-password-123"},
        )

        logout = self.client.post(
            "/api/accounts/logout/",
            {"refresh": login.data["refresh"]},
            format="json",
            HTTP_AUTHORIZATION=f"Bearer {login.data['access']}",
        )
        refresh = self.client.post(
            "/api/auth/refresh/", {"refresh": login.data["refresh"]}, format="json"
        )

        self.assertEqual(logout.status_code, status.HTTP_204_NO_CONTENT)
        self.assertEqual(refresh.status_code, status.HTTP_401_UNAUTHORIZED)

    def test_password_change_rejects_wrong_current_and_weak_new_passwords(self):
        wrong_current = self.client.post(
            "/api/accounts/me/change-password/",
            {
                "current_password": "not-the-password",
                "new_password": "New-secure-password-456",
            },
        )
        weak_password = self.client.post(
            "/api/accounts/me/change-password/",
            {
                "current_password": "Admin-password-123",
                "new_password": "admin",
            },
        )

        self.assertEqual(wrong_current.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(weak_password.status_code, status.HTTP_400_BAD_REQUEST)

    def test_password_change_rejects_reusing_current_password(self):
        response = self.client.post(
            "/api/accounts/me/change-password/",
            {
                "current_password": "Admin-password-123",
                "new_password": "Admin-password-123",
            },
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("new_password", response.data["error"])

    def test_deleting_another_user_deactivates_instead_of_removing(self):
        user = User.objects.create_user(
            username="operator",
            password="Operator-password-123",
            document="10000004",
            full_name="Operator User",
            role=User.Role.OPERARIO,
        )

        response = self.client.delete(f"/api/accounts/users/{user.pk}/")

        self.assertEqual(response.status_code, status.HTTP_204_NO_CONTENT)
        user.refresh_from_db()
        self.assertFalse(user.is_active)

    def test_read_only_role_gets_view_access_to_every_module(self):
        response = self.client.post(
            "/api/accounts/roles/", {"name": "Auditor", "read_only": True}
        )

        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        role = Role.objects.get(code="auditor")
        self.assertTrue(all(level == AccessLevel.VIEW for level in role.permissions.values()))

    def test_role_permissions_reject_unknown_modules(self):
        role = Role.objects.create(
            code="custom", name="Custom", permissions={Module.USERS: AccessLevel.VIEW}
        )

        response = self.client.put(
            f"/api/accounts/roles/{role.pk}/permissions/",
            {"unknown": AccessLevel.MANAGE},
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)

    def test_role_permissions_reject_non_objects_and_invalid_levels(self):
        non_object = RolePermissionsSerializer(data=["not", "an", "object"])
        invalid_level = RolePermissionsSerializer(data={Module.SST: "invalid"})

        self.assertFalse(non_object.is_valid())
        self.assertFalse(invalid_level.is_valid())
        self.assertIn(Module.SST, invalid_level.errors)

    def test_role_permissions_can_be_updated_and_base_role_cannot_be_deleted(self):
        role = Role.objects.create(
            code="custom", name="Custom", permissions={}
        )
        update = self.client.put(
            f"/api/accounts/roles/{role.pk}/permissions/",
            {Module.INSPECTIONS: AccessLevel.VIEW},
            format="json",
        )
        base_role = Role.objects.get(code=User.Role.ADMINISTRADOR)
        delete = self.client.delete(f"/api/accounts/roles/{base_role.pk}/")

        self.assertEqual(update.status_code, status.HTTP_200_OK)
        role.refresh_from_db()
        self.assertEqual(role.permissions[Module.INSPECTIONS], AccessLevel.VIEW)
        self.assertEqual(delete.status_code, status.HTTP_400_BAD_REQUEST)

    def test_roles_with_assigned_users_cannot_be_deleted(self):
        role = Role.objects.create(code="custom", name="Custom", permissions={})
        User.objects.create_user(
            username="custom-user",
            password="Custom-password-123",
            document="10000009",
            full_name="Custom User",
            role=role.code,
        )

        response = self.client.delete(f"/api/accounts/roles/{role.pk}/")

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)

    def test_role_code_is_made_unique_when_names_slugify_to_same_value(self):
        Role.objects.create(code="field_team", name="Existing Team", permissions={})

        response = self.client.post(
            "/api/accounts/roles/", {"name": "Field Team"}
        )

        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        self.assertEqual(response.data["code"], "field_team_2")

    def test_base_role_cannot_be_renamed(self):
        base_role = Role.objects.get(code=User.Role.ADMINISTRADOR)

        response = self.client.patch(
            f"/api/accounts/roles/{base_role.pk}/",
            {"name": "Renamed administrator"},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("name", response.data["error"])
        base_role.refresh_from_db()
        self.assertEqual(base_role.name, "Administrador")

    def test_role_names_are_unique_without_case_sensitivity(self):
        Role.objects.create(code="custom", name="Custom", permissions={})

        response = self.client.post(
            "/api/accounts/roles/", {"name": " custom "}, format="json"
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("name", response.data["error"])

    def test_user_serializer_rejects_a_single_word_full_name(self):
        serializer = UserSerializer(
            data={
                "full_name": "Mononym",
                "document": "10000012",
                "role": User.Role.OPERARIO,
            }
        )

        self.assertFalse(serializer.is_valid())
        self.assertIn("full_name", serializer.errors)

    def test_username_is_regenerated_when_user_name_changes(self):
        user = User.objects.create_user(
            username="a10000009r",
            password="Operator-password-123",
            document="10000009",
            full_name="Alice Rivera",
            role=User.Role.OPERARIO,
        )

        response = self.client.patch(
            f"/api/accounts/users/{user.pk}/",
            {"full_name": "Beatriz Gomez"},
            format="json",
        )

        user.refresh_from_db()
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(user.username, "b10000009g")
        self.assertEqual(response.data["username"], "b10000009g")
    def test_updated_role_permissions_apply_to_subsequent_requests(self):
        role = Role.objects.create(
            code="temporary_viewer",
            name="Temporary Viewer",
            permissions=permissions_with(view=(Module.USERS,)),
        )
        user = User.objects.create_user(
            username="temporary-viewer",
            password="Viewer-password-123",
            document="10000011",
            full_name="Temporary Viewer",
            role=role.code,
        )

        self.client.force_authenticate(user)
        allowed_response = self.client.get("/api/accounts/users/")

        self.client.force_authenticate(self.admin)
        update_response = self.client.put(
            f"/api/accounts/roles/{role.pk}/permissions/",
            {Module.USERS: AccessLevel.NONE},
            format="json",
        )

        user = User.objects.get(pk=user.pk)
        self.client.force_authenticate(user)
        denied_response = self.client.get("/api/accounts/users/")

        self.assertEqual(allowed_response.status_code, status.HTTP_200_OK)
        self.assertEqual(update_response.status_code, status.HTTP_200_OK)
        self.assertEqual(denied_response.status_code, status.HTTP_403_FORBIDDEN)
        role.refresh_from_db()
        self.assertEqual(role.permissions[Module.USERS], AccessLevel.NONE)


