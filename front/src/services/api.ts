// Capa de servicios: TODA la comunicación con el backend pasa por aquí.
// Las vistas solo llaman a `api.*`, nunca a fetch directamente.
//
// - Si VITE_API_URL está vacío, se usan datos de prueba en memoria (mockApi.ts).
// - Si tiene una URL, se hacen peticiones HTTP al backend Django (ver back/README.md).
//   El backend usa nombres en inglés (full_name, identifier…); aquí se traducen
//   a los nombres del front (nombre, codigo…) en ambos sentidos, incluidos los errores.

import {
  MODULOS,
  type CheckIn,
  type DatosEquipoNuevo,
  type DatosUsuario,
  type Equipo,
  type EstadoEquipo,
  type EvidenciaAdjunta,
  type ItemBanco,
  type ListaInspeccion,
  type ListaOperativa,
  type Modulo,
  type Nivel,
  type ResultadoInspeccion,
  type RegistroOperativo,
  type Rol,
  type Sesion,
  type SeveridadIncidente,
  type TipoEquipo,
  type TipoNovedad,
  type TipoRegistroOperativo,
  type Usuario,
  type UsuarioCreado,
} from "../types";
import { ApiError } from "./ApiError";
import { mockApi } from "./mockApi";

export { ApiError };

export type Api = {
  auth: {
    login(usuario: string, clave: string): Promise<Sesion>;
    restaurar(): Promise<Sesion | null>;
    logout(): Promise<void>;
    cambiarClave(actual: string, nueva: string): Promise<void>;
  };
  usuarios: {
    listar(): Promise<Usuario[]>;
    crear(datos: DatosUsuario): Promise<UsuarioCreado>;
    actualizar(id: number, datos: Partial<DatosUsuario>): Promise<Usuario>;
    /** Devuelve la contraseña temporal generada. */
    restablecerClave(id: number): Promise<string>;
  };
  roles: {
    listar(): Promise<Rol[]>;
    crear(nombre: string, soloConsulta: boolean): Promise<Rol>;
    guardarPermisos(id: number, permisos: Record<Modulo, Nivel>): Promise<Rol>;
  };
  tipos: {
    listar(): Promise<TipoEquipo[]>;
    crear(datos: Omit<TipoEquipo, "id">): Promise<TipoEquipo>;
    actualizar(id: number, datos: Partial<TipoEquipo>): Promise<TipoEquipo>;
    eliminar(id: number): Promise<void>;
  };
  equipos: {
    listar(): Promise<Equipo[]>;
    crear(datos: DatosEquipoNuevo): Promise<Equipo>;
    /** El código y el tipo no se pueden cambiar: el código se generó con ellos. */
    actualizar(id: string, datos: Partial<Omit<Equipo, "id" | "codigo" | "tipo" | "modificado">>): Promise<Equipo>;
  };
  listas: {
    listar(): Promise<ListaInspeccion[]>;
    crear(tipo: string): Promise<ListaInspeccion>;
    /** Reemplaza el contenido de la lista por estos ítems del banco, en este orden (crea una versión nueva). */
    actualizar(id: string, itemIds: string[]): Promise<ListaInspeccion>;
    /** El backend no deja borrar una lista que ya tiene inspecciones. */
    eliminar(id: string): Promise<void>;
  };
  banco: {
    listar(): Promise<ItemBanco[]>;
    /** Agrega un ítem al banco; si la categoría no existe, se crea. */
    crear(datos: Omit<ItemBanco, "id">): Promise<ItemBanco>;
  };
  operacion: {
    equiposDisponibles(): Promise<Equipo[]>;
    checkins(): Promise<CheckIn[]>;
    iniciarCheckin(codigo: string, horometroInicial: number | null): Promise<CheckIn>;
    /** Registra el horómetro final y cierra el uso del equipo. */
    cerrarCheckin(id: number, horometroFinal: number | null, observacionGeneral?: string): Promise<CheckIn>;
    equipo(codigo: string): Promise<Equipo>;
    listaParaEquipo(codigo: string): Promise<ListaOperativa>;
    inspeccionParaCheckin(checkin: CheckIn): Promise<ResultadoInspeccion | null>;
    completarInspeccionAsistida(id: number): Promise<ResultadoInspeccion>;
    detalleInspeccion(id: number): Promise<{ responses: { item: string; result: "complies" | "does_not_comply" | "not_applicable"; notes: string }[] }>;
    iniciarInspeccionProgresiva(datos: { equipo: string; lista: string; checkin: number }): Promise<ResultadoInspeccion>;
    guardarRespuestaInspeccion(id: number, respuesta: {
      item: string;
      resultado: "complies" | "does_not_comply" | "not_applicable";
      observacion: string;
    }): Promise<void>;
    registrarInspeccion(datos: {
      equipo: string;
      lista: string;
      checkin: number;
      respuestas: { item: string; resultado: "complies" | "does_not_comply" | "not_applicable"; observacion: string }[];
      observacionGeneral: string;
      /** true: queda guardada en progreso y se completa al cerrar el uso. */
      pendiente?: boolean;
    }): Promise<ResultadoInspeccion>;
    registrarNovedad(datos: { equipo: string; tipo: TipoNovedad; descripcion: string; observacion: string }): Promise<RegistroOperativo>;
    registrarIncidente(datos: { equipo: string; ocurridoEn: string; descripcion: string; severidad: SeveridadIncidente }): Promise<RegistroOperativo>;
    subirEvidencia(tipo: TipoRegistroOperativo, idRegistro: number, archivo: File): Promise<EvidenciaAdjunta>;
  };
};

