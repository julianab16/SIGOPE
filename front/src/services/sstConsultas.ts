// Servicio local de consultas, estadísticas y reportes SST (HU-25, 26, 35, 37).
//
// Las vistas solo llaman a `consultasSST.*`. Hoy trabaja con los datos locales de
// sstDatos.ts (sin peticiones HTTP). Para integrarlo con el backend se escribe otra
// implementación de `ConsultasSSTApi`; equivalencias de referencia:
//   inspecciones → GET /api/inspections/records/ (filtros fecha_desde, fecha_hasta, equipo, operario, estado, severidad=critica)
//   novedades    → GET /api/news/        incidentes → GET /api/incidents/
//   estadisticas → GET /api/suite/statistics/sst/
//   reporte      → GET /api/suite/sst/reports/export/?formato=pdf|xlsx
import type { ConteoSST, FilaReporteSST, FiltrosRegistrosSST, IncidenteSST, InspeccionSST, NovedadSST, TipoRegistroSST } from "../types";
import { usaDatosDePrueba } from "./api";
import * as datos from "./sstDatos";

export type EstadisticasSST = {
  inspecciones: { total: number; criticas: number; porPeriodo: ConteoSST[]; porEquipo: ConteoSST[]; porResultado: ConteoSST[] };
  novedades: { total: number; porPeriodo: ConteoSST[]; porEquipo: ConteoSST[]; porTipo: ConteoSST[]; porEstado: ConteoSST[] };
  incidentes: { total: number; porPeriodo: ConteoSST[]; porEquipo: ConteoSST[]; porSeveridad: ConteoSST[]; porEstado: ConteoSST[] };
};

export type ConsultasSSTApi = {
  inspecciones(filtros?: FiltrosRegistrosSST): Promise<InspeccionSST[]>;
  novedades(filtros?: FiltrosRegistrosSST): Promise<NovedadSST[]>;
  incidentes(filtros?: FiltrosRegistrosSST): Promise<IncidenteSST[]>;
  estadisticas(filtros?: FiltrosRegistrosSST): Promise<EstadisticasSST>;
  /** Filas del reporte exportable (HU-37) según el tipo de registro y los filtros. */
  reporte(tipo: TipoRegistroSST | "Todos", filtros?: FiltrosRegistrosSST): Promise<FilaReporteSST[]>;
  /** Equipos y operarios que aparecen en los registros (para los filtros). */
  opciones(): Promise<{ equipos: string[]; operarios: string[]; tiposNovedad: string[] }>;
};

export const ESTADOS_INSPECCION_SST = ["En progreso", "Completada"] as const;
export const ESTADOS_NOVEDAD_SST = ["Reportada", "En revisión", "Atendida", "Cerrada"] as const;
export const ESTADOS_INCIDENTE_SST = ["Reportado", "En revisión", "En atención", "Resuelto", "Cerrado"] as const;
export const SEVERIDADES_SST = ["Leve", "Media", "Grave"] as const;

const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
/** "2026-11-12T…" → "nov 2026". */
export const nombrePeriodo = (clave: string) => `${MESES[Number(clave.slice(5, 7)) - 1]} ${clave.slice(0, 4)}`;

const esperar = <T,>(valor: T): Promise<T> => new Promise((ok) => setTimeout(() => ok(structuredClone(valor)), 150));

function validarRango(f: FiltrosRegistrosSST) {
  if (f.desde && f.hasta && f.desde > f.hasta) throw new Error("La fecha inicial no puede ser posterior a la fecha final.");
}
const enRango = (fecha: string, f: FiltrosRegistrosSST) => (!f.desde || fecha.slice(0, 10) >= f.desde) && (!f.hasta || fecha.slice(0, 10) <= f.hasta);
const comun = (r: { fecha: string; equipo: string; operario: string; estado: string }, f: FiltrosRegistrosSST) =>
  enRango(r.fecha, f) && (!f.equipo || r.equipo === f.equipo) && (!f.operario || r.operario === f.operario) && (!f.estado || r.estado === f.estado);
const recientesPrimero = <T extends { fecha: string }>(lista: T[]) => [...lista].sort((a, b) => b.fecha.localeCompare(a.fecha));

function filtrarInspecciones(f: FiltrosRegistrosSST) {
  return recientesPrimero(datos.inspecciones.filter((i) => comun(i, f) && (!f.soloCriticas || i.resultado === "Con falla crítica")));
}
function filtrarNovedades(f: FiltrosRegistrosSST) {
  return recientesPrimero(datos.novedades.filter((n) => comun(n, f) && (!f.tipoNovedad || n.tipo === f.tipoNovedad)));
}
function filtrarIncidentes(f: FiltrosRegistrosSST) {
  return recientesPrimero(datos.incidentes.filter((i) => comun(i, f) && (!f.severidad || i.severidad === f.severidad)));
}

/** Cuenta por una clave; `orden` fija el orden (estados, severidades) y si no, de mayor a menor. */
function contar<T>(lista: T[], clave: (x: T) => string, orden?: readonly string[]): ConteoSST[] {
  const mapa = new Map<string, number>();
  for (const x of lista) mapa.set(clave(x), (mapa.get(clave(x)) ?? 0) + 1);
  const filas = [...mapa].map(([etiqueta, total]) => ({ etiqueta, total }));
  if (orden) return orden.map((etiqueta) => ({ etiqueta, total: mapa.get(etiqueta) ?? 0 }));
  return filas.sort((a, b) => b.total - a.total || a.etiqueta.localeCompare(b.etiqueta));
}
const porPeriodo = (lista: { fecha: string }[]) =>
  contar(lista, (x) => x.fecha.slice(0, 7)).sort((a, b) => a.etiqueta.localeCompare(b.etiqueta)).map((c) => ({ ...c, etiqueta: nombrePeriodo(c.etiqueta) }));

