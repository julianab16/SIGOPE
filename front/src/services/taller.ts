// Las vistas del taller usan una sola interfaz. Con VITE_API_URL activo, sus
// operaciones persisten en Django; sin URL configurada, usan datos de prueba.
import type {
  ActividadMantenimiento,
  DatosMantenimiento,
  EstadoEquipo,
  EstadoMantenimiento,
  Equipo,
  Evidencia,
  FiltrosHistorial,
  FiltrosMantenimientos,
  FiltrosNovedades,
  Mantenimiento,
  MaterialMantenimiento,
  NovedadTaller,
  Responsable,
  TipoMantenimiento,
} from "../types";
import { ApiError } from "./ApiError";
import { api, solicitarApi, urlApi, usaDatosDePrueba } from "./api";
import * as datos from "./tallerDatos";

export type TallerApi = {
  equipos: { listar(): Promise<Equipo[]> };
  responsables: { listar(): Promise<Responsable[]> };
  novedades: {
    listar(filtros?: FiltrosNovedades): Promise<NovedadTaller[]>;
    obtener(id: number): Promise<NovedadTaller>;
    /** HU-17: registra la evaluación y la novedad pasa a "Evaluada". */
    evaluar(id: number, datos: { tipoMantenimiento: TipoMantenimiento; descripcion: string }): Promise<NovedadTaller>;
    /** HU-17 CA3: descartar exige justificación. */
    descartar(id: number, justificacion: string): Promise<NovedadTaller>;
  };
  mantenimientos: {
    listar(filtros?: FiltrosMantenimientos): Promise<Mantenimiento[]>;
    obtener(id: number): Promise<Mantenimiento>;
    crear(datos: DatosMantenimiento): Promise<Mantenimiento>;
    reprogramar(id: number, fecha: string, motivo: string): Promise<Mantenimiento>;
    asignar(id: number, responsableIds: number[]): Promise<Mantenimiento>;
    cambiarEstado(id: number, estado: Extract<EstadoMantenimiento, "En ejecución" | "Cancelado">, motivo?: string): Promise<Mantenimiento>;
    guardarDetalles(id: number, detalles: string): Promise<Mantenimiento>;
    agregarActividad(id: number, datos: Omit<ActividadMantenimiento, "id">): Promise<Mantenimiento>;
    actualizarActividad(id: number, actividadId: number, datos: Omit<ActividadMantenimiento, "id">): Promise<Mantenimiento>;
    eliminarActividad(id: number, actividadId: number): Promise<Mantenimiento>;
    agregarMaterial(id: number, datos: Omit<MaterialMantenimiento, "id">): Promise<Mantenimiento>;
    actualizarMaterial(id: number, materialId: number, datos: Omit<MaterialMantenimiento, "id">): Promise<Mantenimiento>;
    eliminarMaterial(id: number, materialId: number): Promise<Mantenimiento>;
    subirEvidencia(id: number, archivo: File): Promise<Evidencia>;
    finalizar(id: number, datos: { observaciones: string; fueraDeServicio: boolean }): Promise<Mantenimiento>;
    historialEquipo(codigo: string, filtros?: FiltrosHistorial): Promise<Mantenimiento[]>;
  };
};

// ---------------------------------------------------------------------------
// Implementación local (en memoria)
// ---------------------------------------------------------------------------

const db = structuredClone({ novedades: datos.novedades, mantenimientos: datos.mantenimientos, equipos: datos.equipos, responsables: datos.responsables });
let usuarioActual = "Jefe de Taller";
let siguiente = 1000;

/** El panel indica el usuario de la sesión para firmar los cambios. */
export function fijarUsuarioActual(nombre: string) { usuarioActual = nombre; }

const esperar = <T,>(valor: T): Promise<T> => new Promise((ok) => setTimeout(() => ok(structuredClone(valor)), 180));
const ahora = () => new Date().toISOString();
const error = (campo: string, texto: string) => new ApiError(400, { [campo]: [texto] });
const ORDEN_PRIORIDAD = { Alta: 0, Media: 1, Baja: 2 } as const;
const cerrado = (m: Mantenimiento) => m.estado === "Finalizado" || m.estado === "Cancelado";