const API_URL = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, "");
export const usaDatosDePrueba = !API_URL;
export function urlApi(path: string) {
  if (!API_URL) return path;
  const base = new URL(`${API_URL}/`);
  const url = new URL(path, base);
  if (base.protocol === "https:" && url.protocol === "http:" && url.hostname === base.hostname && url.port === base.port) {
    url.protocol = "https:";
  }
  return url.toString();
}

/** Fetches a published evidence file without an Authorization header or CORS preflight. */
export async function obtenerArchivo(url: string): Promise<Blob> {
  const destino = urlApi(url);
  let response: Response;
  try {
    response = await fetch(destino);
  } catch {
    throw new ApiError(0, { detail: ["No se pudo acceder al archivo adjunto."] });
  }
  if (!response.ok) throw new ApiError(response.status, { detail: [`El servidor no pudo entregar el archivo adjunto (HTTP ${response.status}).`] });
  return response.blob();
}

// ---------------------------------------------------------------------------
// Formato del backend
// ---------------------------------------------------------------------------

type NivelApi = "none" | "view" | "manage";
type UsuarioApi = { id: number; username: string; full_name: string; document: string; role: string; role_name: string; is_active: boolean; licenses?: string[]; temporary_password?: string };
type SesionApi = { access: string; refresh: string; user: { username: string; full_name: string; role_name: string; is_admin: boolean; must_change_password: boolean; permissions: Record<string, NivelApi> } };
type RolApi = { id: number; code: string; name: string; is_base: boolean; permissions: Record<string, NivelApi> };
type TipoApi = { id: number; name: string; description: string; is_active: boolean; required_license?: string };
type ItemApi = { identifier: string; name: string; category: number; is_critical: boolean; is_active: boolean };
type CategoriaApi = { id: number; name: string; is_active: boolean };
type EquipoApi = { identifier: string; plate: string; equipment_type: number; equipment_type_name: string; status: string; model: string; serial_number: string; year: number | null; hour_meter: string; last_modified_by: string | null; last_modified_at: string | null };
type ListaApi = { identifier: string; name: string; version: number; equipment_types_detail: { id: number; name: string }[]; sections: { title: string; items: { identifier: string; text: string; is_critical: boolean }[] }[] };
type CheckInApi = { id: number; equipment: string; equipment_code: string; hour_meter_start: string | null; hour_meter_end: string | null; checked_in_at: string; closed_at: string | null; checklist_id: string | null; inspection?: { id: number; status: string; global_result: string; es_critica: boolean; respuestas: number; total_items: number; completa: boolean } | null };
type InspeccionApi = { id: number; checkin: number | null; global_result: string; es_critica: boolean };
type RegistroApi = { id: number; estado: string; performed_at: string };
type EvidenciaApi = { id: number; record_type: TipoRegistroOperativo; record_id: number; url: string; file: string };
type SessionUserApi = { username: string; full_name: string; role_name: string; is_admin: boolean; must_change_password: boolean; permissions: Record<string, NivelApi> };

