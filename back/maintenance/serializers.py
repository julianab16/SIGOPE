from django.contrib.auth import get_user_model
from django.db import transaction
from rest_framework import serializers

from catalog.models import Equipment
from operational_reports.models import Evidence
from .models import (
    Maintenance, MaintenanceActivity, MaintenanceAssignment, MaintenanceMaterial,
    MaintenanceReschedule, MaintenanceStatusHistory,
)

User = get_user_model()


class RescheduleSerializer(serializers.Serializer):
    scheduled_date = serializers.DateField()
    reason = serializers.CharField()

    def validate_reason(self, value):
        if not value.strip():
            raise serializers.ValidationError("El motivo de reprogramación es obligatorio.")
        return value.strip()


class AssignmentSerializer(serializers.Serializer):
    responsible_ids = serializers.ListField(child=serializers.IntegerField(), allow_empty=False)

    def validate_responsible_ids(self, values):
        if len(set(values)) != len(values):
            raise serializers.ValidationError("No repitas responsables.")
        users = User.objects.filter(pk__in=values, is_active=True)
        if users.count() != len(values):
            raise serializers.ValidationError("Todos los responsables deben existir y estar activos.")
        return list(users)


class StatusChangeSerializer(serializers.Serializer):
    status = serializers.ChoiceField(choices=(Maintenance.Status.IN_PROGRESS, Maintenance.Status.CANCELLED))
    reason = serializers.CharField(required=False, allow_blank=True, default="")

    def validate(self, attrs):
        if attrs["status"] == Maintenance.Status.CANCELLED and not attrs["reason"].strip():
            raise serializers.ValidationError({"reason": "El motivo de cancelación es obligatorio."})
        attrs["reason"] = attrs["reason"].strip()
        return attrs


class FinishSerializer(serializers.Serializer):
    final_observations = serializers.CharField(required=False, allow_blank=True, default="")
    out_of_service = serializers.BooleanField(default=False)


class ActivitySerializer(serializers.ModelSerializer):
    maintenance = serializers.PrimaryKeyRelatedField(read_only=True)
    class Meta:
        model = MaintenanceActivity
        fields = ("id", "maintenance", "description", "performed_on", "created_at")
        read_only_fields = ("id", "created_at")

    def validate_description(self, value):
        if not value.strip():
            raise serializers.ValidationError("La descripción es obligatoria.")
        return value.strip()


class MaterialSerializer(serializers.ModelSerializer):
    maintenance = serializers.PrimaryKeyRelatedField(read_only=True)
    class Meta:
        model = MaintenanceMaterial
        fields = ("id", "maintenance", "description", "quantity", "created_at")
        read_only_fields = ("id", "created_at")

    def validate_description(self, value):
        if not value.strip():
            raise serializers.ValidationError("La descripción es obligatoria.")
        return value.strip()

    def validate_quantity(self, value):
        if value <= 0:
            raise serializers.ValidationError("La cantidad debe ser positiva.")
        return value


class StatusHistorySerializer(serializers.ModelSerializer):
    changed_by_name = serializers.CharField(source="changed_by.full_name", read_only=True)

    class Meta:
        model = MaintenanceStatusHistory
        fields = ("previous_status", "new_status", "changed_at", "changed_by", "changed_by_name", "reason")


class AssignmentHistorySerializer(serializers.ModelSerializer):
    responsible_name = serializers.CharField(source="user.full_name", read_only=True)
    assigned_by_name = serializers.CharField(source="assigned_by.full_name", read_only=True)

    class Meta:
        model = MaintenanceAssignment
        fields = ("id", "user", "responsible_name", "assigned_by_name", "assigned_at", "active")


class RescheduleHistorySerializer(serializers.ModelSerializer):
    changed_by_name = serializers.CharField(source="changed_by.full_name", read_only=True)

    class Meta:
        model = MaintenanceReschedule
        fields = ("previous_date", "new_date", "reason", "changed_by_name", "changed_at")


class MaintenanceResponsibleSerializer(serializers.ModelSerializer):
    name = serializers.CharField(source="full_name", read_only=True)
    role = serializers.CharField(source="role_name", read_only=True)

    class Meta:
        model = User
        fields = ("id", "name", "role")


class EvidenceSummarySerializer(serializers.ModelSerializer):
    url = serializers.FileField(source="file", read_only=True)
    uploaded_by_name = serializers.CharField(source="uploaded_by.full_name", read_only=True)

    class Meta:
        model = Evidence
        fields = ("id", "url", "uploaded_by", "uploaded_by_name", "uploaded_at")


