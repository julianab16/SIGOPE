// HU-35: estadísticas de inspecciones, novedades e incidentes para identificar tendencias.
//   CA1 tablas y gráficos por período, equipo y tipo
//   CA2 incidentes por severidad y novedades por tipo
//   CA3 filtro por rango de fechas
//   CA4 las cifras coinciden con los registros (se calculan sobre los mismos datos de la consulta)
import { useEffect, useState } from "react";
import { BloqueGrafico, TarjetaCifra } from "../../components/graficos";
import { AvisoError, Encabezado, Vacio, irA } from "../../components/taller/comunes";
import { Cargando, Tabs, card, input, textoError } from "../../components/ui";
import { SEVERIDADES_SST, consultasSST, type EstadisticasSST as Datos } from "../../services/sstConsultas";
import type { FiltrosRegistrosSST, SeveridadSST } from "../../types";

// Severidad es un estado con significado: se usan colores de estado, siempre con su etiqueta.
const COLOR_SEVERIDAD: Record<string, string> = { Leve: "#94A3B8", Media: "#F97316", Grave: "#DC2626" };
const TIPOS = ["Inspecciones", "Novedades", "Incidentes"] as const;
const PARAM_TIPO: Record<(typeof TIPOS)[number], string> = { Inspecciones: "Inspección", Novedades: "Novedad", Incidentes: "Incidente" };