const MODULO_API: Record<Modulo, string> = {
  Inspecciones: "inspections",
  "Novedades e incidentes": "incidents",
  Mantenimientos: "maintenance",
  "Seguimiento SST": "sst",
  Documentos: "documents",
  "Reportes y tableros": "reports",
  "Usuarios y roles": "users",
  "Catálogos y listas": "catalogs",
};
const NIVEL_API: Record<Nivel, NivelApi> = { "Sin acceso": "none", "Solo ver": "view", "Ver y gestionar": "manage" };
const NIVEL_FRONT = Object.fromEntries(Object.entries(NIVEL_API).map(([k, v]) => [v, k])) as Record<NivelApi, Nivel>;
const ESTADO_API: Record<EstadoEquipo, string> = { Disponible: "usable", "En mantenimiento": "en_mantenimiento", "Fuera de servicio": "no_usable" };
const ESTADO_FRONT = Object.fromEntries(Object.entries(ESTADO_API).map(([k, v]) => [v, k])) as Record<string, EstadoEquipo>;

// Nombre del campo en el backend → nombre en el front (para los errores por campo)
type Campos = Record<string, string>;
const CAMPOS_USUARIO: Campos = { full_name: "nombre", document: "documento", username: "usuario", role: "rol", is_active: "activo", password: "clave", licenses: "licencias" };
const CAMPOS_ROL: Campos = { name: "nombre" };
const CAMPOS_TIPO: Campos = { name: "nombre", description: "descripcion", is_active: "activo", required_license: "licencia" };
const CAMPOS_EQUIPO: Campos = { identifier: "codigo", number: "numero", plate: "placa", equipment_type: "tipo", model: "marca", serial_number: "serie", year: "anio", hour_meter: "horometro", status: "estado" };
const CAMPOS_LISTA: Campos = { equipment_types: "tipo", item_orders: "items", sections: "items", name: "nombre" };
const CAMPOS_ITEM: Campos = { name: "texto", category: "categoria", is_critical: "critico" };
const CAMPOS_CLAVE: Campos = { current_password: "actual", new_password: "nueva" };

/** Traduce un objeto con nombres del front a nombres del backend, solo con las claves presentes. */
function traducir<T extends object>(datos: T, campos: Campos, convertir: Partial<Record<string, (v: never) => unknown>> = {}) {
  const inverso = Object.fromEntries(Object.entries(campos).map(([api, front]) => [front, api]));
  const salida: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(datos)) {
    if (!(k in inverso) || v === undefined) continue;
    salida[inverso[k]] = convertir[k] ? convertir[k]!(v as never) : v;
  }
  return salida;
}

