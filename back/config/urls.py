from django.contrib import admin
from django.conf import settings
from django.urls import include, path, re_path
from django.views.static import serve
from drf_spectacular.views import SpectacularAPIView, SpectacularSwaggerView
from accounts.views import LoginView, SessionTokenRefreshView

def serve_evidence(request, path):
    """Entrega una evidencia subida; lee MEDIA_ROOT en cada petición."""
    return serve(request, path, document_root=settings.MEDIA_ROOT)


urlpatterns = [
    path("admin/", admin.site.urls),
    path("api/auth/login/", LoginView.as_view(), name="login"),
    path("api/auth/refresh/", SessionTokenRefreshView.as_view(), name="token_refresh"),
    path("api/accounts/", include("accounts.urls")),
    path("api/catalog/", include("catalog.urls")),
    path("api/inspections/", include("inspections.urls")),
    path("api/", include("operational_reports.urls")),
    path("api/maintenance/", include("maintenance.urls")),
    path("api/suite/", include("operations_suite.urls")),
    path("api/schema/", SpectacularAPIView.as_view(), name="schema"),
    path("api/docs/", SpectacularSwaggerView.as_view(url_name="schema"), name="swagger-ui"),
]

if settings.SERVE_EVIDENCE_FILES:
    # Solo la carpeta de evidencias: los documentos asociados siguen protegidos.
    urlpatterns += [
        re_path(r"^media/(?P<path>evidence/.+)$", serve_evidence),
    ]
