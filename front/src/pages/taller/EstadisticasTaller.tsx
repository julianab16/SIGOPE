// HU-36: estadísticas de mantenimiento y estado de los equipos para evaluar la carga del taller.
//   CA1 mantenimientos por tipo y estado
//   CA2 equipos con más fallas o mantenimientos
//   CA3 tiempo promedio de mantenimiento (del primer inicio de ejecución a la finalización)
//   CA4 filtros por fecha
// En modo de prueba usa los datos locales del taller; con backend consulta sus estadísticas.
import { useEffect, useState } from "react";
import { BloqueGrafico, TarjetaCifra } from "../../components/graficos";
import { AvisoError, Encabezado, Vacio } from "../../components/taller/comunes";
import { Cargando, card, input, textoError } from "../../components/ui";
import { api, usaDatosDePrueba } from "../../services/api";
import { suiteApi, type MaintenanceStatistics } from "../../services/suite";
import { nombrePeriodo } from "../../services/sstConsultas";
import { tallerLocal } from "../../services/taller";
import { ESTADOS_MANTENIMIENTO, TIPOS_MANTENIMIENTO, type ConteoSST, type Equipo, type Mantenimiento, type NovedadTaller } from "../../types";
import type { PropsVistaTaller } from "./PanelTaller";

type Filtros = { desde: string; hasta: string; equipo: string };
type EstadisticasVista = {
  total: number;
  enEjecucion: number;
  programados: number;
  promedio: string | null;
  equiposNoDisponibles: number;
  equiposTotal: number;
  porTipo: ConteoSST[];
  porEstado: ConteoSST[];
  porEquipo: ConteoSST[];
  porFallas: ConteoSST[];
  porMes: ConteoSST[];
};

function contar<T>(lista: T[], clave: (x: T) => string, orden?: readonly string[]): ConteoSST[] {
  const mapa = new Map<string, number>();
  for (const x of lista) mapa.set(clave(x), (mapa.get(clave(x)) ?? 0) + 1);
  if (orden) return orden.map((etiqueta) => ({ etiqueta, total: mapa.get(etiqueta) ?? 0 }));
  return [...mapa].map(([etiqueta, total]) => ({ etiqueta, total })).sort((a, b) => b.total - a.total || a.etiqueta.localeCompare(b.etiqueta));
}

/** Horas entre el primer inicio de ejecución (o la creación) y la finalización. */
function duracionHoras(m: Mantenimiento) {
  if (m.estado !== "Finalizado" || !m.finalizadoEn) return null;
  const inicio = m.historialEstados.find((h) => h.a === "En ejecución")?.fecha ?? m.creadoEn;
  return (new Date(m.finalizadoEn).getTime() - new Date(inicio).getTime()) / 3_600_000;
}
const textoDuracion = (horas: number) => horas >= 48
  ? `${(horas / 24).toLocaleString("es-CO", { maximumFractionDigits: 1 })} días`
  : `${horas.toLocaleString("es-CO", { maximumFractionDigits: 1 })} h`;
const TIPO_API: Record<string, string> = { preventivo: "Preventivo", correctivo: "Correctivo" };
const ESTADO_API: Record<string, string> = {
  programado: "Programado",
  en_ejecucion: "En ejecución",
  finalizado: "Finalizado",
  cancelado: "Cancelado",
};

function estadisticasBackend(stats: MaintenanceStatistics, equipos: Equipo[] | null): EstadisticasVista {
  const porEstado = new Map(stats.by_status.map(({ status, total }) => [status, total]));
  return {
    total: stats.total,
    enEjecucion: porEstado.get("en_ejecucion") ?? 0,
    programados: porEstado.get("programado") ?? 0,
    promedio: stats.average_duration.hours === null ? null : textoDuracion(stats.average_duration.hours),
    equiposNoDisponibles: equipos?.filter((equipo) => equipo.estado !== "Disponible").length ?? 0,
    equiposTotal: equipos?.length ?? 0,
    porTipo: stats.by_type.map(({ type, total }) => ({ etiqueta: TIPO_API[type] ?? type, total })),
    porEstado: ESTADOS_MANTENIMIENTO.map((estado) => ({
      etiqueta: estado,
      total: porEstado.get(Object.keys(ESTADO_API).find((key) => ESTADO_API[key] === estado) ?? "") ?? 0,
    })),
    porEquipo: stats.most_maintenances.map(({ equipment__identifier, total }) => ({ etiqueta: equipment__identifier, total })),
    porFallas: stats.most_failures.map(({ equipment__identifier, total }) => ({ etiqueta: equipment__identifier, total })),
    porMes: stats.by_period.map(({ period, total }) => ({ etiqueta: nombrePeriodo(period), total })),
  };
}

