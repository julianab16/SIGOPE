from django.urls import include, path
from rest_framework.routers import DefaultRouter

from .views import (
    AssociatedDocumentViewSet,
    CriticalAlertViewSet,
    DashboardView,
    DocumentRequirementViewSet,
    NewsTypeCatalogViewSet,
    NotificationViewSet,
    SSTActionCreateView,
    SSTEquipmentStatusViewSet,
    SSTObservationCreateView,
    SSTStatusUpdateView,
    SSTTrackingView,
    SeverityCatalogViewSet,
    SystemParameterHistoryView,
    SystemParameterView,
    WorkshopNewsViewSet,
)
from .statistics import MaintenanceStatisticsView, SSTReportExportView, SSTStatisticsView

router = DefaultRouter()
router.register("catalogs/news-types", NewsTypeCatalogViewSet, basename="suite-news-types")
router.register("catalogs/severities", SeverityCatalogViewSet, basename="suite-severities")
router.register("workshop/news", WorkshopNewsViewSet, basename="suite-workshop-news")
router.register("sst/equipments-status", SSTEquipmentStatusViewSet, basename="suite-sst-equipments")
router.register("documents", AssociatedDocumentViewSet, basename="suite-documents")
router.register("document-requirements", DocumentRequirementViewSet, basename="suite-document-requirements")
router.register("notifications", NotificationViewSet, basename="suite-notifications")
router.register("critical-alerts", CriticalAlertViewSet, basename="suite-critical-alerts")

urlpatterns = [
    path("dashboard/", DashboardView.as_view(), name="suite-dashboard"),
    path("statistics/sst/", SSTStatisticsView.as_view(), name="suite-sst-statistics"),
    path("statistics/maintenance/", MaintenanceStatisticsView.as_view(), name="suite-maintenance-statistics"),
    path("sst/reports/export/", SSTReportExportView.as_view(), name="suite-sst-report-export"),
    path("", include(router.urls)),
    path("parameters/", SystemParameterView.as_view(), name="suite-parameters"),
    path("parameters/history/", SystemParameterHistoryView.as_view(), name="suite-parameters-history"),
    path(
        "sst/reports/<str:record_type>/<int:record_id>/tracking/",
        SSTTrackingView.as_view(),
        name="suite-sst-tracking",
    ),
    path(
        "sst/reports/<str:record_type>/<int:record_id>/tracking/observations/",
        SSTObservationCreateView.as_view(),
        name="suite-sst-tracking-observations",
    ),
    path(
        "sst/reports/<str:record_type>/<int:record_id>/tracking/actions/",
        SSTActionCreateView.as_view(),
        name="suite-sst-tracking-actions",
    ),
    path(
        "sst/reports/<str:record_type>/<int:record_id>/tracking/status/",
        SSTStatusUpdateView.as_view(),
        name="suite-sst-tracking-status",
    ),
]