const aUsuario = (u: UsuarioApi): Usuario => ({ id: u.id, nombre: u.full_name || u.username, documento: u.document, usuario: u.username, rol: u.role_name, activo: u.is_active, licencias: u.licenses ?? [] });
const aRol = (r: RolApi): Rol => ({ id: r.id, nombre: r.name, base: r.is_base, permisos: Object.fromEntries(MODULOS.map((m) => [m, NIVEL_FRONT[r.permissions[MODULO_API[m]]] ?? "Sin acceso"])) as Record<Modulo, Nivel> });
const aTipo = (t: TipoApi): TipoEquipo => ({ id: t.id, nombre: t.name, descripcion: t.description, activo: t.is_active, licencia: t.required_license ?? "" });
const fecha = (iso: string) => new Date(iso).toLocaleString("es-CO", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
const aEquipo = (e: EquipoApi): Equipo => ({
  id: e.identifier,
  codigo: e.identifier,
  placa: e.plate,
  tipo: e.equipment_type_name,
  marca: e.model,
  serie: e.serial_number,
  anio: e.year ? String(e.year) : "",
  horometro: e.hour_meter,
  estado: ESTADO_FRONT[e.status] ?? "Disponible",
  modificado: e.last_modified_at ? `${e.last_modified_by || "Sistema"} · ${fecha(e.last_modified_at)}` : "Sin cambios registrados",
});
const aLista = (l: ListaApi): ListaInspeccion => ({
  id: l.identifier,
  tipo: l.equipment_types_detail[0]?.name ?? l.name,
  nombre: l.name,
  version: l.version,
  secciones: l.sections.map((s) => ({ titulo: s.title, items: s.items.map((i) => ({ id: i.identifier, texto: i.text, critico: i.is_critical })) })),
});
const aCheckIn = (c: CheckInApi): CheckIn => ({
  id: c.id,
  equipo: c.equipment,
  codigoEquipo: c.equipment_code,
  horometroInicial: c.hour_meter_start === null ? "" : String(c.hour_meter_start),
  horometroFinal: c.hour_meter_end === null ? "" : String(c.hour_meter_end),
  iniciadoEn: c.checked_in_at,
  finalizadoEn: c.closed_at,
  listaId: c.checklist_id,
  inspeccion: c.inspection ? { id: c.inspection.id, resultadoGlobal: c.inspection.global_result, esCritica: c.inspection.es_critica, pendiente: c.inspection.status === "in_progress", completa: c.inspection.completa, respuestas: c.inspection.respuestas, totalItems: c.inspection.total_items } : null,
});
const aRegistro = (r: RegistroApi): RegistroOperativo => ({ id: r.id, estado: r.estado, creadoEn: r.performed_at });
const aEvidencia = (e: EvidenciaApi): EvidenciaAdjunta => ({
  id: e.id,
  tipoRegistro: e.record_type,
  idRegistro: e.record_id,
  url: e.url,
  nombre: e.file.split("/").pop() ?? "Evidencia",
});

function permisosSesion(permisos: Record<string, NivelApi>): Record<Modulo, Nivel> {
  return Object.fromEntries(MODULOS.map((m) => [
    m,
    NIVEL_FRONT[permisos[MODULO_API[m]] as NivelApi] ?? "Sin acceso",
  ])) as Record<Modulo, Nivel>;
}

// ---------------------------------------------------------------------------
// HTTP con token JWT (y renovación automática del access token)
// ---------------------------------------------------------------------------

let access = "";
let refresh = "";

// La vista principal se suscribe para volver al login si la sesión ya no es válida.
let alVencer: (() => void) | null = null;
export function alVencerSesion(fn: () => void) {
  alVencer = fn;
  return () => { if (alVencer === fn) alVencer = null; };
}

/** Convierte cualquier valor de error de DRF (texto, lista, objeto anidado) en una lista de textos. */
function aplanar(v: unknown): string[] {
  if (v == null) return [];
  if (typeof v === "string") return [v];
  if (Array.isArray(v)) return v.flatMap(aplanar);
  if (typeof v === "object") return Object.values(v).flatMap(aplanar);
  return [String(v)];
}

async function crearError(r: Response, campos: Campos): Promise<ApiError> {
  const cuerpo = await r.json().catch(() => ({}));
  const datos = (cuerpo && typeof cuerpo === "object" && "error" in cuerpo ? cuerpo.error : cuerpo) ?? {};
  const errores: Record<string, string[]> = {};
  const entradas = typeof datos === "object" && !Array.isArray(datos) ? Object.entries(datos) : [["detail", datos]];
  for (const [k, v] of entradas) {
    const clave = k === "non_field_errors" ? "detail" : campos[k] ?? k;
    const textos = aplanar(v);
    if (textos.length) errores[clave] = [...(errores[clave] ?? []), ...textos];
  }
  if (!Object.keys(errores).length && r.status >= 500) errores.detail = ["El servidor tuvo un problema. Inténtalo de nuevo."];
  return new ApiError(r.status, errores);
}

async function renovarToken(): Promise<boolean> {
  if (!refresh) return false;
  const r = await fetch(`${API_URL}/api/auth/refresh/`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ refresh }) }).catch(() => null);
  if (!r?.ok) return false;
  access = (await r.json()).access;
  return true;
}