function novedad(id: number) {
  const n = db.novedades.find((x) => x.id === id);
  if (!n) throw new ApiError(404, { detail: ["La novedad no existe."] });
  return n;
}
function mantenimiento(id: number) {
  const m = db.mantenimientos.find((x) => x.id === id);
  if (!m) throw new ApiError(404, { detail: ["El mantenimiento no existe."] });
  return m;
}
function abierto(id: number) {
  const m = mantenimiento(id);
  if (cerrado(m)) throw error("detail", "El mantenimiento está cerrado y no admite modificaciones.");
  return m;
}
function estadoEquipo(codigo: string, estado: EstadoEquipo) {
  const e = db.equipos.find((x) => x.codigo === codigo);
  if (e) { e.estado = estado; e.modificado = `${usuarioActual} · ${new Date().toLocaleString("es-CO")}`; }
}
function texto(valor: string, campo: string, mensaje: string) {
  const t = valor.trim();
  if (!t) throw error(campo, mensaje);
  return t;
}
const enRango = (fecha: string, desde?: string, hasta?: string) => (!desde || fecha.slice(0, 10) >= desde) && (!hasta || fecha.slice(0, 10) <= hasta);
/** Mantenimiento programado o en ejecución que ya atiende la novedad, si existe. */
const abiertoDeNovedad = (novedadId: number) => db.mantenimientos.find((m) => m.novedadId === novedadId && !cerrado(m)) ?? null;
/** Fecha de hoy (YYYY-MM-DD) en la hora local, como hace el backend con la hora de Colombia. */
function hoyLocal() {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 10);
}
function nuevoMantenimiento(d: DatosMantenimiento, tipoEquipo: string): Mantenimiento {
  const fecha = ahora();
  const m: Mantenimiento = {
    id: ++siguiente, equipo: d.equipo, tipoEquipo, tipo: d.tipo, fechaProgramada: d.fechaProgramada, prioridad: d.prioridad, estado: "Programado",
    descripcion: d.descripcion.trim(), novedadId: d.novedadId, responsables: [], creadoPor: usuarioActual, creadoEn: fecha,
    actividades: [], materiales: [], detalles: "", evidencias: [], historialEstados: [{ de: null, a: "Programado", fecha, usuario: usuarioActual, motivo: "" }],
    reprogramaciones: [], asignaciones: [], motivoCancelacion: "", observacionesFinales: "", finalizadoEn: null, finalizadoPor: null, equipoFueraDeServicio: false,
  };
  db.mantenimientos.push(m);
  return m;
}
function validarRango(desde?: string, hasta?: string) {
  if (desde && hasta && desde > hasta) throw error("desde", "La fecha inicial no puede ser posterior a la final.");
}

