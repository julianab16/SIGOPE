from django.db import migrations, models
import django.db.models.deletion


class Migration(migrations.Migration):
    dependencies = [
        ("inspections", "0005_alter_evidence_file"),
        ("operational_reports", "0004_alter_evidence_file"),
    ]

    operations = [
        migrations.AddField(
            model_name="news",
            name="source_response",
            field=models.OneToOneField(
                blank=True,
                null=True,
                on_delete=django.db.models.deletion.SET_NULL,
                related_name="reported_news",
                to="inspections.inspectionresponse",
            ),
        ),
    ]