class MaintenanceSerializer(serializers.ModelSerializer):
    responsible_users = serializers.SerializerMethodField()
    responsible_users_detail = serializers.SerializerMethodField()
    activities = ActivitySerializer(many=True, read_only=True)
    materials = MaterialSerializer(many=True, read_only=True)
    status_history = StatusHistorySerializer(many=True, read_only=True)
    assignments = AssignmentHistorySerializer(many=True, read_only=True)
    reschedules = RescheduleHistorySerializer(many=True, read_only=True)
    evidences = serializers.SerializerMethodField()
    equipment_code = serializers.CharField(source="equipment.identifier", read_only=True)
    equipment_type_name = serializers.CharField(source="equipment.equipment_type.name", read_only=True)
    equipment_status = serializers.CharField(source="equipment.status", read_only=True)
    created_by_name = serializers.CharField(source="created_by.full_name", read_only=True)
    finished_by_name = serializers.CharField(source="finished_by.full_name", read_only=True, allow_null=True)

    class Meta:
        model = Maintenance
        fields = (
            "id", "equipment", "equipment_code", "equipment_type_name", "equipment_status",
            "maintenance_type", "scheduled_date", "description", "details", "priority", "status",
            "responsible_users", "responsible_users_detail", "created_by", "created_by_name",
            "created_at", "novedad", "cancellation_reason", "final_observations", "finished_at",
            "finished_by", "finished_by_name", "activities", "materials", "status_history",
            "assignments", "reschedules", "evidences",
        )
        read_only_fields = (
            "id", "status", "created_by", "created_at", "cancellation_reason",
            "final_observations", "finished_at", "finished_by",
        )

    def get_evidences(self, instance):
        from django.contrib.contenttypes.models import ContentType
        ct = ContentType.objects.get_for_model(Maintenance)
        return EvidenceSummarySerializer(
            Evidence.objects.filter(content_type=ct, object_id=instance.pk).select_related("uploaded_by"),
            many=True, context=self.context,
        ).data

    def _active_responsible_users(self, instance):
        return [
            assignment.user
            for assignment in instance.assignments.all()
            if assignment.active
        ]

    def get_responsible_users(self, instance):
        return [user.pk for user in self._active_responsible_users(instance)]

    def get_responsible_users_detail(self, instance):
        users = self._active_responsible_users(instance)
        return MaintenanceResponsibleSerializer(users, many=True).data

    def validate_equipment(self, value):
        if not Equipment.objects.filter(pk=value.pk).exists():
            raise serializers.ValidationError("El equipo no existe.")
        return value

    def validate(self, attrs):
        if self.instance and self.instance.status in (Maintenance.Status.FINISHED, Maintenance.Status.CANCELLED):
            raise serializers.ValidationError("No se puede modificar un mantenimiento cerrado.")
        equipment = attrs.get("equipment", getattr(self.instance, "equipment", None))
        novedad = attrs.get("novedad", getattr(self.instance, "novedad", None))
        if novedad and equipment and novedad.equipment_id != equipment.pk:
            raise serializers.ValidationError({"novedad": "La novedad debe corresponder al mismo equipo."})
        if novedad and not (self.instance and self.instance.novedad_id == novedad.pk):
            evaluation = getattr(novedad, "workshop_evaluation", None)
            if evaluation is not None and evaluation.decision == "descartar":
                raise serializers.ValidationError({"novedad": "La novedad fue descartada y no admite mantenimientos."})
        if novedad:
            # Una novedad no puede quedar enlazada a dos mantenimientos abiertos a la vez.
            open_maintenance = novedad.maintenances.filter(
                status__in=(Maintenance.Status.SCHEDULED, Maintenance.Status.IN_PROGRESS)
            )
            if self.instance:
                open_maintenance = open_maintenance.exclude(pk=self.instance.pk)
            existing = open_maintenance.order_by("-created_at", "-pk").first()
            if existing:
                raise serializers.ValidationError(
                    {"novedad": f"La novedad ya tiene el mantenimiento #{existing.pk} abierto."}
                )
        return attrs

    @transaction.atomic
    def create(self, validated_data):
        user = self.context["request"].user
        maintenance = Maintenance.objects.create(created_by=user, **validated_data)
        if maintenance.novedad_id:
            self._register_news_evaluation(maintenance, user)
        return maintenance

    def _register_news_evaluation(self, maintenance, user):
        """Programar un mantenimiento desde una novedad equivale a evaluarla (HU-17).

        La novedad pasa a "Evaluada" (deja de estar pendiente) y queda el registro de
        quién la evaluó, el tipo de mantenimiento y la justificación, igual que al
        evaluarla desde /api/suite/workshop/news/{id}/evaluate/.
        """
        # Import local: operations_suite.models depende de maintenance.models.
        from operational_reports.models import News
        from operations_suite.models import NewsEvaluation
        from operations_suite.signals import attend_equipment_critical_alerts

        news = maintenance.novedad
        if not NewsEvaluation.objects.filter(news=news).exists():
            NewsEvaluation.objects.create(
                news=news,
                decision=NewsEvaluation.Decision.APPROVE_MAINTENANCE,
                maintenance_type=maintenance.maintenance_type,
                justification=maintenance.description.strip() or f"Mantenimiento #{maintenance.pk} programado.",
                generated_maintenance=maintenance,
                evaluated_by=user,
            )
            attend_equipment_critical_alerts(
                equipment=news.equipment,
                user=user,
                source=f"Evaluación de novedad #{news.pk}",
            )
        if news.status in (News.Status.REPORTED, News.Status.LEGACY_REPORTED):
            news.status = News.Status.IN_REVIEW
            news.save(update_fields=["status"])