export const tallerLocal: TallerApi = {
  equipos: { listar: async () => esperar(db.equipos) },
  responsables: { listar: async () => esperar(db.responsables.filter((r) => r.activo).map(({ activo: _activo, ...r }) => r)) },

  novedades: {
    async listar(f = {}) {
      validarRango(f.desde, f.hasta);
      const lista = db.novedades
        .filter((n) => (!f.equipo || n.equipo === f.equipo) && (!f.estado || n.estado === f.estado) && enRango(n.reportadoEn, f.desde, f.hasta))
        .sort((a, b) => b.reportadoEn.localeCompare(a.reportadoEn));
      return esperar(lista);
    },
    obtener: async (id) => esperar(novedad(id)),
    async evaluar(id, { tipoMantenimiento, descripcion }) {
      const n = novedad(id);
      if (n.estado !== "Reportada") throw error("detail", "Solo se pueden evaluar novedades reportadas.");
      const evaluacion = texto(descripcion, "descripcion", "Describe la evaluación.");
      // Igual que el backend: evaluar programa el mantenimiento (hoy, prioridad Alta),
      // o reutiliza el que la novedad ya tenga abierto.
      const tipoEquipo = db.equipos.find((e) => e.codigo === n.equipo)?.tipo ?? n.tipoEquipo;
      const m = abiertoDeNovedad(n.id)
        ?? nuevoMantenimiento({ equipo: n.equipo, tipo: tipoMantenimiento, fechaProgramada: hoyLocal(), prioridad: "Alta", descripcion: evaluacion, novedadId: n.id }, tipoEquipo);
      n.evaluacion = { descartada: false, tipoMantenimiento, descripcion: evaluacion, evaluadoPor: usuarioActual, evaluadoEn: ahora() };
      n.estado = "Evaluada";
      n.mantenimientoId = m.id;
      return esperar(n);
    },
    async descartar(id, justificacion) {
      const n = novedad(id);
      if (n.estado !== "Reportada") throw error("detail", "Solo se pueden descartar novedades reportadas.");
      const abiertoActual = abiertoDeNovedad(n.id);
      if (abiertoActual) throw error("decision", `La novedad tiene el mantenimiento #${abiertoActual.id} abierto. Cancélalo antes de descartarla.`);
      n.evaluacion = { descartada: true, tipoMantenimiento: null, descripcion: texto(justificacion, "justificacion", "La justificación es obligatoria para descartar."), evaluadoPor: usuarioActual, evaluadoEn: ahora() };
      n.estado = "Descartada";
      return esperar(n);
    },
  },

  mantenimientos: {
    async listar(f = {}) {
      const lista = db.mantenimientos
        .filter((m) => (!f.equipo || m.equipo === f.equipo) && (!f.estado || m.estado === f.estado) && (!f.prioridad || m.prioridad === f.prioridad) && (!f.tipo || m.tipo === f.tipo))
        .sort((a, b) => ORDEN_PRIORIDAD[a.prioridad] - ORDEN_PRIORIDAD[b.prioridad] || a.fechaProgramada.localeCompare(b.fechaProgramada));
      return esperar(lista);
    },
    obtener: async (id) => esperar(mantenimiento(id)),
    async crear(d) {
      const equipo = db.equipos.find((e) => e.codigo === d.equipo);
      if (!equipo) throw error("equipo", "Elige un equipo.");
      if (!d.fechaProgramada) throw error("fechaProgramada", "Elige la fecha programada.");
      let origen = null;
      if (d.novedadId !== null) {
        origen = novedad(d.novedadId);
        if (origen.equipo !== d.equipo) throw error("novedadId", "La novedad debe corresponder al mismo equipo.");
        if (origen.evaluacion?.descartada) throw error("novedadId", "La novedad fue descartada y no admite mantenimientos.");
        const existente = abiertoDeNovedad(origen.id);
        if (existente) throw error("novedadId", `La novedad ya tiene el mantenimiento #${existente.id} abierto.`);
      }
      const m = nuevoMantenimiento(d, equipo.tipo);
      if (origen) {
        origen.mantenimientoId = m.id;
        // Programar desde la novedad equivale a evaluarla (queda "Evaluada").
        origen.evaluacion ??= { descartada: false, tipoMantenimiento: d.tipo, descripcion: m.descripcion || `Mantenimiento #${m.id} programado.`, evaluadoPor: usuarioActual, evaluadoEn: ahora() };
        if (origen.estado === "Reportada") origen.estado = "Evaluada";
      }
      return esperar(m);
    },
    async reprogramar(id, fecha, motivo) {
      const m = abierto(id);
      if (!fecha) throw error("fecha", "Elige la nueva fecha.");
      if (fecha === m.fechaProgramada) throw error("fecha", "La nueva fecha debe ser diferente.");
      const razon = texto(motivo, "motivo", "El motivo de reprogramación es obligatorio.");
      m.reprogramaciones.push({ fechaAnterior: m.fechaProgramada, fechaNueva: fecha, motivo: razon, usuario: usuarioActual, fecha: ahora() });
      m.fechaProgramada = fecha;
      return esperar(m);
    },
    async asignar(id, ids) {
      const m = abierto(id);
      if (!ids.length) throw error("responsables", "Elige al menos un responsable.");
      if (new Set(ids).size !== ids.length) throw error("responsables", "No repitas responsables.");
      const elegidos = ids.map((x) => db.responsables.find((r) => r.id === x && r.activo));
      if (elegidos.some((x) => !x)) throw error("responsables", "Todos los responsables deben existir y estar activos.");
      m.responsables = elegidos.map((x) => ({ id: x!.id, nombre: x!.nombre, rol: x!.rol }));
      m.asignaciones.push({ responsables: m.responsables.map((x) => x.nombre), usuario: usuarioActual, fecha: ahora() });
      return esperar(m);
    },
    async cambiarEstado(id, estado, motivo = "") {
      const m = abierto(id);
      const permitidas: Record<string, EstadoMantenimiento[]> = { Programado: ["En ejecución", "Cancelado"], "En ejecución": ["Cancelado"] };
      if (!permitidas[m.estado]?.includes(estado)) throw error("estado", "Transición no permitida.");
      if (estado === "En ejecución" && !m.responsables.length) throw error("estado", "Asigna al menos un responsable activo antes de iniciar.");
      const razon = estado === "Cancelado" ? texto(motivo, "motivo", "El motivo de cancelación es obligatorio.") : motivo.trim();
      const anterior = m.estado;
      m.historialEstados.push({ de: anterior, a: estado, fecha: ahora(), usuario: usuarioActual, motivo: razon });
      m.estado = estado;
      if (estado === "En ejecución") estadoEquipo(m.equipo, "En mantenimiento");
      if (estado === "Cancelado") {
        m.motivoCancelacion = razon;
        // Igual que el backend: si se cancela en ejecución, el equipo vuelve a estar disponible.
        if (anterior === "En ejecución") estadoEquipo(m.equipo, "Disponible");
      }
      return esperar(m);
    },
    async guardarDetalles(id, detalles) {
      const m = abierto(id);
      m.detalles = detalles.trim();
      return esperar(m);
    },
    async agregarActividad(id, a) {
      const m = abierto(id);
      if (!a.fecha) throw error("fecha", "Elige la fecha de la actividad.");
      m.actividades.push({ id: ++siguiente, descripcion: texto(a.descripcion, "descripcion", "La descripción es obligatoria."), fecha: a.fecha });
      m.actividades.sort((x, y) => x.fecha.localeCompare(y.fecha) || x.id - y.id);
      return esperar(m);
    },
    async actualizarActividad(id, actividadId, a) {
      const m = abierto(id);
      const actual = m.actividades.find((x) => x.id === actividadId);
      if (!actual) throw new ApiError(404, { detail: ["La actividad no existe."] });
      if (!a.fecha) throw error("fecha", "Elige la fecha de la actividad.");
      actual.descripcion = texto(a.descripcion, "descripcion", "La descripción es obligatoria.");
      actual.fecha = a.fecha;
      m.actividades.sort((x, y) => x.fecha.localeCompare(y.fecha) || x.id - y.id);
      return esperar(m);
    },
    async eliminarActividad(id, actividadId) {
      const m = abierto(id);
      m.actividades = m.actividades.filter((x) => x.id !== actividadId);
      return esperar(m);
    },
    async agregarMaterial(id, d) {
      const m = abierto(id);
      if (!(d.cantidad > 0)) throw error("cantidad", "La cantidad debe ser positiva.");
      m.materiales.push({ id: ++siguiente, descripcion: texto(d.descripcion, "descripcion", "La descripción es obligatoria."), cantidad: d.cantidad });
      return esperar(m);
    },
    async actualizarMaterial(id, materialId, d) {
      const m = abierto(id);
      const actual = m.materiales.find((x) => x.id === materialId);
      if (!actual) throw new ApiError(404, { detail: ["El material no existe."] });
      if (!(d.cantidad > 0)) throw error("cantidad", "La cantidad debe ser positiva.");
      actual.descripcion = texto(d.descripcion, "descripcion", "La descripción es obligatoria.");
      actual.cantidad = d.cantidad;
      return esperar(m);
    },
    async eliminarMaterial(id, materialId) {
      const m = abierto(id);
      m.materiales = m.materiales.filter((x) => x.id !== materialId);
      return esperar(m);
    },
    async subirEvidencia(id, archivo) {
      const m = abierto(id);
      if (m.evidencias.length >= 5) throw error("archivo", "Un registro puede tener máximo 5 archivos.");
      // El archivo queda solo en el navegador.
      const e: Evidencia = { id: ++siguiente, nombre: archivo.name, url: URL.createObjectURL(archivo), subidoPor: usuarioActual, subidoEn: ahora() };
      m.evidencias.push(e);
      return esperar(e);
    },
    async finalizar(id, { observaciones, fueraDeServicio }) {
      const m = abierto(id);
      if (m.estado !== "En ejecución") throw error("estado", "Solo se puede finalizar un mantenimiento en ejecución.");
      if (!m.actividades.length) throw error("actividades", "Registra al menos una actividad antes de finalizar.");
      const fecha = ahora();
      m.historialEstados.push({ de: m.estado, a: "Finalizado", fecha, usuario: usuarioActual, motivo: observaciones.trim() });
      m.estado = "Finalizado";
      m.observacionesFinales = observaciones.trim();
      m.finalizadoEn = fecha;
      m.finalizadoPor = usuarioActual;
      m.equipoFueraDeServicio = fueraDeServicio;
      estadoEquipo(m.equipo, fueraDeServicio ? "Fuera de servicio" : "Disponible");
      if (m.novedadId !== null) novedad(m.novedadId).estado = "Atendida";
      return esperar(m);
    },
    async historialEquipo(codigo, f = {}) {
      if (!db.equipos.some((e) => e.codigo === codigo)) throw new ApiError(404, { detail: ["El equipo no existe."] });
      validarRango(f.desde, f.hasta);
      const lista = db.mantenimientos
        .filter((m) => m.equipo === codigo && enRango(m.fechaProgramada, f.desde, f.hasta) && (!f.tipo || m.tipo === f.tipo))
        .sort((a, b) => b.fechaProgramada.localeCompare(a.fechaProgramada) || b.creadoEn.localeCompare(a.creadoEn));
      return esperar(lista);
    },
  },
};

