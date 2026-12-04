// Servicio del módulo Jefe de Taller.
//
// Las vistas del taller solo llaman a `taller.*`, nunca a fetch ni a datos directos.
// Hoy `taller` es una implementación local en memoria (no hace peticiones HTTP):
// aplica las mismas reglas de las HU-16 a HU-24 y los cambios se pierden al
// recargar la página.
//
// Para conectarlo al backend basta con escribir otra implementación de `TallerApi`
// (como `httpApi` en api.ts) y exportarla en lugar de `tallerLocal`. Equivalencias:
//   novedades.listar        → GET  /api/news/?equipo=&estado=&fecha_desde=&fecha_hasta=
//   novedades.evaluar/descartar → pendiente en el backend (HU-17)
//   mantenimientos.listar   → GET  /api/maintenance/?equipment=&status=&priority=&maintenance_type=
//   mantenimientos.crear    → POST /api/maintenance/
//   reprogramar             → POST /api/maintenance/{id}/reschedule/
//   asignar                 → PUT  /api/maintenance/{id}/assign/
//   cambiarEstado           → POST /api/maintenance/{id}/status/
//   finalizar               → POST /api/maintenance/{id}/finish/
//   actividades / materiales → /api/maintenance/activities/ y /api/maintenance/materials/
//   subirEvidencia          → POST /api/evidence/ (record_type = "maintenance")
//   historialEquipo         → GET  /api/maintenance/equipment/{codigo}/history/
//   responsables.listar     → pendiente: el Jefe de Taller no tiene acceso a /api/accounts/users/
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
      n.evaluacion = { descartada: false, tipoMantenimiento, descripcion: texto(descripcion, "descripcion", "Describe la evaluación."), evaluadoPor: usuarioActual, evaluadoEn: ahora() };
      n.estado = "Evaluada";
      return esperar(n);
    },
    async descartar(id, justificacion) {
      const n = novedad(id);
      if (n.estado !== "Reportada") throw error("detail", "Solo se pueden descartar novedades reportadas.");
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
        if (origen.estado === "Descartada" || origen.estado === "Atendida") throw error("novedadId", "La novedad ya está cerrada.");
        if (origen.mantenimientoId !== null && !cerrado(mantenimiento(origen.mantenimientoId))) throw error("novedadId", "La novedad ya tiene un mantenimiento abierto.");
      }
      const fecha = ahora();
      const m: Mantenimiento = {
        id: ++siguiente, equipo: d.equipo, tipoEquipo: equipo.tipo, tipo: d.tipo, fechaProgramada: d.fechaProgramada, prioridad: d.prioridad, estado: "Programado",
        descripcion: d.descripcion.trim(), novedadId: d.novedadId, responsables: [], creadoPor: usuarioActual, creadoEn: fecha,
        actividades: [], materiales: [], detalles: "", evidencias: [], historialEstados: [{ de: null, a: "Programado", fecha, usuario: usuarioActual, motivo: "" }],
        reprogramaciones: [], asignaciones: [], motivoCancelacion: "", observacionesFinales: "", finalizadoEn: null, finalizadoPor: null, equipoFueraDeServicio: false,
      };
      db.mantenimientos.push(m);
      if (origen) origen.mantenimientoId = m.id;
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
        // Supuesto pendiente de confirmar con el backend: si se cancela en ejecución, el equipo vuelve a estar disponible.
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

/** Puerta única del módulo de taller. Cambiar por la implementación HTTP al integrar. */
export const taller: TallerApi = tallerLocal;
