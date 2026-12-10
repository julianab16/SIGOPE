// HU-36: estadísticas de mantenimiento y estado de los equipos para evaluar la carga del taller.
//   CA1 mantenimientos por tipo y estado
//   CA2 equipos con más fallas o mantenimientos
//   CA3 tiempo promedio de mantenimiento (del primer inicio de ejecución a la finalización)
//   CA4 filtros por fecha
// En el modo de prueba usa los datos locales del taller (tallerLocal). Con el backend
// configurado aún no está conectada: muestra un estado vacío, sin peticiones al servidor.
// El cálculo equivalente del backend está en GET /api/suite/statistics/maintenance/.
import { useEffect, useState } from "react";
import { BloqueGrafico, TarjetaCifra } from "../../components/graficos";
import { AvisoError, Encabezado, Vacio } from "../../components/taller/comunes";
import { Cargando, card, input, textoError } from "../../components/ui";
import { usaDatosDePrueba } from "../../services/api";
import { nombrePeriodo } from "../../services/sstConsultas";
import { tallerLocal } from "../../services/taller";
import { ESTADOS_MANTENIMIENTO, TIPOS_MANTENIMIENTO, type ConteoSST, type Equipo, type Mantenimiento, type NovedadTaller } from "../../types";
import type { PropsVistaTaller } from "./PanelTaller";

type Filtros = { desde: string; hasta: string; equipo: string };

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

export default function EstadisticasTaller(_: PropsVistaTaller) {
  const [filtros, setFiltros] = useState<Filtros>({ desde: "", hasta: "", equipo: "" });
  const [base, setBase] = useState<{ mantenimientos: Mantenimiento[]; novedades: NovedadTaller[]; equipos: Equipo[] } | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!usaDatosDePrueba) { setBase({ mantenimientos: [], novedades: [], equipos: [] }); return; }
    Promise.all([tallerLocal.mantenimientos.listar(), tallerLocal.novedades.listar(), tallerLocal.equipos.listar()])
      .then(([mantenimientos, novedades, equipos]) => setBase({ mantenimientos, novedades, equipos }))
      .catch((e) => setError(textoError(e)));
  }, []);

  const cambiar = (c: Partial<Filtros>) => setFiltros((f) => ({ ...f, ...c }));
  const rangoInvalido = !!(filtros.desde && filtros.hasta && filtros.desde > filtros.hasta);
  const etiqueta = "mb-1 block text-xs font-black uppercase tracking-wider text-slate-400";

  if (error) return <AvisoError texto={error} />;
  if (!base) return <Cargando />;
  if (!base.mantenimientos.length && !base.novedades.length) return <div>
    <Encabezado titulo="Estadísticas del taller" descripcion="Carga de trabajo, mantenimientos y equipos con más fallas." />
    <Vacio icono="chart" titulo="Todavía no hay datos para mostrar" texto="Las estadísticas aparecerán cuando haya mantenimientos y novedades registrados." />
  </div>;

  const dentro = (fecha: string) => (!filtros.desde || fecha.slice(0, 10) >= filtros.desde) && (!filtros.hasta || fecha.slice(0, 10) <= filtros.hasta);
  const mantenimientos = rangoInvalido ? [] : base.mantenimientos.filter((m) => dentro(m.fechaProgramada) && (!filtros.equipo || m.equipo === filtros.equipo));
  // Fallas: novedades de tipo "falla mecánica", igual que el cálculo del backend.
  const fallas = rangoInvalido ? [] : base.novedades.filter((n) => n.tipo === "mechanical_failure" && dentro(n.reportadoEn) && (!filtros.equipo || n.equipo === filtros.equipo));
  const duraciones = mantenimientos.map(duracionHoras).filter((h): h is number => h !== null);
  const promedio = duraciones.length ? duraciones.reduce((s, h) => s + h, 0) / duraciones.length : null;
  const porMes = contar(mantenimientos, (m) => m.fechaProgramada.slice(0, 7)).sort((a, b) => a.etiqueta.localeCompare(b.etiqueta)).map((c) => ({ ...c, etiqueta: nombrePeriodo(c.etiqueta) }));
  const noDisponibles = base.equipos.filter((e) => e.estado !== "Disponible").length;

  return <div>
    <Encabezado titulo="Estadísticas del taller" descripcion="Carga de trabajo, mantenimientos y equipos con más fallas. El período se filtra por la fecha programada de cada mantenimiento." />

    <section className={`${card} mb-4 grid gap-3 p-4 sm:grid-cols-3`}>
      <label className="block"><span className={etiqueta}>Desde</span><input type="date" value={filtros.desde} onChange={(e) => cambiar({ desde: e.target.value })} className={`${input} w-full border-slate-200`} /></label>
      <label className="block"><span className={etiqueta}>Hasta</span><input type="date" value={filtros.hasta} onChange={(e) => cambiar({ hasta: e.target.value })} className={`${input} w-full border-slate-200`} /></label>
      <label className="block"><span className={etiqueta}>Equipo</span><select value={filtros.equipo} onChange={(e) => cambiar({ equipo: e.target.value })} className={`${input} w-full border-slate-200`}><option value="">Todos</option>{base.equipos.map((x) => <option key={x.codigo} value={x.codigo}>{x.codigo} · {x.tipo}</option>)}</select></label>
    </section>
    {rangoInvalido && <div className="mb-4"><AvisoError texto="La fecha inicial no puede ser posterior a la fecha final." /></div>}

    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <TarjetaCifra etiqueta="Mantenimientos" valor={mantenimientos.length} detalle="en el período" icono="wrench" />
      <TarjetaCifra etiqueta="En ejecución" valor={mantenimientos.filter((m) => m.estado === "En ejecución").length} detalle={`${mantenimientos.filter((m) => m.estado === "Programado").length} programados`} icono="calendar" />
      <TarjetaCifra etiqueta="Tiempo promedio" valor={promedio === null ? "—" : textoDuracion(promedio)} detalle={duraciones.length ? `de ${duraciones.length} finalizado(s), desde el inicio de ejecución` : "aún no hay mantenimientos finalizados"} icono="history" />
      <TarjetaCifra etiqueta="Equipos no disponibles" valor={noDisponibles} detalle={`de ${base.equipos.length} equipos, hoy`} icono="equipment" />
    </div>

    <div className="mt-6 grid gap-4 lg:grid-cols-2">
      <BloqueGrafico titulo="Mantenimientos por tipo" datos={contar(mantenimientos, (m) => m.tipo, TIPOS_MANTENIMIENTO)} columnaEtiqueta="Tipo" />
      <BloqueGrafico titulo="Mantenimientos por estado" datos={contar(mantenimientos, (m) => m.estado, ESTADOS_MANTENIMIENTO)} columnaEtiqueta="Estado" />
      <BloqueGrafico titulo="Equipos con más mantenimientos" descripcion="Los 8 primeros" datos={contar(mantenimientos, (m) => m.equipo).slice(0, 8)} columnaEtiqueta="Equipo" />
      <BloqueGrafico titulo="Equipos con más fallas" descripcion="Novedades de falla mecánica reportadas" datos={contar(fallas, (n) => n.equipo).slice(0, 8)} columnaEtiqueta="Equipo" />
    </div>
    <div className="mt-4"><BloqueGrafico titulo="Mantenimientos por mes" datos={porMes} forma="columnas" columnaEtiqueta="Mes" /></div>
  </div>;
}