type NovedadApi = {
  id: number;
  equipment_code: string;
  equipment_type_name: string;
  type: NovedadTaller["tipo"];
  type_display: string;
  description: string;
  notes: string;
  reported_at: string;
  operator_name: string;
  status: string;
  originated_from_critical_item: boolean;
  critical_items: { name: string }[];
  evidences: { id: number; file: string | null; uploaded_by: string; uploaded_at: string }[];
  evaluation: {
    decision: "evaluar" | "descartar";
    maintenance_type: string;
    justification: string;
    evaluated_by_name: string;
    evaluated_at: string;
  } | null;
  maintenance_id: number | null;
};

type MantenimientoApi = {
  id: number;
  equipment: string;
  equipment_code: string;
  equipment_type_name: string;
  equipment_status: string;
  maintenance_type: string;
  scheduled_date: string;
  description: string;
  details: string;
  priority: string;
  status: string;
  responsible_users: number[];
  responsible_users_detail: { id: number; name: string; role: string }[];
  created_by_name: string;
  created_at: string;
  novedad: number | null;
  cancellation_reason: string;
  final_observations: string;
  finished_at: string | null;
  finished_by_name: string | null;
  activities: { id: number; description: string; performed_on: string }[];
  materials: { id: number; description: string; quantity: string | number }[];
  status_history: {
    previous_status: string | null;
    new_status: string;
    changed_at: string;
    changed_by_name: string;
    reason: string;
  }[];
  assignments: {
    user: number;
    responsible_name: string;
    assigned_by_name: string;
    assigned_at: string;
    active: boolean;
  }[];
  reschedules: {
    previous_date: string;
    new_date: string;
    reason: string;
    changed_by_name: string;
    changed_at: string;
  }[];
  evidences: {
    id: number;
    url: string;
    uploaded_by_name: string;
    uploaded_at: string;
  }[];
};

