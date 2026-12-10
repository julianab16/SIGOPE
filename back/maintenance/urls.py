from django.urls import path
from rest_framework.routers import DefaultRouter
from .views import ActivityViewSet, MaintenanceViewSet, MaterialViewSet

router = DefaultRouter()
router.register("activities", ActivityViewSet, basename="maintenance-activities")
router.register("materials", MaterialViewSet, basename="maintenance-materials")
router.register("", MaintenanceViewSet, basename="maintenance")
urlpatterns = [
    path(
        "reports/export/",
        MaintenanceViewSet.as_view({"get": "export_report"}),
        name="maintenance-report-export",
    ),
    *router.urls,
]