async function http<T>(metodo: string, ruta: string, cuerpo?: unknown, campos: Campos = {}, reintento = true): Promise<T> {
  let r: Response;
  try {
    const esFormulario = cuerpo instanceof FormData;
    r = await fetch(`${API_URL}/api${ruta}`, {
      method: metodo,
      headers: { ...(esFormulario ? {} : { "Content-Type": "application/json" }), ...(access ? { Authorization: `Bearer ${access}` } : {}) },
      body: cuerpo === undefined ? undefined : esFormulario ? cuerpo : JSON.stringify(cuerpo),
    });
  } catch {
    throw new ApiError(0, { detail: ["No se pudo conectar con el servidor. Revisa tu conexión."] });
  }
  // El access token dura pocos minutos: si venció, se renueva una vez y se repite la petición.
  if (r.status === 401 && reintento && !ruta.startsWith("/auth/") && (await renovarToken())) return http(metodo, ruta, cuerpo, campos, false);
  if (r.status === 401 && !ruta.startsWith("/auth/")) { access = refresh = ""; alVencer?.(); }
  if (!r.ok) throw await crearError(r, campos);
  return (r.status === 204 ? undefined : await r.json()) as T;
}

export function solicitarApi<T>(
  metodo: string,
  ruta: string,
  cuerpo?: unknown,
  campos: Campos = {},
): Promise<T> {
  if (!API_URL) {
    return Promise.reject(new ApiError(0, { detail: ["Esta sección no está disponible en este momento."] }));
  }
  return http<T>(metodo, ruta, cuerpo, campos);
}

// Los roles se identifican por nombre en el front y por código en el backend.
let rolesCache: RolApi[] = [];
async function codigoDeRol(nombre: string) {
  let rol = rolesCache.find((r) => r.name === nombre);
  if (!rol) { rolesCache = await http<RolApi[]>("GET", "/accounts/roles/"); rol = rolesCache.find((r) => r.name === nombre); }
  if (!rol) throw new ApiError(400, { rol: ["El rol seleccionado no existe."] });
  return rol.code;
}

// Los tipos se identifican por nombre en el front y por id en el backend.
async function idDeTipo(nombre: string) {
  const tipo = (await http<TipoApi[]>("GET", "/catalog/equipment-types/")).find((t) => t.name === nombre);
  if (!tipo) throw new ApiError(400, { tipo: ["El tipo de equipo no existe."] });
  return tipo.id;
}

async function datosUsuario(d: Partial<DatosUsuario>) {
  // El usuario (login) no se envía: lo genera el backend con el nombre y la cédula.
  const salida = traducir(d, { ...CAMPOS_USUARIO, username: "" });
  if (d.rol !== undefined) salida.role = await codigoDeRol(d.rol);
  return salida;
}

async function datosEquipo(d: Partial<DatosEquipoNuevo>) {
  // El código no se envía: el backend lo arma con el tipo y el número.
  const salida = traducir(d, { ...CAMPOS_EQUIPO, identifier: "" }, {
    placa: (v: string) => v.trim().toUpperCase(),
    anio: (v: string) => (v ? Number(v) : null),
    estado: (v: EstadoEquipo) => ESTADO_API[v],
  });
  if (d.tipo !== undefined) salida.equipment_type = await idDeTipo(d.tipo);
  return salida;
}