const TIPO_MANTENIMIENTO_API: Record<TipoMantenimiento, string> = {
  Preventivo: "preventivo",
  Correctivo: "correctivo",
};
const PRIORIDAD_API = { Alta: "alta", Media: "media", Baja: "baja" } as const;
const ESTADO_MANTENIMIENTO_API: Record<EstadoMantenimiento, string> = {
  Programado: "programado",
  "En ejecución": "en_ejecucion",
  Finalizado: "finalizado",
  Cancelado: "cancelado",
};
function valorApi<T extends string>(mapa: Record<string, T>, valor: string, campo: string): T {
  const resultado = mapa[valor];
  if (!resultado) throw new Error(`El backend devolvió un valor no reconocido para ${campo}: ${valor}`);
  return resultado;
}

function aNovedad(n: NovedadApi): NovedadTaller {
  const evaluacion = n.evaluation;
  // El orden importa: una novedad evaluada pasa a "resolved" cuando su mantenimiento
  // finaliza (HU-23 CA4) y desde ese momento debe verse como Atendida.
  const estado: NovedadTaller["estado"] = evaluacion?.decision === "descartar"
    ? "Descartada"
    : n.status === "resolved" || n.status === "closed"
      ? "Atendida"
      : evaluacion || n.status === "in_review"
        ? "Evaluada"
        : "Reportada";
  return {
    id: n.id,
    equipo: n.equipment_code,
    tipoEquipo: n.equipment_type_name,
    tipo: n.type,
    tipoNombre: n.type_display,
    descripcion: n.description,
    observacion: n.notes,
    reportadoPor: n.operator_name,
    reportadoEn: n.reported_at,
    estado,
    itemCritico: n.critical_items.map((item) => item.name).join(", ") || (n.originated_from_critical_item ? "Ítem crítico" : null),
    evidencias: n.evidences.filter((e) => e.file).map((e) => ({
      id: e.id,
      nombre: e.file!.split("/").pop() ?? "Evidencia",
      url: urlApi(e.file!),
      subidoPor: e.uploaded_by,
      subidoEn: e.uploaded_at,
    })),
    evaluacion: evaluacion ? {
      descartada: evaluacion.decision === "descartar",
      tipoMantenimiento: evaluacion.maintenance_type
        ? valorApi(Object.fromEntries(Object.entries(TIPO_MANTENIMIENTO_API).map(([label, code]) => [code, label])) as Record<string, TipoMantenimiento>, evaluacion.maintenance_type, "tipo de mantenimiento")
        : null,
      descripcion: evaluacion.justification,
      evaluadoPor: evaluacion.evaluated_by_name,
      evaluadoEn: evaluacion.evaluated_at,
    } : null,
    mantenimientoId: n.maintenance_id,
  };
}

