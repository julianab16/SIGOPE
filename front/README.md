# SIGOPE · Front (Administración y operación)

Vistas de administración y operación de SIGOPE hechas en **React + TypeScript + Vite + Tailwind CSS**:

- Inicio de sesión (con aviso de sesión vencida por inactividad)
- Usuarios y roles (usuarios, roles y permisos por módulo)
- Equipos y tipos de equipo
- Listas de inspección (una lista por tipo de equipo)
- Operación del operario (equipos disponibles, check-in, inspección estándar y asistida por voz)
- Registro de novedades e incidentes con evidencias
- Acceso denegado (cuando el rol no tiene permiso)
- Panel del Jefe de Taller (HU-16 a HU-24), con datos locales mientras se conecta al backend (ver más abajo)

Todas las vistas son responsive (celular, tablet y computador).

El modo de inspección asistida requiere un contexto seguro (HTTPS o `localhost`),
lectura en voz alta y reconocimiento de voz en español en el navegador. Si alguna
capacidad no está disponible, se informa al operario y se ofrece la inspección estándar.

## Cómo ejecutarlo

Se necesita Node.js 18 o superior.

```bash
npm install
cp .env.example .env
npm run dev
```

Se abre en `http://localhost:5173`.

- Con `VITE_API_URL=http://localhost:8000` (valor de `.env.example`) usa el **backend real** (ver `../back/README.md`). Se inicia sesión con el **número de documento** y la contraseña. Para administrar, entra con el documento del superusuario creado con `createsuperuser`; para operar, usa un usuario activo con los permisos del módulo correspondientes.
- Con `VITE_API_URL` **vacía** funciona con **datos de prueba** en memoria (los tipos, equipos y listas del Excel del cliente). Se entra con el número de documento: administrador `66851230` (Patricia Gómez); operario `16742859` (Carlos Rodríguez); Jefe de Taller `1130644871` (Andrés Mosquera); SST `31987456` (Laura Martínez). Todos usan la contraseña `Sigope2025`. Los cambios se pierden al recargar la página.

## Estructura

```
src/
├── App.tsx                 Login, control de sesión, menú y navegación
├── types.ts                Modelos de datos (Usuario, Rol, Equipo, ListaInspeccion…)
├── components/
│   ├── ui.tsx              Componentes y estilos compartidos
│   ├── CargaEvidencias.tsx Carga y visualización de adjuntos operativos
│   └── taller/             Piezas del módulo Jefe de Taller
│       ├── comunes.tsx               Chips de estado, fechas, diálogo, galería, navegación por hash
│       ├── FormularioMantenimiento.tsx  Programar un mantenimiento (HU-18)
│       └── DetalleMantenimiento.tsx  Detalle y acciones (HU-18 a HU-23; solo lectura en HU-24)
├── pages/                  Una vista por archivo
│   ├── Login.tsx
│   ├── CambiarClave.tsx    Cambio obligatorio de la contraseña temporal
│   ├── UsuariosRoles.tsx
│   ├── EquiposTipos.tsx
│   ├── ListasInspeccion.tsx
│   ├── OperacionOperario.tsx
│   ├── ReportesOperario.tsx
│   ├── AccesoDenegado.tsx
│   └── taller/             Panel propio del Jefe de Taller
│       ├── PanelTaller.tsx         Menú y navegación (independiente del panel de administración)
│       ├── InicioTaller.tsx        Resumen: novedades por evaluar, trabajos abiertos, equipos detenidos
│       ├── NovedadesTaller.tsx     HU-16 y HU-17
│       ├── MantenimientosTaller.tsx HU-18 a HU-23
│       └── HistorialEquipos.tsx    HU-24
└── services/
    ├── api.ts              ← Única puerta al backend (endpoints y traducción de campos)
    ├── mockApi.ts          Backend simulado (se usa si no hay VITE_API_URL)
    ├── mockData.ts         Datos de prueba
    ├── taller.ts           Contrato `TallerApi` del módulo de taller + implementación local
    ├── tallerDatos.ts      Datos precargados del taller
    └── ApiError.ts         Error que devuelve el backend
```

Las vistas **nunca** llaman a `fetch` directamente: todo pasa por `api.*` en `services/api.ts`.

## Cómo se conecta con el backend

`services/api.ts` es la única puerta al backend. El backend usa nombres en inglés (`full_name`, `identifier`…) y `api.ts` los traduce a los del front (`nombre`, `codigo`…) en ambos sentidos, **incluidos los errores por campo**: si el backend responde `{"error": {"document": ["Ya existe…"]}}`, la vista recibe el error en `documento` y lo muestra debajo del campo.

También se encarga de:

- Guardar el access y el refresh token del login y renovar el access token solo cuando vence.
- Volver al login si el backend rechaza la sesión y no se puede renovar.
- Invalidar el refresh token al cerrar sesión.

### Endpoints que usa