export default function EstadisticasTaller(_: PropsVistaTaller) {
  const [filtros, setFiltros] = useState<Filtros>({ desde: "", hasta: "", equipo: "" });
  const [base, setBase] = useState<{ mantenimientos: Mantenimiento[]; novedades: NovedadTaller[]; equipos: Equipo[] } | null>(null);
  const [estadisticas, setEstadisticas] = useState<MaintenanceStatistics | null>(null);
  const [equiposBackend, setEquiposBackend] = useState<Equipo[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!usaDatosDePrueba) return;
    Promise.all([tallerLocal.mantenimientos.listar(), tallerLocal.novedades.listar(), tallerLocal.equipos.listar()])
      .then(([mantenimientos, novedades, equipos]) => setBase({ mantenimientos, novedades, equipos }))
      .catch((e) => setError(textoError(e)));
  }, []);

  useEffect(() => {
    if (usaDatosDePrueba) return;
    let vigente = true;
    const cargar = async () => {
      setError("");
      setEstadisticas(null);
      if (filtros.desde && filtros.hasta && filtros.desde > filtros.hasta) return;
      try {
        const resultado = await suiteApi.statistics.maintenance({
          fecha_desde: filtros.desde || undefined,
          fecha_hasta: filtros.hasta || undefined,
          equipo: filtros.equipo || undefined,
        });
        if (equiposBackend === null) {
          const equipos = await api.equipos.listar();
          if (vigente) setEquiposBackend(equipos);
        }
        if (vigente) setEstadisticas(resultado);
      } catch (e) {
        if (vigente) setError(textoError(e));
      }
    };
    void cargar();
    return () => { vigente = false; };
  }, [filtros.desde, filtros.hasta, filtros.equipo]);

  const cambiar = (c: Partial<Filtros>) => setFiltros((f) => ({ ...f, ...c }));
  const rangoInvalido = !!(filtros.desde && filtros.hasta && filtros.desde > filtros.hasta);
  const dentro = (fecha: string) => (!filtros.desde || fecha.slice(0, 10) >= filtros.desde) && (!filtros.hasta || fecha.slice(0, 10) <= filtros.hasta);
  const etiqueta = "mb-1 block text-xs font-black uppercase tracking-wider text-slate-400";

  if (error) return <AvisoError texto={error} />;
  if (usaDatosDePrueba && !base) return <Cargando />;
  if (!usaDatosDePrueba && !estadisticas && !rangoInvalido) return <Cargando />;

  const datos: EstadisticasVista | null = usaDatosDePrueba && base
    ? (() => {
      const mantenimientos = rangoInvalido ? [] : base.mantenimientos.filter((m) => dentro(m.fechaProgramada) && (!filtros.equipo || m.equipo === filtros.equipo));
      const fallas = rangoInvalido ? [] : base.novedades.filter((n) => n.tipo === "mechanical_failure" && dentro(n.reportadoEn) && (!filtros.equipo || n.equipo === filtros.equipo));
      const duraciones = mantenimientos.map(duracionHoras).filter((h): h is number => h !== null);
      return {
        total: mantenimientos.length,
        enEjecucion: mantenimientos.filter((m) => m.estado === "En ejecución").length,
        programados: mantenimientos.filter((m) => m.estado === "Programado").length,
        promedio: duraciones.length
          ? textoDuracion(duraciones.reduce((s, h) => s + h, 0) / duraciones.length)
          : null,
        equiposNoDisponibles: base.equipos.filter((e) => e.estado !== "Disponible").length,
        equiposTotal: base.equipos.length,
        porTipo: contar(mantenimientos, (m) => m.tipo, TIPOS_MANTENIMIENTO),
        porEstado: contar(mantenimientos, (m) => m.estado, ESTADOS_MANTENIMIENTO),
        porEquipo: contar(mantenimientos, (m) => m.equipo).slice(0, 8),
        porFallas: contar(fallas, (n) => n.equipo).slice(0, 8),
        porMes: contar(mantenimientos, (m) => m.fechaProgramada.slice(0, 7))
          .sort((a, b) => a.etiqueta.localeCompare(b.etiqueta))
          .map((c) => ({ ...c, etiqueta: nombrePeriodo(c.etiqueta) })),
      };
    })()
    : !usaDatosDePrueba && rangoInvalido
      ? {
        total: 0, enEjecucion: 0, programados: 0, promedio: null,
        equiposNoDisponibles: equiposBackend?.filter((equipo) => equipo.estado !== "Disponible").length ?? 0,
        equiposTotal: equiposBackend?.length ?? 0,
        porTipo: [], porEstado: [], porEquipo: [], porFallas: [], porMes: [],
      }
    : !usaDatosDePrueba && estadisticas
      ? estadisticasBackend(estadisticas, equiposBackend)
      : null;

  const equipos = usaDatosDePrueba ? base?.equipos ?? [] : equiposBackend ?? [];
  if (!datos) return <Cargando />;
  if (datos.total === 0 && datos.porFallas.length === 0) return <div>
    <Encabezado titulo="Estadísticas del taller" descripcion="Carga de trabajo, mantenimientos y equipos con más fallas." />
    <Vacio icono="chart" titulo="Todavía no hay datos para mostrar" texto="Las estadísticas aparecerán cuando haya mantenimientos y novedades registrados." />
  </div>;

  return <div>
    <Encabezado titulo="Estadísticas del taller" descripcion="Carga de trabajo, mantenimientos y equipos con más fallas. El período se filtra por la fecha programada de cada mantenimiento." />

    <section className={`${card} mb-4 grid gap-3 p-4 sm:grid-cols-3`}>
      <label className="block"><span className={etiqueta}>Desde</span><input type="date" value={filtros.desde} onChange={(e) => cambiar({ desde: e.target.value })} className={`${input} w-full border-slate-200`} /></label>
      <label className="block"><span className={etiqueta}>Hasta</span><input type="date" value={filtros.hasta} onChange={(e) => cambiar({ hasta: e.target.value })} className={`${input} w-full border-slate-200`} /></label>
      <label className="block"><span className={etiqueta}>Equipo</span><select value={filtros.equipo} onChange={(e) => cambiar({ equipo: e.target.value })} className={`${input} w-full border-slate-200`}><option value="">Todos</option>{equipos.map((x) => <option key={x.codigo} value={x.codigo}>{x.codigo} · {x.tipo}</option>)}</select></label>
    </section>
    {rangoInvalido && <div className="mb-4"><AvisoError texto="La fecha inicial no puede ser posterior a la fecha final." /></div>}

    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <TarjetaCifra etiqueta="Mantenimientos" valor={datos.total} detalle="en el período" icono="wrench" />
      <TarjetaCifra etiqueta="En ejecución" valor={datos.enEjecucion} detalle={`${datos.programados} programados`} icono="calendar" />
      <TarjetaCifra etiqueta="Tiempo promedio" valor={datos.promedio ?? "—"} detalle={datos.promedio ? "de mantenimientos finalizados, desde el inicio de ejecución" : "aún no hay mantenimientos finalizados"} icono="history" />
      <TarjetaCifra etiqueta="Equipos no disponibles" valor={datos.equiposNoDisponibles} detalle={`de ${datos.equiposTotal} equipos, hoy`} icono="equipment" />
    </div>

    <div className="mt-6 grid gap-4 lg:grid-cols-2">
      <BloqueGrafico titulo="Mantenimientos por tipo" datos={datos.porTipo} columnaEtiqueta="Tipo" />
      <BloqueGrafico titulo="Mantenimientos por estado" datos={datos.porEstado} columnaEtiqueta="Estado" />
      <BloqueGrafico titulo="Equipos con más mantenimientos" descripcion="Los 8 primeros" datos={datos.porEquipo} columnaEtiqueta="Equipo" />
      <BloqueGrafico titulo="Equipos con más fallas" descripcion="Novedades de falla mecánica reportadas" datos={datos.porFallas} columnaEtiqueta="Equipo" />
    </div>
    <div className="mt-4"><BloqueGrafico titulo="Mantenimientos por mes" datos={datos.porMes} forma="columnas" columnaEtiqueta="Mes" /></div>
  </div>;
}
