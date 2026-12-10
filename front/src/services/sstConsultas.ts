// Servicio local de consultas, estadísticas y reportes SST (HU-25, 26, 35, 37).
//
// Las vistas llaman a `consultasSST.*`: usa datos locales en modo de prueba y
// consulta los endpoints de inspecciones, novedades, incidentes y evidencias con backend.
import type { ConteoSST, EvidenciaSST, FilaReporteSST, FiltrosRegistrosSST, IncidenteSST, InspeccionSST, NovedadSST, RespuestaInspeccionSST, SeveridadSST, TipoRegistroSST } from "../types";
import { solicitarApi, urlApi, usaDatosDePrueba } from "./api";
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

type DatosRegistrosSST = {
  inspecciones: InspeccionSST[];
  novedades: NovedadSST[];
  incidentes: IncidenteSST[];
};

function filtrarInspecciones(f: FiltrosRegistrosSST, origen = datos.inspecciones) {
  return recientesPrimero(origen.filter((i) => comun(i, f) && (!f.soloCriticas || i.resultado === "Con falla crítica")));
}
function filtrarNovedades(f: FiltrosRegistrosSST, origen = datos.novedades) {
  return recientesPrimero(origen.filter((n) => comun(n, f) && (!f.tipoNovedad || n.tipo === f.tipoNovedad)));
}
function filtrarIncidentes(f: FiltrosRegistrosSST, origen = datos.incidentes) {
  return recientesPrimero(origen.filter((i) => comun(i, f) && (!f.severidad || i.severidad === f.severidad)));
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

function filasReporte(tipo: TipoRegistroSST | "Todos", f: FiltrosRegistrosSST, origen: DatosRegistrosSST = datos): FilaReporteSST[] {
  const filas: FilaReporteSST[] = [];
  if (tipo === "Todos" || tipo === "Inspección") filas.push(...filtrarInspecciones(f, origen.inspecciones).map((i) => ({
    tipoRegistro: "Inspección" as const, id: i.id, fecha: i.fecha, equipo: i.equipo, categoria: i.lista, estado: i.estado,
    severidad: i.resultado === "Con falla crítica" ? "Crítica" : "", descripcion: i.respuestas.filter((r) => r.resultado === "No cumple").map((r) => r.item).join(", ") || "Sin ítems no conformes", reportadoPor: i.operario,
  })));
  if (tipo === "Todos" || tipo === "Novedad") filas.push(...filtrarNovedades(f, origen.novedades).map((n) => ({
    tipoRegistro: "Novedad" as const, id: n.id, fecha: n.fecha, equipo: n.equipo, categoria: n.tipo, estado: n.estado, severidad: "", descripcion: n.descripcion, reportadoPor: n.operario,
  })));
  if (tipo === "Todos" || tipo === "Incidente") filas.push(...filtrarIncidentes(f, origen.incidentes).map((i) => ({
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

type InspeccionApi = {
  id: number;
  equipment_code: string;
  equipment_type: string;
  performed_by: number;
  performed_by_name: string;
  checklist_name: string;
  performed_at: string;
  status: string;
  responses: { item_name: string; category_name: string; item_is_critical: boolean; result: string; notes: string }[];
  general_notes: string;
  es_critica: boolean;
};
type NovedadApi = {
  id: number;
  equipment_code: string;
  equipment_type: string;
  reporter_id: number;
  reporter_name: string;
  performed_at: string;
  tipo: string;
  description: string;
  estado: string;
  general_notes: string;
};
type IncidenteApi = {
  id: number;
  equipment_code: string;
  equipment_type: string;
  reporter_id: number;
  reporter_name: string;
  performed_at: string;
  occurred_at: string;
  description: string;
  estado: string;
  severidad: string;
  general_notes: string;
};
type EvidenciaApi = {
  id: number;
  record_type: string;
  record_id: number;
  file: string;
  url: string;
  uploaded_by: number;
  uploaded_at: string;
};
type ConteoEstadisticaApi = { total: number; period?: string; type?: string; status?: string; result?: string; label?: string; equipment__identifier?: string };
type EstadisticasSSTApi = {
  inspections: { total: number; by_period: ConteoEstadisticaApi[]; by_equipment: ConteoEstadisticaApi[]; by_result: ConteoEstadisticaApi[] };
  news: { total: number; by_period: ConteoEstadisticaApi[]; by_equipment: ConteoEstadisticaApi[]; by_type: ConteoEstadisticaApi[]; by_status: ConteoEstadisticaApi[] };
  incidents: { total: number; by_period: ConteoEstadisticaApi[]; by_equipment: ConteoEstadisticaApi[]; by_severity: ConteoEstadisticaApi[]; by_status: ConteoEstadisticaApi[] };
};

function urlEvidencia(ruta: string): string {
  if (!ruta || /^(data|blob):/i.test(ruta)) return ruta;
  if (/^https?:\/\//i.test(ruta)) {
    const url = new URL(urlApi(ruta));
    if (url.pathname.startsWith("/evidence/")) url.pathname = `/media${url.pathname}`;
    return url.toString();
  }
  let path = ruta.startsWith("/") ? ruta : `/${ruta}`;
  if (path.startsWith("/evidence/")) path = `/media${path}`;
  return urlApi(path);
}

const estadoInspeccion: Record<string, InspeccionSST["estado"]> = {
  in_progress: "En progreso",
  completed: "Completada",
};
const estadoNovedad: Record<string, NovedadSST["estado"]> = {
  repostado: "Reportada",
  reported: "Reportada",
  in_review: "En revisión",
  resolved: "Atendida",
  closed: "Cerrada",
};
const estadoIncidente: Record<string, IncidenteSST["estado"]> = {
  repostado: "Reportado",
  reported: "Reportado",
  in_review: "En revisión",
  in_progress: "En atención",
  resolved: "Resuelto",
  closed: "Cerrado",
};
const severidadSST: Record<string, SeveridadSST> = { leve: "Leve", media: "Media", grave: "Grave" };
const ESTADO_NOVEDAD_API: Record<string, string> = {
  Reportada: "reported",
  "En revisión": "in_review",
  Atendida: "resolved",
  Cerrada: "closed",
};
const ESTADO_INCIDENTE_API: Record<string, string> = {
  Reportado: "reported",
  "En revisión": "in_review",
  "En atención": "in_progress",
  Resuelto: "resolved",
  Cerrado: "closed",
};
const tipoNovedad: Record<string, string> = {
  mechanical_failure: "Falla mecánica",
  unsafe_condition: "Condición insegura",
  damage: "Daño",
  environmental: "Observación ambiental",
};
const resultadoRespuesta: Record<string, RespuestaInspeccionSST["resultado"]> = {
  complies: "Cumple",
  does_not_comply: "No cumple",
  not_applicable: "No aplica",
};

function valorTraducido<T extends string>(mapa: Record<string, T>, valor: string, campo: string): T {
  const traducido = mapa[valor];
  if (!traducido) throw new Error(`El backend devolvió un valor de ${campo} no reconocido: ${valor}.`);
  return traducido;
}

let cargaSSTEnCurso: Promise<DatosRegistrosSST> | null = null;
function cargarDatosSST(): Promise<DatosRegistrosSST> {
  if (cargaSSTEnCurso) return cargaSSTEnCurso;
  const carga = Promise.all([
    solicitarApi<InspeccionApi[]>("GET", "/inspections/records/"),
    solicitarApi<NovedadApi[]>("GET", "/news/"),
    solicitarApi<IncidenteApi[]>("GET", "/incidents/"),
    solicitarApi<EvidenciaApi[]>("GET", "/evidence/"),
  ]).then(([inspeccionesApi, novedadesApi, incidentesApi, evidenciasApi]) => {
    const nombresUsuario = new Map<number, string>();
    inspeccionesApi.forEach((i) => nombresUsuario.set(i.performed_by, i.performed_by_name));
    novedadesApi.forEach((n) => nombresUsuario.set(n.reporter_id, n.reporter_name));
    incidentesApi.forEach((i) => nombresUsuario.set(i.reporter_id, i.reporter_name));
    const evidenciasPorRegistro = new Map<string, EvidenciaSST[]>();
    for (const evidencia of evidenciasApi) {
      const url = urlEvidencia(evidencia.url || evidencia.file);
      const nombre = url.split("?")[0].split("/").pop() || `Evidencia ${evidencia.id}`;
      const tipo = nombre.toLowerCase().endsWith(".pdf") ? "pdf" : "imagen";
      const adjunto: EvidenciaSST = {
        id: evidencia.id,
        nombre,
        url,
        tipo,
        subidoPor: nombresUsuario.get(evidencia.uploaded_by) ?? `Usuario #${evidencia.uploaded_by}`,
        subidoEn: evidencia.uploaded_at,
      };
      const clave = `${evidencia.record_type}:${evidencia.record_id}`;
      evidenciasPorRegistro.set(clave, [...(evidenciasPorRegistro.get(clave) ?? []), adjunto]);
    }
    const evidenciasDe = (tipo: string, id: number) => evidenciasPorRegistro.get(`${tipo}:${id}`) ?? [];
    return {
      inspecciones: inspeccionesApi.map((i): InspeccionSST => ({
        id: i.id,
        fecha: i.performed_at,
        equipo: i.equipment_code,
        tipoEquipo: i.equipment_type,
        operario: i.performed_by_name,
        lista: i.checklist_name,
        estado: valorTraducido(estadoInspeccion, i.status, "estado de inspección"),
        resultado: i.es_critica ? "Con falla crítica" : "Sin falla crítica",
        respuestas: i.responses.map((r) => ({
          seccion: r.category_name,
          item: r.item_name,
          critico: r.item_is_critical,
          resultado: valorTraducido(resultadoRespuesta, r.result, "resultado de inspección"),
          observacion: r.notes,
        })),
        observacionGeneral: i.general_notes,
        evidencias: evidenciasDe("inspection", i.id),
      })),
      novedades: novedadesApi.map((n): NovedadSST => ({
        id: n.id,
        fecha: n.performed_at,
        equipo: n.equipment_code,
        tipoEquipo: n.equipment_type,
        operario: n.reporter_name,
        tipo: tipoNovedad[n.tipo] ?? n.tipo,
        descripcion: n.description,
        observacion: n.general_notes,
        estado: valorTraducido(estadoNovedad, n.estado, "estado de novedad"),
        evidencias: evidenciasDe("news", n.id),
      })),
      incidentes: incidentesApi.map((i): IncidenteSST => ({
        id: i.id,
        fecha: i.performed_at,
        ocurridoEn: i.occurred_at,
        equipo: i.equipment_code,
        tipoEquipo: i.equipment_type,
        operario: i.reporter_name,
        descripcion: i.description,
        severidad: valorTraducido(severidadSST, i.severidad, "severidad"),
        estado: valorTraducido(estadoIncidente, i.estado, "estado de incidente"),
        evidencias: evidenciasDe("incident", i.id),
      })),
    };
  });
  cargaSSTEnCurso = carga;
  const liberar = () => { if (cargaSSTEnCurso === carga) cargaSSTEnCurso = null; };
  void carga.then(liberar, liberar);
  return carga;
}

function estadisticasDe(f: FiltrosRegistrosSST, origen: DatosRegistrosSST): EstadisticasSST {
  const ins = filtrarInspecciones({ ...f, estado: "", soloCriticas: false }, origen.inspecciones);
  const nov = filtrarNovedades({ ...f, estado: "" }, origen.novedades);
  const inc = filtrarIncidentes({ ...f, estado: "" }, origen.incidentes);
  return {
    inspecciones: {
      total: ins.length,
      criticas: ins.filter((i) => i.resultado === "Con falla crítica").length,
      porPeriodo: porPeriodo(ins),
      porEquipo: contar(ins, (i) => i.equipo),
      porResultado: contar(ins, (i) => i.resultado, ["Con falla crítica", "Sin falla crítica"]),
    },
    novedades: {
      total: nov.length,
      porPeriodo: porPeriodo(nov),
      porEquipo: contar(nov, (n) => n.equipo),
      porTipo: contar(nov, (n) => n.tipo),
      porEstado: contar(nov, (n) => n.estado, ESTADOS_NOVEDAD_SST),
    },
    incidentes: {
      total: inc.length,
      porPeriodo: porPeriodo(inc),
      porEquipo: contar(inc, (i) => i.equipo),
      porSeveridad: contar(inc, (i) => i.severidad, SEVERIDADES_SST),
      porEstado: contar(inc, (i) => i.estado, ESTADOS_INCIDENTE_SST),
    },
  };
}

function estadisticasDesdeApi(data: EstadisticasSSTApi): EstadisticasSST {
  const conteos = (rows: ConteoEstadisticaApi[], clave: "period" | "equipment__identifier" | "type" | "status" | "result" | "label") =>
    rows.map((row) => ({ etiqueta: row[clave] ?? "", total: row.total }));
  const porResultado = new Map(data.inspections.by_result.map((row) => [row.result ?? "", row.total]));
  const estadosNovedad = new Map(data.news.by_status.map((row) => [row.status ?? "", row.total]));
  const estadosIncidente = new Map(data.incidents.by_status.map((row) => [row.status ?? "", row.total]));
  const incidenciasCriticas = porResultado.get("critical_failure") ?? 0;
  const periodo = (rows: ConteoEstadisticaApi[]) => conteos(rows, "period")
    .map((row) => ({ ...row, etiqueta: nombrePeriodo(row.etiqueta) }));
  const equipos = (rows: ConteoEstadisticaApi[]) => conteos(rows, "equipment__identifier");
  return {
    inspecciones: {
      total: data.inspections.total,
      criticas: incidenciasCriticas,
      porPeriodo: periodo(data.inspections.by_period),
      porEquipo: equipos(data.inspections.by_equipment),
      porResultado: [
        { etiqueta: "Con falla crítica", total: incidenciasCriticas },
        { etiqueta: "Sin falla crítica", total: data.inspections.total - incidenciasCriticas },
      ],
    },
    novedades: {
      total: data.news.total,
      porPeriodo: periodo(data.news.by_period),
      porEquipo: equipos(data.news.by_equipment),
      porTipo: data.news.by_type.map((row) => ({
        etiqueta: tipoNovedad[row.type ?? ""] ?? row.type ?? "",
        total: row.total,
      })),
      porEstado: ESTADOS_NOVEDAD_SST.map((estado) => ({
        etiqueta: estado,
        total: estadosNovedad.get(ESTADO_NOVEDAD_API[estado])
          ?? (estado === "Reportada" ? estadosNovedad.get("repostado") : undefined)
          ?? 0,
      })),
    },
    incidentes: {
      total: data.incidents.total,
      porPeriodo: periodo(data.incidents.by_period),
      porEquipo: equipos(data.incidents.by_equipment),
      porSeveridad: conteos(data.incidents.by_severity, "label"),
      porEstado: ESTADOS_INCIDENTE_SST.map((estado) => ({
        etiqueta: estado,
        total: estadosIncidente.get(ESTADO_INCIDENTE_API[estado])
          ?? (estado === "Reportado" ? estadosIncidente.get("repostado") : undefined)
          ?? 0,
      })),
    },
  };
}

export const consultasSSTBackend: ConsultasSSTApi = {
  async inspecciones(f = {}) { validarRango(f); return filtrarInspecciones(f, (await cargarDatosSST()).inspecciones); },
  async novedades(f = {}) { validarRango(f); return filtrarNovedades(f, (await cargarDatosSST()).novedades); },
  async incidentes(f = {}) { validarRango(f); return filtrarIncidentes(f, (await cargarDatosSST()).incidentes); },
  async estadisticas(f = {}) {
    validarRango(f);
    const tipo = f.tipoNovedad
      ? Object.entries(tipoNovedad).find(([, label]) => label === f.tipoNovedad)?.[0] ?? f.tipoNovedad
      : undefined;
    const severity = f.severidad
      ? Object.entries(severidadSST).find(([, label]) => label === f.severidad)?.[0] ?? f.severidad.toLocaleLowerCase("es-CO")
      : undefined;
    const params = new URLSearchParams();
    if (f.desde) params.set("fecha_desde", f.desde);
    if (f.hasta) params.set("fecha_hasta", f.hasta);
    if (f.equipo) params.set("equipo", f.equipo);
    if (tipo) params.set("tipo", tipo);
    if (severity) params.set("severidad", severity);
    const query = params.toString();
    const data = await solicitarApi<EstadisticasSSTApi>(
      "GET",
      `/suite/statistics/sst/${query ? `?${query}` : ""}`,
    );
    return estadisticasDesdeApi(data);
  },
  async reporte(tipo, f = {}) { validarRango(f); return filasReporte(tipo, f, await cargarDatosSST()); },
  async opciones() {
    const origen = await cargarDatosSST();
    const registros = [...origen.inspecciones, ...origen.novedades, ...origen.incidentes];
    const unicos = (lista: string[]) => [...new Set(lista.filter(Boolean))].sort((a, b) => a.localeCompare(b));
    return {
      equipos: unicos(registros.map((r) => r.equipo)),
      operarios: unicos(registros.map((r) => r.operario)),
      tiposNovedad: unicos(origen.novedades.map((n) => n.tipo)),
    };
  },
};

const sinConteos = { porPeriodo: [], porEquipo: [] };
/**
 * Implementación vacía conservada para consumidores que necesiten un servicio sin registros.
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
 * modo de prueba sin backend.
 */
export const consultasSST: ConsultasSSTApi = usaDatosDePrueba ? consultasSSTLocal : consultasSSTBackend;