const ESTADO_MANTENIMIENTO_FRONT = Object.fromEntries(
  Object.entries(ESTADO_MANTENIMIENTO_API).map(([label, code]) => [code, label]),
) as Record<string, EstadoMantenimiento>;
const TIPO_MANTENIMIENTO_FRONT = Object.fromEntries(
  Object.entries(TIPO_MANTENIMIENTO_API).map(([label, code]) => [code, label]),
) as Record<string, TipoMantenimiento>;
const PRIORIDAD_FRONT = Object.fromEntries(
  Object.entries(PRIORIDAD_API).map(([label, code]) => [code, label]),
) as Record<string, Mantenimiento["prioridad"]>;

const CAMPOS_MANTENIMIENTO = {
  equipment: "equipo",
  maintenance_type: "tipo",
  scheduled_date: "fechaProgramada",
  priority: "prioridad",
  novedad: "novedadId",
  responsible_ids: "responsables",
  reason: "motivo",
  status: "estado",
  description: "descripcion",
  details: "detalles",
  performed_on: "fecha",
  quantity: "cantidad",
  final_observations: "observaciones",
  out_of_service: "fueraDeServicio",
  date_from: "desde",
  date_to: "hasta",
};

function aMantenimiento(m: MantenimientoApi): Mantenimiento {
  const grupos = new Map<string, { responsables: string[]; usuario: string; fecha: string }>();
  for (const asignacion of m.assignments) {
    const clave = `${asignacion.assigned_at}|${asignacion.assigned_by_name}`;
    const grupo = grupos.get(clave) ?? {
      responsables: [],
      usuario: asignacion.assigned_by_name,
      fecha: asignacion.assigned_at,
    };
    grupo.responsables.push(asignacion.responsible_name);
    grupos.set(clave, grupo);
  }
  return {
    id: m.id,
    equipo: m.equipment_code,
    tipoEquipo: m.equipment_type_name,
    tipo: valorApi(TIPO_MANTENIMIENTO_FRONT, m.maintenance_type, "tipo de mantenimiento"),
    fechaProgramada: m.scheduled_date,
    prioridad: valorApi(PRIORIDAD_FRONT, m.priority, "prioridad"),
    estado: valorApi(ESTADO_MANTENIMIENTO_FRONT, m.status, "estado de mantenimiento"),
    descripcion: m.description,
    novedadId: m.novedad,
    responsables: m.responsible_users_detail.map((r) => ({ id: r.id, nombre: r.name, rol: r.role })),
    creadoPor: m.created_by_name,
    creadoEn: m.created_at,
    actividades: m.activities.map((a) => ({ id: a.id, descripcion: a.description, fecha: a.performed_on })),
    materiales: m.materials.map((x) => {
      const cantidad = Number(x.quantity);
      if (!Number.isFinite(cantidad)) throw new Error(`Cantidad inválida en el material ${x.id}.`);
      return { id: x.id, descripcion: x.description, cantidad };
    }),
    detalles: m.details,
    evidencias: m.evidences.map((e) => ({
      id: e.id,
      nombre: e.url.split("/").pop() ?? "Evidencia",
      url: urlApi(e.url),
      subidoPor: e.uploaded_by_name,
      subidoEn: e.uploaded_at,
    })),
    historialEstados: [
      // El backend solo registra los cambios de estado; la creación se arma con
      // quién y cuándo se programó, para que la línea de tiempo empiece ahí.
      { de: null, a: "Programado", fecha: m.created_at, usuario: m.created_by_name, motivo: "" },
      ...m.status_history.map((h) => ({
        de: h.previous_status ? valorApi(ESTADO_MANTENIMIENTO_FRONT, h.previous_status, "estado anterior") : null,
        a: valorApi(ESTADO_MANTENIMIENTO_FRONT, h.new_status, "estado nuevo"),
        fecha: h.changed_at,
        usuario: h.changed_by_name,
        motivo: h.reason,
      })),
    ],
    reprogramaciones: m.reschedules.map((r) => ({
      fechaAnterior: r.previous_date,
      fechaNueva: r.new_date,
      motivo: r.reason,
      usuario: r.changed_by_name,
      fecha: r.changed_at,
    })),
    asignaciones: [...grupos.values()],
    motivoCancelacion: m.cancellation_reason,
    observacionesFinales: m.final_observations,
    finalizadoEn: m.finished_at,
    finalizadoPor: m.finished_by_name,
    equipoFueraDeServicio: m.equipment_status === "no_usable",
  };
}

