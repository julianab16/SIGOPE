# Manual del jefe de taller: reportes de mantenimiento

Este manual explica cómo consultar y descargar reportes de mantenimiento. Los
reportes se construyen con los mantenimientos guardados en SIGOPE y respetan
los permisos del módulo de mantenimiento.

## Antes de empezar

- Inicia sesión y conserva el token de acceso.
- El jefe de taller tiene permiso de gestión de mantenimiento. Los perfiles con
  permiso de solo lectura en ese módulo también pueden consultar y exportar;
  los demás reciben `403 Forbidden`.
- Los ejemplos usan `BASE` y `AUTH` como en el README del backend:

```bash
BASE=http://localhost:8000
TOKEN="<access>"
AUTH="Authorization: Bearer $TOKEN"
```

## Consultar el reporte

1. Envía una solicitud `GET` al endpoint de reportes:

```bash
curl "$BASE/api/maintenance/reports/" -H "$AUTH"
```

2. Revisa `count`, la fecha `generated_at` y los registros dentro de `results`.
   Cada registro incluye datos del equipo, estado actual, tipo y estado del
   mantenimiento, responsables, actividades, materiales, observaciones e
   historial disponible.

3. Si necesitas limitar los resultados, agrega uno o varios filtros:

```bash
curl "$BASE/api/maintenance/reports/?equipment=CAM-HU20&maintenance_type=preventivo&status=finalizado&date_from=2026-01-01&date_to=2026-12-31&responsible=12" -H "$AUTH"
```

Filtros disponibles:

- `equipment`: identificador del equipo. También se acepta `equipo`.
- `maintenance_type`: `preventivo` o `correctivo`. También se acepta `tipo`.
- `status`: `programado`, `en_ejecucion`, `finalizado` o `cancelado`. También
  se acepta `estado`.
- `date_from` y `date_to`: fechas inclusivas `YYYY-MM-DD` aplicadas a la fecha
  programada. También se aceptan `fecha_desde` y `fecha_hasta`.
- `responsible`: ID de un responsable asignado actualmente. También se acepta
  `responsable`.
- `search`: busca por identificador o modelo del equipo, descripción, detalles,
  actividad o nombre del responsable. También se acepta `q`.

## Exportar

El formato predeterminado es CSV, que abre en hojas de cálculo y conserva
acentos. Para descargarlo:

```bash
curl -L "$BASE/api/maintenance/reports/export/" -H "$AUTH" -o mantenimientos.csv
```

También puedes exportar JSON. Los filtros funcionan igual que en la consulta:

```bash
curl -L "$BASE/api/maintenance/reports/export/?equipment=CAM-HU20&formato=json" -H "$AUTH" -o mantenimientos.json
```

Se aceptan `formato=csv|json` y el alias `export_format=csv|json`. Un formato
distinto devuelve `400 Bad Request`. La exportación contiene los mismos
registros que el reporte consultado para los filtros enviados.

## Recomendaciones

- Comprueba el equipo, el rango de fechas y el estado antes de exportar.
- La fecha del filtro corresponde a `scheduled_date`, no a la fecha de
  finalización.
- Descarga nuevamente el archivo si los datos cambiaron después de generarlo.
- Si no hay coincidencias, el reporte indica `count: 0` y `results: []`; el CSV
  conserva sus encabezados.

## Preguntas frecuentes

**¿Por qué recibo `400 Bad Request`?**

Revisa el formato de las fechas, que la fecha inicial no sea posterior a la
final, y que el tipo y estado correspondan a las opciones existentes.

**¿Por qué recibo `404 Not Found`?**

El equipo o el ID de responsable indicado no existe.

**¿Por qué recibo `401` o `403`?**

`401` indica que falta una sesión válida. `403` indica que el rol no tiene
permiso de lectura en el módulo de mantenimiento.

**¿Se cambia un mantenimiento al generar el reporte?**

No. Consultar y exportar solo lee los registros existentes.

## Revisión

Los endpoints y ejemplos de este manual corresponden a la implementación
actual y están cubiertos por pruebas automatizadas. La validación manual del
tester y la aceptación del cliente deben registrarse por separado antes de
declarar aprobados esos criterios.