const httpApi: Api = {
  auth: {
    async login(usuario, clave) {
      const s = await http<SesionApi>("POST", "/auth/login/", { username: usuario, password: clave });
      access = s.access;
      refresh = s.refresh;
      const u = s.user;
      const sesion: Sesion = { token: s.access, nombre: u.full_name || u.username, usuario: u.username, rol: u.role_name, esAdmin: u.is_admin, debeCambiarClave: u.must_change_password, permisos: permisosSesion(u.permissions) };
      try { localStorage.setItem("sigope_sesion", JSON.stringify({ sesion, refresh: s.refresh })); } catch { /* La sesión seguirá activa mientras no se recargue la página. */ }
      return sesion;
    },
    async restaurar() {
      try {
        const guardado = JSON.parse(localStorage.getItem("sigope_sesion") ?? "null") as { sesion: Sesion; refresh: string } | null;
        if (!guardado?.sesion || !guardado.refresh) return null;
        access = guardado.sesion.token;
        refresh = guardado.refresh;
        const u = await http<SessionUserApi>("GET", "/accounts/me/");
        const sesion: Sesion = { token: access, nombre: u.full_name || u.username, usuario: u.username, rol: u.role_name, esAdmin: u.is_admin, debeCambiarClave: u.must_change_password, permisos: permisosSesion(u.permissions) };
        localStorage.setItem("sigope_sesion", JSON.stringify({ sesion, refresh }));
        return sesion;
      } catch {
        access = ""; refresh = "";
        try { localStorage.removeItem("sigope_sesion"); } catch { /* Sin acceso a storage. */ }
        return null;
      }
    },
    async logout() {
      if (access) await http("POST", "/accounts/logout/", { refresh }).catch(() => undefined);
      access = refresh = "";
      rolesCache = [];
      try { localStorage.removeItem("sigope_sesion"); } catch { /* Sin acceso a storage. */ }
    },
    cambiarClave: (actual, nueva) => http("POST", "/accounts/me/change-password/", { current_password: actual, new_password: nueva }, CAMPOS_CLAVE),
  },
  usuarios: {
    listar: async () => (await http<UsuarioApi[]>("GET", "/accounts/users/")).map(aUsuario),
    async crear(datos) {
      const u = await http<UsuarioApi>("POST", "/accounts/users/", await datosUsuario(datos), CAMPOS_USUARIO);
      return { ...aUsuario(u), claveTemporal: u.temporary_password };
    },
    actualizar: async (id, datos) => aUsuario(await http<UsuarioApi>("PATCH", `/accounts/users/${id}/`, await datosUsuario(datos), CAMPOS_USUARIO)),
    restablecerClave: async (id) => (await http<{ temporary_password: string }>("POST", `/accounts/users/${id}/reset-password/`)).temporary_password,
  },
  roles: {
    async listar() {
      rolesCache = await http<RolApi[]>("GET", "/accounts/roles/");
      return rolesCache.map(aRol);
    },
    async crear(nombre, soloConsulta) {
      const r = await http<RolApi>("POST", "/accounts/roles/", { name: nombre, read_only: soloConsulta }, CAMPOS_ROL);
      rolesCache = [...rolesCache, r];
      return aRol(r);
    },
    async guardarPermisos(id, permisos) {
      const cuerpo = Object.fromEntries(MODULOS.map((m) => [MODULO_API[m], NIVEL_API[permisos[m]]]));
      return aRol(await http<RolApi>("PUT", `/accounts/roles/${id}/permissions/`, cuerpo));
    },
  },
  tipos: {
    listar: async () => (await http<TipoApi[]>("GET", "/catalog/equipment-types/")).map(aTipo),
    crear: async (datos) => aTipo(await http<TipoApi>("POST", "/catalog/equipment-types/", traducir(datos, CAMPOS_TIPO), CAMPOS_TIPO)),
    actualizar: async (id, datos) => aTipo(await http<TipoApi>("PATCH", `/catalog/equipment-types/${id}/`, traducir(datos, CAMPOS_TIPO), CAMPOS_TIPO)),
    eliminar: (id) => http("DELETE", `/catalog/equipment-types/${id}/`),
  },
  equipos: {
    listar: async () => (await http<EquipoApi[]>("GET", "/catalog/equipments/")).map(aEquipo),
    crear: async (datos) => aEquipo(await http<EquipoApi>("POST", "/catalog/equipments/", await datosEquipo(datos), CAMPOS_EQUIPO)),
    actualizar: async (id, datos) => aEquipo(await http<EquipoApi>("PATCH", `/catalog/equipments/${encodeURIComponent(id)}/`, await datosEquipo(datos), CAMPOS_EQUIPO)),
  },
  listas: {
    listar: async () => (await http<ListaApi[]>("GET", "/catalog/checklists/")).map(aLista),
    crear: async (tipo) => aLista(await http<ListaApi>("POST", "/catalog/checklists/", { equipment_types: [await idDeTipo(tipo)], item_orders: [] }, CAMPOS_LISTA)),
    actualizar: async (id, itemIds) => {
      const item_orders = itemIds.map((item, i) => ({ item, position: i + 1 }));
      return aLista(await http<ListaApi>("PATCH", `/catalog/checklists/${encodeURIComponent(id)}/`, { item_orders }, CAMPOS_LISTA));
    },
    eliminar: (id) => http("DELETE", `/catalog/checklists/${encodeURIComponent(id)}/`),
  },
  banco: {
    async listar() {
      const [items, categorias] = await Promise.all([
        http<ItemApi[]>("GET", "/catalog/items/?is_active=true"),
        http<CategoriaApi[]>("GET", "/catalog/item-categories/"),
      ]);
      const nombre = new Map(categorias.map((c) => [c.id, c.name]));
      return items.map((i) => ({ id: i.identifier, texto: i.name, categoria: nombre.get(i.category) ?? "Sin categoría", critico: i.is_critical }));
    },
    async crear({ texto, categoria, critico }) {
      const titulo = categoria.trim();
      const categorias = await http<CategoriaApi[]>("GET", "/catalog/item-categories/");
      const existente = categorias.find((c) => c.name.toLowerCase() === titulo.toLowerCase());
      const cat = existente ?? (await http<CategoriaApi>("POST", "/catalog/item-categories/", { name: titulo, is_active: true }, { name: "categoria" }));
      const i = await http<ItemApi>("POST", "/catalog/items/", { name: texto.trim(), category: cat.id, is_critical: critico, is_active: true }, CAMPOS_ITEM);
      return { id: i.identifier, texto: i.name, categoria: cat.name, critico: i.is_critical };
    },
  },
  operacion: {
    async equiposDisponibles() {
      const [equipos, checkins] = await Promise.all([
        http<EquipoApi[]>("GET", "/catalog/equipments/?status=usable"),
        http<CheckInApi[]>("GET", "/inspections/checkins/"),
      ]);
      const ocupados = new Set(checkins.filter((c) => !c.closed_at).map((c) => c.equipment_code));
      return equipos.filter((e) => !ocupados.has(e.identifier)).map(aEquipo);
    },
    checkins: async () => (await http<CheckInApi[]>("GET", "/inspections/checkins/")).map(aCheckIn),
    iniciarCheckin: async (codigo, horometroInicial) => aCheckIn(await http<CheckInApi>(
      "POST",
      "/inspections/checkins/",
      { equipment: codigo, ...(horometroInicial === null ? {} : { hour_meter_start: horometroInicial }) },
      { equipment: "equipo", hour_meter_start: "horometroInicial" },
    )),
    cerrarCheckin: async (id, horometroFinal, observacionGeneral) => aCheckIn(await http<CheckInApi>(
      "POST",
      `/inspections/checkins/${id}/close/`,
      { ...(horometroFinal === null ? {} : { hour_meter_end: horometroFinal }), ...(observacionGeneral !== undefined ? { general_notes: observacionGeneral } : {}) },
      { hour_meter_end: "horometroFinal", general_notes: "observacionGeneral" },
    )),
    equipo: async (codigo) => aEquipo(await http<EquipoApi>("GET", `/catalog/equipments/${encodeURIComponent(codigo)}/`)),
    async listaParaEquipo(codigo) {
      const equipo = await http<EquipoApi>("GET", `/catalog/equipments/${encodeURIComponent(codigo)}/`);
      const listas = await http<ListaApi[]>(
        "GET",
        `/catalog/checklists/?equipment_types=${equipo.equipment_type}&is_active=true`,
      );
      const lista = listas.find((l) => l.equipment_types_detail.some((t) => t.id === equipo.equipment_type));
      if (!lista) throw new ApiError(404, { detail: ["Este equipo no tiene una lista de inspección activa."] });
      return {
        id: lista.identifier,
        nombre: lista.name,
        version: lista.version,
        secciones: lista.sections.map((s) => ({
          titulo: s.title,
          items: s.items.map((i) => ({ id: i.identifier, texto: i.text, critico: i.is_critical })),
        })),
      };
    },
    async inspeccionParaCheckin(checkin) {
      const registros = await http<InspeccionApi[]>(
        "GET",
        `/inspections/records/?equipment=${encodeURIComponent(checkin.equipo)}`,
      );
      const registro = registros.find((r) => r.checkin === checkin.id);
      return registro ? {
        id: registro.id,
        resultadoGlobal: registro.global_result,
        esCritica: registro.es_critica,
      } : null;
    },
    async completarInspeccionAsistida(id) {
      const inspeccion = await http<InspeccionApi>("POST", `/inspections/records/${id}/complete/`);
      return { id: inspeccion.id, resultadoGlobal: inspeccion.global_result, esCritica: inspeccion.es_critica };
    },
    detalleInspeccion: (id) => http("GET", `/inspections/records/${id}/`),
    async iniciarInspeccionProgresiva(datos) {
      const inspeccion = await http<InspeccionApi>("POST", "/inspections/records/", {
        equipment: datos.equipo,
        checklist: datos.lista,
        checkin: datos.checkin,
        status: "in_progress",
        responses: [],
      }, { equipment: "equipo", checklist: "lista", checkin: "checkin" });
      return { id: inspeccion.id, resultadoGlobal: inspeccion.global_result, esCritica: inspeccion.es_critica };
    },
    async guardarRespuestaInspeccion(id, respuesta) {
      await http("POST", `/inspections/records/${id}/responses/`, {
        item: respuesta.item,
        result: respuesta.resultado,
        notes: respuesta.observacion,
      }, { item: "ítem", result: "respuesta", notes: "observación" });
    },
    async registrarInspeccion(datos) {
      const inspeccion = await http<InspeccionApi>("POST", "/inspections/records/", {
        equipment: datos.equipo,
        checklist: datos.lista,
        checkin: datos.checkin,
        general_notes: datos.observacionGeneral,
        ...(datos.pendiente ? { status: "in_progress" } : {}),
        responses: datos.respuestas.map((r) => ({ item: r.item, result: r.resultado, notes: r.observacion })),
      }, { equipment: "equipo", checklist: "lista", checkin: "checkin", responses: "respuestas", general_notes: "observacionGeneral" });
      return { id: inspeccion.id, resultadoGlobal: inspeccion.global_result, esCritica: inspeccion.es_critica };
    },
    registrarNovedad: async (datos) => aRegistro(await http<RegistroApi>("POST", "/news/", {
      equipment: datos.equipo,
      tipo: datos.tipo,
      description: datos.descripcion,
      general_notes: datos.observacion,
    }, { equipment: "equipo", tipo: "tipo", description: "descripcion", general_notes: "observacion" })),
    registrarIncidente: async (datos) => aRegistro(await http<RegistroApi>("POST", "/incidents/", {
      equipment: datos.equipo,
      occurred_at: datos.ocurridoEn,
      description: datos.descripcion,
      severidad: datos.severidad,
    }, { equipment: "equipo", occurred_at: "ocurridoEn", description: "descripcion", severidad: "severidad", severity: "severidad" })),
    async subirEvidencia(tipo, idRegistro, archivo) {
      const cuerpo = new FormData();
      cuerpo.append("record_type", tipo);
      cuerpo.append("record_id", String(idRegistro));
      cuerpo.append("file", archivo);
      return aEvidencia(await http<EvidenciaApi>(
        "POST",
        tipo === "inspection" ? "/inspections/evidence/" : "/evidence/",
        cuerpo,
        { file: "archivo", record_id: "registro" },
      ));
    },
  },
};

export const api: Api = usaDatosDePrueba ? mockApi : httpApi;