function filasReporte(tipo: TipoRegistroSST | "Todos", f: FiltrosRegistrosSST): FilaReporteSST[] {
  const filas: FilaReporteSST[] = [];
  if (tipo === "Todos" || tipo === "Inspección") filas.push(...filtrarInspecciones(f).map((i) => ({
    tipoRegistro: "Inspección" as const, id: i.id, fecha: i.fecha, equipo: i.equipo, categoria: i.lista, estado: i.estado,
    severidad: i.resultado === "Con falla crítica" ? "Crítica" : "", descripcion: i.respuestas.filter((r) => r.resultado === "No cumple").map((r) => r.item).join(", ") || "Sin ítems no conformes", reportadoPor: i.operario,
  })));
  if (tipo === "Todos" || tipo === "Novedad") filas.push(...filtrarNovedades(f).map((n) => ({
    tipoRegistro: "Novedad" as const, id: n.id, fecha: n.fecha, equipo: n.equipo, categoria: n.tipo, estado: n.estado, severidad: "", descripcion: n.descripcion, reportadoPor: n.operario,
  })));
  if (tipo === "Todos" || tipo === "Incidente") filas.push(...filtrarIncidentes(f).map((i) => ({
    tipoRegistro: "Incidente" as const, id: i.id, fecha: i.fecha, equipo: i.equipo, categoria: "Incidente", estado: i.estado, severidad: i.severidad, descripcion: i.descripcion, reportadoPor: i.operario,
  })));
  return recientesPrimero(filas);
}

export const consultasSSTLocal: ConsultasSSTApi = {
  async inspecciones(f = {}) { validarRango(f); return esperar(filtrarInspecciones(f)); },
  async novedades(f = {}) { validarRango(f); return esperar(filtrarNovedades(f)); },
  async incidentes(f = {}) { validarRango(f); return esperar(filtrarIncidentes(f)); },
  async estadisticas(f = {}) {
    validarRango(f);
    // Las cifras salen de los mismos registros filtrados que muestra la consulta (HU-35 CA4).
    const ins = filtrarInspecciones({ ...f, estado: "", soloCriticas: false });
    const nov = filtrarNovedades({ ...f, estado: "" });
    const inc = filtrarIncidentes({ ...f, estado: "" });
    return esperar<EstadisticasSST>({
      inspecciones: {
        total: ins.length, criticas: ins.filter((i) => i.resultado === "Con falla crítica").length,
        porPeriodo: porPeriodo(ins), porEquipo: contar(ins, (i) => i.equipo), porResultado: contar(ins, (i) => i.resultado, ["Con falla crítica", "Sin falla crítica"]),
      },
      novedades: { total: nov.length, porPeriodo: porPeriodo(nov), porEquipo: contar(nov, (n) => n.equipo), porTipo: contar(nov, (n) => n.tipo), porEstado: contar(nov, (n) => n.estado, ESTADOS_NOVEDAD_SST) },
      incidentes: { total: inc.length, porPeriodo: porPeriodo(inc), porEquipo: contar(inc, (i) => i.equipo), porSeveridad: contar(inc, (i) => i.severidad, SEVERIDADES_SST), porEstado: contar(inc, (i) => i.estado, ESTADOS_INCIDENTE_SST) },
    });
  },
  async reporte(tipo, f = {}) { validarRango(f); return esperar(filasReporte(tipo, f)); },
  async opciones() {
    const registros = [...datos.inspecciones, ...datos.novedades, ...datos.incidentes];
    const unicos = (lista: string[]) => [...new Set(lista)].sort((a, b) => a.localeCompare(b));
    return esperar({ equipos: unicos(registros.map((r) => r.equipo)), operarios: unicos(registros.map((r) => r.operario)), tiposNovedad: unicos(datos.novedades.map((n) => n.tipo)) });
  },
};

const sinConteos = { porPeriodo: [], porEquipo: [] };
/**
 * Con el backend configurado estas consultas todavía no están conectadas: responden vacío
 * (sin peticiones HTTP) para no mostrar los datos de ejemplo como si fueran reales.
 */
export const consultasSSTSinDatos: ConsultasSSTApi = {
  inspecciones: async (f = {}) => { validarRango(f); return []; },
  novedades: async (f = {}) => { validarRango(f); return []; },
  incidentes: async (f = {}) => { validarRango(f); return []; },
  estadisticas: async (f = {}) => {
    validarRango(f);
    return {
      inspecciones: { total: 0, criticas: 0, ...sinConteos, porResultado: [] },
      novedades: { total: 0, ...sinConteos, porTipo: [], porEstado: [] },
      incidentes: { total: 0, ...sinConteos, porSeveridad: [], porEstado: [] },
    };
  },
  reporte: async (_tipo, f = {}) => { validarRango(f); return []; },
  opciones: async () => ({ equipos: [], operarios: [], tiposNovedad: [] }),
};

/**
 * Puerta única de estas consultas. Los datos de ejemplo (sstDatos.ts) solo se usan en el
 * modo de prueba sin backend. Al integrar, se reemplaza `consultasSSTSinDatos` por la
 * implementación que consulte los endpoints indicados al inicio del archivo.
 */
export const consultasSST: ConsultasSSTApi = usaDatosDePrueba ? consultasSSTLocal : consultasSSTSinDatos;
