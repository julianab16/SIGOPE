from datetime import timedelta

from django.db import transaction
from django.utils import timezone
from rest_framework.exceptions import AuthenticationFailed
from rest_framework_simplejwt.authentication import JWTAuthentication

from .models import AuthSession


class SessionJWTAuthentication(JWTAuthentication):
    def authenticate(self, request):
        authenticated = super().authenticate(request)
        if authenticated is None:
            return None

        user, token = authenticated
        session_id = token.get("sid")
        if not session_id:
            raise AuthenticationFailed("El token no pertenece a una sesión válida.")

        from operations_suite.models import SystemParameter

        timeout = timedelta(
            minutes=SystemParameter.get_solo().session_inactivity_minutes
        )
        now = timezone.now()
        session = None
        expired = False
        with transaction.atomic():
            session = (
                AuthSession.objects.select_for_update()
                .filter(session_id=session_id, user=user)
                .first()
            )
            if session and not session.revoked_at:
                if now - session.last_activity >= timeout:
                    session.revoked_at = now
                    session.save(update_fields=["revoked_at"])
                    expired = True
                else:
                    session.last_activity = now
                    session.save(update_fields=["last_activity"])

        if not session or session.revoked_at or expired:
            raise AuthenticationFailed("La sesión expiró o fue cerrada.")
        return user, token