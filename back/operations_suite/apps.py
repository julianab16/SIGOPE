from django.apps import AppConfig


class OperationsSuiteConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "operations_suite"
    verbose_name = "Configuración, Seguimiento SST, Documentos y Alertas"

    def ready(self):
        import operations_suite.signals  # noqa: F401