async function obtenerMantenimiento(id: number) {
  return aMantenimiento(await solicitarApi<MantenimientoApi>("GET", `/maintenance/${id}/`));
}

const tallerHttp: TallerApi = {
  equipos: { listar: () => api.equipos.listar() },
  responsables: {
    async listar() {
      const responsables = await solicitarApi<{ id: number; name: string; role: string }[]>("GET", "/maintenance/responsibles/");
      return responsables.map((r) => ({ id: r.id, nombre: r.name, rol: r.role }));
    },
  },
  novedades: {
    async listar(f = {}) {
      const params = new URLSearchParams();
      if (f.equipo) params.set("equipo", f.equipo);
      if (f.estado) {
        const estadoApi = { Reportada: "reported", Evaluada: "evaluada", Descartada: "descartada", Atendida: "resolved" } as const;
        params.set("estado", estadoApi[f.estado]);
      }
      if (f.desde) params.set("fecha_desde", f.desde);
      if (f.hasta) params.set("fecha_hasta", f.hasta);
      const query = params.toString();
      const novedades = (await solicitarApi<NovedadApi[]>("GET", `/suite/workshop/news/${query ? `?${query}` : ""}`)).map(aNovedad);
      // El backend filtra "evaluada" por la decisión, sin excluir las que ya se atendieron.
      return f.estado ? novedades.filter((n) => n.estado === f.estado) : novedades;
    },
    async obtener(id) {
      return aNovedad(await solicitarApi<NovedadApi>("GET", `/suite/workshop/news/${id}/`));
    },
    async evaluar(id, { tipoMantenimiento, descripcion }) {
      await solicitarApi("POST", `/suite/workshop/news/${id}/evaluate/`, {
        decision: "evaluar",
        maintenance_type: TIPO_MANTENIMIENTO_API[tipoMantenimiento],
        justification: descripcion,
      }, { maintenance_type: "tipoMantenimiento", justification: "descripcion" });
      return this.obtener(id);
    },
    async descartar(id, justificacion) {
      await solicitarApi("POST", `/suite/workshop/news/${id}/evaluate/`, {
        decision: "descartar",
        justification: justificacion,
      }, { justification: "justificacion" });
      return this.obtener(id);
    },
  },
  mantenimientos: {
    async listar(f = {}) {
      const params = new URLSearchParams();
      if (f.equipo) params.set("equipment", f.equipo);
      if (f.estado) params.set("status", ESTADO_MANTENIMIENTO_API[f.estado]);
      if (f.prioridad) params.set("priority", PRIORIDAD_API[f.prioridad]);
      if (f.tipo) params.set("maintenance_type", TIPO_MANTENIMIENTO_API[f.tipo]);
      const query = params.toString();
      const mantenimientos = await solicitarApi<MantenimientoApi[]>("GET", `/maintenance/${query ? `?${query}` : ""}`);
      return mantenimientos.map(aMantenimiento);
    },
    obtener: obtenerMantenimiento,
    async crear(d) {
      const creado = await solicitarApi<MantenimientoApi>("POST", "/maintenance/", {
        equipment: d.equipo,
        maintenance_type: TIPO_MANTENIMIENTO_API[d.tipo],
        scheduled_date: d.fechaProgramada,
        description: d.descripcion,
        priority: PRIORIDAD_API[d.prioridad],
        novedad: d.novedadId,
      }, CAMPOS_MANTENIMIENTO);
      return aMantenimiento(creado);
    },
    async reprogramar(id, fecha, motivo) {
      return aMantenimiento(await solicitarApi<MantenimientoApi>("POST", `/maintenance/${id}/reschedule/`, {
        scheduled_date: fecha,
        reason: motivo,
      }, CAMPOS_MANTENIMIENTO));
    },
    async asignar(id, responsableIds) {
      return aMantenimiento(await solicitarApi<MantenimientoApi>("PUT", `/maintenance/${id}/assign/`, {
        responsible_ids: responsableIds,
      }, CAMPOS_MANTENIMIENTO));
    },
    async cambiarEstado(id, estado, motivo = "") {
      return aMantenimiento(await solicitarApi<MantenimientoApi>("POST", `/maintenance/${id}/status/`, {
        status: ESTADO_MANTENIMIENTO_API[estado],
        reason: motivo,
      }, CAMPOS_MANTENIMIENTO));
    },
    async guardarDetalles(id, detalles) {
      const actualizado = await solicitarApi<MantenimientoApi>("PATCH", `/maintenance/${id}/`, { details: detalles }, CAMPOS_MANTENIMIENTO);
      return aMantenimiento(actualizado);
    },
    async agregarActividad(id, actividad) {
      await solicitarApi("POST", "/maintenance/activities/", {
        maintenance: id,
        description: actividad.descripcion,
        performed_on: actividad.fecha,
      }, CAMPOS_MANTENIMIENTO);
      return obtenerMantenimiento(id);
    },
    async actualizarActividad(id, actividadId, actividad) {
      await solicitarApi("PATCH", `/maintenance/activities/${actividadId}/`, {
        description: actividad.descripcion,
        performed_on: actividad.fecha,
      }, CAMPOS_MANTENIMIENTO);
      return obtenerMantenimiento(id);
    },
    async eliminarActividad(id, actividadId) {
      await solicitarApi("DELETE", `/maintenance/activities/${actividadId}/`);
      return obtenerMantenimiento(id);
    },
    async agregarMaterial(id, material) {
      await solicitarApi("POST", "/maintenance/materials/", {
        maintenance: id,
        description: material.descripcion,
        quantity: material.cantidad,
      }, CAMPOS_MANTENIMIENTO);
      return obtenerMantenimiento(id);
    },
    async actualizarMaterial(id, materialId, material) {
      await solicitarApi("PATCH", `/maintenance/materials/${materialId}/`, {
        description: material.descripcion,
        quantity: material.cantidad,
      }, CAMPOS_MANTENIMIENTO);
      return obtenerMantenimiento(id);
    },
    async eliminarMaterial(id, materialId) {
      await solicitarApi("DELETE", `/maintenance/materials/${materialId}/`);
      return obtenerMantenimiento(id);
    },
    async subirEvidencia(id, archivo) {
      const formulario = new FormData();
      formulario.append("record_type", "maintenance");
      formulario.append("record_id", String(id));
      formulario.append("file", archivo);
      const evidencia = await solicitarApi<{
        id: number;
        url: string;
        uploaded_by: number;
        uploaded_at: string;
      }>("POST", "/evidence/", formulario, { file: "archivo", record_id: "registro" });
      const mantenimiento = await obtenerMantenimiento(id);
      const guardada = mantenimiento.evidencias.find((item) => item.id === evidencia.id);
      if (!guardada) throw new Error("La evidencia se subió, pero no apareció al volver a consultar el mantenimiento.");
      return guardada;
    },
    async finalizar(id, datos) {
      return aMantenimiento(await solicitarApi<MantenimientoApi>("POST", `/maintenance/${id}/finish/`, {
        final_observations: datos.observaciones,
        out_of_service: datos.fueraDeServicio,
      }, CAMPOS_MANTENIMIENTO));
    },
    async historialEquipo(codigo, filtros = {}) {
      const params = new URLSearchParams();
      if (filtros.desde) params.set("date_from", filtros.desde);
      if (filtros.hasta) params.set("date_to", filtros.hasta);
      if (filtros.tipo) params.set("maintenance_type", TIPO_MANTENIMIENTO_API[filtros.tipo]);
      const query = params.toString();
      const mantenimientos = await solicitarApi<MantenimientoApi[]>(
        "GET",
        `/maintenance/equipment/${encodeURIComponent(codigo)}/history/${query ? `?${query}` : ""}`,
      );
      return mantenimientos.map(aMantenimiento);
    },
  },
};

/** El módulo mantiene la implementación local solo cuando el backend está deshabilitado. */
export const taller: TallerApi = usaDatosDePrueba ? tallerLocal : tallerHttp;
