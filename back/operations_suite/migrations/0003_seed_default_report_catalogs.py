from django.db import migrations


def seed_catalogs(apps, schema_editor):
    database = schema_editor.connection.alias
    NewsTypeCatalog = apps.get_model("operations_suite", "NewsTypeCatalog")
    SeverityCatalog = apps.get_model("operations_suite", "SeverityCatalog")

    for code, name, description in (
        ("mechanical_failure", "Falla mecánica", "Avería o mal funcionamiento mecánico."),
        ("unsafe_condition", "Condición insegura", "Condición de riesgo operativo o de seguridad."),
        ("damage", "Daño", "Golpe, fisura o deterioro físico."),
        ("environmental", "Observación ambiental", "Fuga, emisión o impacto ambiental."),
    ):
        NewsTypeCatalog.objects.using(database).get_or_create(
            code=code,
            defaults={"name": name, "description": description, "is_active": True},
        )

    for code, name, level, color in (
        ("leve", "Leve", 1, "#10B981"),
        ("media", "Media", 2, "#F59E0B"),
        ("grave", "Grave", 3, "#EF4444"),
    ):
        SeverityCatalog.objects.using(database).get_or_create(
            code=code,
            defaults={"name": name, "level": level, "color_hex": color, "is_active": True},
        )


class Migration(migrations.Migration):
    dependencies = [("operations_suite", "0002_alter_historicalnewstypecatalog_code_and_more")]

    operations = [migrations.RunPython(seed_catalogs, migrations.RunPython.noop)]