Todas las rutas van bajo `{VITE_API_URL}/api`. Las peticiones envían `Authorization: Bearer <token>`.

| Acción | Método y ruta |
|---|---|
| Iniciar sesión (número de documento; el backend también acepta el usuario) | `POST /auth/login/` |
| Renovar token | `POST /auth/refresh/` |
| Cerrar sesión | `POST /accounts/logout/` |
| Cambiar la contraseña temporal | `POST /accounts/me/change-password/` |
| Listar / crear usuarios | `GET`, `POST /accounts/users/` |
| Editar / activar / desactivar usuario | `PATCH /accounts/users/{id}/` |
| Restablecer contraseña | `POST /accounts/users/{id}/reset-password/` |
| Listar / crear roles | `GET`, `POST /accounts/roles/` |
| Guardar permisos de un rol | `PUT /accounts/roles/{id}/permissions/` |
| Listar / crear tipos | `GET`, `POST /catalog/equipment-types/` |
| Editar / activar / eliminar tipo | `PATCH`, `DELETE /catalog/equipment-types/{id}/` |
| Listar / registrar equipos (se envía `number`; el código lo arma el backend) | `GET`, `POST /catalog/equipments/` |
| Editar equipo | `PATCH /catalog/equipments/{codigo}/` |
| Listar / crear listas | `GET`, `POST /catalog/checklists/` |
| Actualizar lista (nueva versión, con `item_orders` del banco) | `PATCH /catalog/checklists/{id}/` |
| Banco de ítems | `GET`, `POST /catalog/items/` |
| Secciones del banco | `GET`, `POST /catalog/item-categories/` |
| Consultar equipos disponibles | `GET /catalog/equipments/?status=usable` |
| Iniciar / consultar check-ins | `POST`, `GET /inspections/checkins/` |
| Cerrar check-in con horómetro final (envía la inspección pendiente) | `POST /inspections/checkins/{id}/close/` |
| Consultar lista vigente y registrar inspección | `GET /catalog/checklists/`, `POST /inspections/records/` |
| Registrar novedad / incidente | `POST /news/`, `POST /incidents/` |
| Adjuntar evidencia a una inspección | `POST /inspections/evidence/` (`multipart/form-data`) |
| Adjuntar evidencia a una novedad o incidente | `POST /evidence/` (`multipart/form-data`) |

El detalle de cada endpoint está en `../back/README.md` y en Swagger (`http://localhost:8000/api/docs/`).

### Flujos de operación del operario

Pensado para el celular y para personas poco acostumbradas a la tecnología (botones y letras grandes, un paso por pantalla):

1. **Elige el vehículo.** Lo primero que ve son los vehículos disponibles. Arriba, en **"Vehículo en uso"**, aparece el que ya empezó a revisar y no ha terminado (por ejemplo, si se salió de la aplicación). Puede filtrar por tipo o buscar por código o placa.
2. **Panel del vehículo.** Muestra sus datos y los horómetros **inicial y final juntos**. El horómetro inicial es opcional: puedes dejarlo vacío y tocar **"Revisar vehículo · Iniciar inspección"**; el check-in se registra sin una lectura inicial y se abre la lista.
3. **Inspección.** Cada ítem tiene Cumple / No cumple / No aplica. Con **No cumple** debe describir qué pasó; si el ítem es crítico se le advierte que no opere el vehículo. En esos casos puede dictar la observación con el micrófono y revisar o corregir el texto reconocido antes de guardarlo. El dictado solicita permiso al micrófono y requiere un navegador compatible (por ejemplo, Chrome o Edge actualizado), internet y un origen seguro (HTTPS o `localhost`); si no está disponible, se puede completar la inspección manualmente. El audio no se envía al backend ni se guarda en la inspección; el proveedor de voz puede procesarlo según el navegador. **"Finalizar inspección"** la guarda en el servidor como **pendiente de envío**: todavía no la ven los supervisores.
4. **Fin de la jornada.** Vuelve al panel del vehículo, escribe el **horómetro final** (igual o mayor al inicial si se registró uno; si se omitió el inicial, se valida que el final no sea negativo) y, si quiere, la **observación final** (por ejemplo, que no se usó por las fallas encontradas). Toca **"Enviar inspección"**: se cierra el uso y la inspección se envía con esa observación.
- Cada ítem de inspección requiere una respuesta: **Cumple**, **No cumple** o **No aplica**. Se pueden añadir observaciones por ítem y una observación general; el resultado crítico se muestra según la respuesta del backend.
- Registra novedades con los tipos definidos por la API e incidentes con fecha/hora del evento y severidad. La etiqueta **Moderado** se envía como `media`.
- Al registrar una novedad o un incidente, se pueden seleccionar evidencias opcionales en el mismo formulario; se suben al guardar el reporte. También se pueden adjuntar hasta cinco archivos JPG/JPEG, PNG o PDF, de máximo 5 MB cada uno, a inspecciones. Las imágenes grandes se comprimen en el navegador; los PDF que superen el límite se rechazan. La respuesta permite abrir las evidencias subidas.
- En celulares y tablets, las evidencias también se pueden capturar con **«Tomar foto»**, que abre directamente la cámara trasera; la foto se nombra con la fecha y hora de la toma y sigue las mismas reglas de formato, tamaño y cantidad.