export default function EstadisticasSST() {
  const [filtros, setFiltros] = useState<FiltrosRegistrosSST>({ desde: "", hasta: "", equipo: "", tipoNovedad: "", severidad: "" });
  const [opciones, setOpciones] = useState<{ equipos: string[]; tiposNovedad: string[] }>({ equipos: [], tiposNovedad: [] });
  const [datos, setDatos] = useState<Datos | null>(null);
  const [error, setError] = useState("");
  const [vistaPeriodo, setVistaPeriodo] = useState<(typeof TIPOS)[number]>("Inspecciones");
  const [vistaEquipo, setVistaEquipo] = useState<(typeof TIPOS)[number]>("Inspecciones");

  useEffect(() => { consultasSST.opciones().then(setOpciones).catch(() => undefined); }, []);
  useEffect(() => {
    setError("");
    consultasSST.estadisticas(filtros).then(setDatos).catch((e) => setError(textoError(e)));
  }, [filtros]);

  const cambiar = (c: Partial<FiltrosRegistrosSST>) => setFiltros((f) => ({ ...f, ...c }));
  /** Abre la consulta con los mismos filtros para comparar las cifras con los registros (CA4). */
  const verRegistros = (tipo: (typeof TIPOS)[number]) => irA("consultas", Object.fromEntries(Object.entries({
    tipo: PARAM_TIPO[tipo], desde: filtros.desde, hasta: filtros.hasta, equipo: filtros.equipo,
    ...(tipo === "Novedades" ? { tipoNovedad: filtros.tipoNovedad } : {}), ...(tipo === "Incidentes" ? { severidad: filtros.severidad } : {}),
  }).filter(([, v]) => v)) as Record<string, string>);
  const seccion = (t: (typeof TIPOS)[number]) => t === "Inspecciones" ? datos!.inspecciones : t === "Novedades" ? datos!.novedades : datos!.incidentes;
  const etiqueta = "mb-1 block text-xs font-black uppercase tracking-wider text-slate-400";

  return <div>
    <Encabezado titulo="Estadísticas SST" descripcion="Tendencias de inspecciones, novedades e incidentes. Las cifras se calculan sobre los mismos registros de la consulta." />

    <section className={`${card} mb-4 grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-5`}>
      <label className="block"><span className={etiqueta}>Desde</span><input type="date" value={filtros.desde} onChange={(e) => cambiar({ desde: e.target.value })} className={`${input} w-full border-slate-200`} /></label>
      <label className="block"><span className={etiqueta}>Hasta</span><input type="date" value={filtros.hasta} onChange={(e) => cambiar({ hasta: e.target.value })} className={`${input} w-full border-slate-200`} /></label>
      <label className="block"><span className={etiqueta}>Equipo</span><select value={filtros.equipo} onChange={(e) => cambiar({ equipo: e.target.value })} className={`${input} w-full border-slate-200`}><option value="">Todos</option>{opciones.equipos.map((x) => <option key={x}>{x}</option>)}</select></label>
      <label className="block"><span className={etiqueta}>Tipo de novedad</span><select value={filtros.tipoNovedad} onChange={(e) => cambiar({ tipoNovedad: e.target.value })} className={`${input} w-full border-slate-200`}><option value="">Todos</option>{opciones.tiposNovedad.map((x) => <option key={x}>{x}</option>)}</select></label>
      <label className="block"><span className={etiqueta}>Severidad</span><select value={filtros.severidad} onChange={(e) => cambiar({ severidad: e.target.value as SeveridadSST | "" })} className={`${input} w-full border-slate-200`}><option value="">Todas</option>{SEVERIDADES_SST.map((x) => <option key={x}>{x}</option>)}</select></label>
    </section>
    {error && <div className="mb-4"><AvisoError texto={error} /></div>}

    {!datos ? <Cargando /> : !Object.values(filtros).some(Boolean) && !datos.inspecciones.total && !datos.novedades.total && !datos.incidentes.total
      ? <Vacio icono="chart" titulo="Todavía no hay datos para mostrar" texto="Las estadísticas aparecerán cuando haya inspecciones, novedades o incidentes registrados." /> : <>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <TarjetaCifra etiqueta="Inspecciones" valor={datos.inspecciones.total} detalle="registradas en el período" icono="clipboard" />
        <TarjetaCifra etiqueta="Con falla crítica" valor={datos.inspecciones.criticas} detalle={datos.inspecciones.total ? `${Math.round((datos.inspecciones.criticas / datos.inspecciones.total) * 100)}% de las inspecciones` : "sin inspecciones"} icono="warning" />
        <TarjetaCifra etiqueta="Novedades" valor={datos.novedades.total} detalle="reportadas por operarios" icono="info" />
        <TarjetaCifra etiqueta="Incidentes" valor={datos.incidentes.total} detalle={`${datos.incidentes.porSeveridad.find((s) => s.etiqueta === "Grave")?.total ?? 0} graves`} icono="shield" />
      </div>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs font-black text-[#8A6500]">
        {TIPOS.map((t) => <button key={t} onClick={() => verRegistros(t)} className="hover:underline">Ver {t.toLowerCase()} de estas cifras →</button>)}
      </div>

      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        <BloqueGrafico titulo="Incidentes por severidad" datos={datos.incidentes.porSeveridad} colorDe={(e) => COLOR_SEVERIDAD[e]} columnaEtiqueta="Severidad" />
        <BloqueGrafico titulo="Novedades por tipo" datos={datos.novedades.porTipo} columnaEtiqueta="Tipo de novedad" />
        <BloqueGrafico titulo="Inspecciones por resultado" datos={datos.inspecciones.porResultado} columnaEtiqueta="Resultado" />
        <BloqueGrafico titulo="Incidentes por estado" datos={datos.incidentes.porEstado} columnaEtiqueta="Estado" />
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-2">
        <div>
          <div className="mb-2 overflow-x-auto"><Tabs tabs={[...TIPOS]} value={vistaPeriodo} onChange={(t) => setVistaPeriodo(t as (typeof TIPOS)[number])} /></div>
          <BloqueGrafico titulo={`${vistaPeriodo} por mes`} datos={seccion(vistaPeriodo).porPeriodo} forma="columnas" columnaEtiqueta="Mes" />
        </div>
        <div>
          <div className="mb-2 overflow-x-auto"><Tabs tabs={[...TIPOS]} value={vistaEquipo} onChange={(t) => setVistaEquipo(t as (typeof TIPOS)[number])} /></div>
          <BloqueGrafico titulo={`${vistaEquipo} por equipo`} descripcion="Equipos con más registros primero" datos={seccion(vistaEquipo).porEquipo.slice(0, 8)} columnaEtiqueta="Equipo" />
        </div>
      </div>
    </>}
  </div>;
}
