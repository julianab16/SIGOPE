from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("inspections", "0006_allow_optional_initial_hour_meter"),
    ]

    operations = [
        migrations.AlterField(
            model_name="equipmentcheckin",
            name="hour_meter_end",
            field=models.DecimalField(
                blank=True, decimal_places=2, max_digits=12, null=True
            ),
        ),
    ]