### Reglas que valida el backend

El front también las valida, pero la fuente de verdad es el backend:

- No se repite el **documento** de un usuario: es el dato con el que se inicia sesión. El backend sigue generando un **usuario** interno (inicial del nombre, cédula e inicial del último apellido, p. ej. `c16742859r`), que se conserva en la base pero ya no se muestra como acceso.
- El **código** de un equipo no se escribe: se elige el tipo y un número de 1 a 999 y el backend lo arma con las 3 primeras letras del tipo (`CAR-020`). El código y el tipo no se pueden cambiar después; la placa no se repite.
- Las **listas de inspección** no se escriben ítem por ítem. Con "+ Agregar sección" se elige una de las secciones que hay en la base (Aire, Balde, Batería…); al abrirla aparecen todos sus ítems como opciones y se marcan los que se revisan. Si falta una sección o un ítem, se crea desde la misma pantalla y queda disponible para todas las listas.
- Los usuarios tienen **licencias** (B1, C1, C2) y cada tipo de equipo puede exigir una; el operario solo puede hacer check-in en equipos cuya licencia tenga.
- No se repite el **nombre** de un tipo de equipo ni de un rol.
- No se puede **eliminar** un tipo que tenga equipos.
- Cada tipo de equipo tiene **una sola** lista de inspección.
- Al **actualizar una lista** se crea una versión nueva; las inspecciones anteriores conservan la versión que respondieron.
- Un usuario desactivado no puede iniciar sesión y conserva su historial. Nadie puede desactivarse a sí mismo.
- El campo `modificado` de un equipo (usuario y fecha) lo llena el backend a partir del historial.
- El login responde con un mensaje genérico si falla (no dice si fue el usuario o la contraseña).
- Al crear un usuario o restablecer su contraseña, el backend genera una **contraseña temporal** que se muestra una sola vez al administrador; el usuario debe cambiarla en su primer ingreso.
- Los permisos del **Administrador** no se pueden cambiar: siempre tiene acceso total.

## Panel del Jefe de Taller

Al iniciar sesión, un usuario con rol **Jefe de Taller** (o un rol que gestione *Mantenimientos*) entra a su propio panel; el Administrador sigue viendo solo su panel de administración. El panel tiene cuatro vistas, con navegación por hash (`#inicio`, `#novedades?id=1`, `#mantenimientos?id=2`, `#mantenimientos?nuevo=1&novedad=1&equipo=CAR-3`, `#historial?equipo=CAR-5`):

| Vista | HU | Qué permite |
|---|---|---|
| Resumen del taller | — | Indicadores y accesos rápidos a lo que requiere atención |
| Novedades y fallas | 16, 17 | Lista con filtros (equipo, estado, fechas, solo críticas), detalle con evidencias, evaluar (preventivo/correctivo) o descartar con justificación, y programar el mantenimiento |
| Mantenimientos | 18–23 | Lista priorizada por pestañas de estado; programar; detalle con reprogramación con motivo, responsables, iniciar/cancelar, actividades, repuestos, detalles, evidencias, finalizar (Disponible o Fuera de servicio) e historial de cambios |
| Historial de equipos | 24 | Trayectoria cronológica por equipo, filtros por fechas y tipo, detalle en solo lectura |

**No está conectado al backend.** Las vistas solo llaman a `taller.*` (`services/taller.ts`), que hoy es una implementación en memoria (`tallerLocal`) con las mismas reglas de las HU; los cambios se pierden al recargar. Para integrarlo basta con escribir otra implementación de `TallerApi` que use `/api/maintenance/*`, `/api/news/` y `/api/evidence/` (la equivalencia de cada método está al inicio de `taller.ts`) y exportarla en `taller`. Las vistas no cambian.

Supuestos del panel que el backend todavía no cubre:

- Evaluar o descartar una novedad (HU-17) y los estados **Evaluada** y **Descartada**.
- Marcar la novedad originada por un ítem crítico (HU-16 CA4).
- Listar los usuarios que pueden ser responsables (el Jefe de Taller no tiene acceso a `/api/accounts/users/`).
- Nombres de responsables y el registro de reprogramaciones y reasignaciones en la respuesta del mantenimiento.
- Al cancelar un mantenimiento en ejecución, el equipo vuelve a quedar Disponible.

## Pendiente fuera de este front

- El panel de SST y los reportes y tableros.
- Conectar el panel del Jefe de Taller al backend (ver arriba).
- El backend aplica los permisos por módulo y el login los devuelve en `user.permissions`; la navegación operativa del operario usa esos permisos.
