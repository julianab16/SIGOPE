// HU-25: consultar inspecciones, novedades e incidentes para identificar riesgos.
//   CA1 listados con filtros por fecha, equipo, operario, estado y severidad
//   CA2 el detalle muestra respuestas y observaciones
//   CA3 destaca las inspecciones con falla crítica
//   CA4 solo accesible con permiso de SST (la vista vive en el panel SST)
// Incluye las evidencias de cada registro (HU-26) y la generación de reportes (HU-37).
import { useEffect, useState } from "react";
import GenerarReporte from "../../components/sst/GenerarReporte";
import VisorEvidencias from "../../components/sst/VisorEvidencias";
import { AvisoError, ChipCritico, Dato, Encabezado, Vacio, fechaHora } from "../../components/taller/comunes";
import { Cargando, Drawer, Icon, Status, Tabs, btnGhost, btnPrimary, card, input, td, textoError, th, type Tone } from "../../components/ui";
import { ESTADOS_INCIDENTE_SST, ESTADOS_INSPECCION_SST, ESTADOS_NOVEDAD_SST, SEVERIDADES_SST, consultasSST } from "../../services/sstConsultas";
import type { FiltrosRegistrosSST, IncidenteSST, InspeccionSST, NovedadSST, SeveridadSST, TipoRegistroSST } from "../../types";

const PESTANAS: { tipo: TipoRegistroSST; titulo: string }[] = [
  { tipo: "Inspección", titulo: "Inspecciones" },
  { tipo: "Novedad", titulo: "Novedades" },
  { tipo: "Incidente", titulo: "Incidentes" },
];
const TONO_ESTADO: Record<string, Tone> = {
  "En progreso": "warn", Completada: "ok",
  Reportada: "warn", "En revisión": "neutral", Atendida: "ok", Cerrada: "neutral",
  Reportado: "warn", "En atención": "warn", Resuelto: "ok", Cerrado: "neutral",
};
const TONO_SEVERIDAD: Record<SeveridadSST, Tone> = { Leve: "neutral", Media: "warn", Grave: "danger" };
const FILTROS_VACIOS: FiltrosRegistrosSST = { desde: "", hasta: "", equipo: "", operario: "", estado: "", severidad: "", tipoNovedad: "", soloCriticas: false };

type Seleccion = { tipo: "Inspección"; registro: InspeccionSST } | { tipo: "Novedad"; registro: NovedadSST } | { tipo: "Incidente"; registro: IncidenteSST };

export default function ConsultaRegistrosSST({ usuario }: { usuario: string }) {
  // Se puede llegar con filtros en el hash (por ejemplo desde Estadísticas: #consultas?tipo=Incidente&desde=…).
  const inicial = new URLSearchParams(location.hash.split("?")[1] ?? "");
  const [tipo, setTipo] = useState<TipoRegistroSST>(() => PESTANAS.find((p) => p.tipo === inicial.get("tipo"))?.tipo ?? "Inspección");
  const [filtros, setFiltros] = useState<FiltrosRegistrosSST>(() => ({
    ...FILTROS_VACIOS,
    desde: inicial.get("desde") ?? "", hasta: inicial.get("hasta") ?? "", equipo: inicial.get("equipo") ?? "",
    tipoNovedad: inicial.get("tipoNovedad") ?? "", severidad: (inicial.get("severidad") ?? "") as SeveridadSST | "",
  }));
  const [opciones, setOpciones] = useState<{ equipos: string[]; operarios: string[]; tiposNovedad: string[] }>({ equipos: [], operarios: [], tiposNovedad: [] });
  const [inspecciones, setInspecciones] = useState<InspeccionSST[] | null>(null);
  const [novedades, setNovedades] = useState<NovedadSST[] | null>(null);
  const [incidentes, setIncidentes] = useState<IncidenteSST[] | null>(null);
  const [error, setError] = useState("");
  const [seleccion, setSeleccion] = useState<Seleccion | null>(null);
  const [reporte, setReporte] = useState(false);

  useEffect(() => { consultasSST.opciones().then(setOpciones).catch((e) => setError(textoError(e))); }, []);
  useEffect(() => {
    setError("");
    const fallar = (e: unknown) => setError(textoError(e));
    if (tipo === "Inspección") { setInspecciones(null); consultasSST.inspecciones(filtros).then(setInspecciones).catch((e) => { fallar(e); setInspecciones([]); }); }
    if (tipo === "Novedad") { setNovedades(null); consultasSST.novedades(filtros).then(setNovedades).catch((e) => { fallar(e); setNovedades([]); }); }
    if (tipo === "Incidente") { setIncidentes(null); consultasSST.incidentes(filtros).then(setIncidentes).catch((e) => { fallar(e); setIncidentes([]); }); }
  }, [tipo, filtros]);

  const cambiar = (c: Partial<FiltrosRegistrosSST>) => setFiltros((f) => ({ ...f, ...c }));
  const cambiarPestana = (titulo: string) => {
    setTipo(PESTANAS.find((p) => p.titulo === titulo)!.tipo);
    // Los filtros propios de cada tipo no se arrastran a la otra pestaña.
    setFiltros((f) => ({ ...f, estado: "", severidad: "", tipoNovedad: "", soloCriticas: false }));
  };
  const estados = tipo === "Inspección" ? ESTADOS_INSPECCION_SST : tipo === "Novedad" ? ESTADOS_NOVEDAD_SST : ESTADOS_INCIDENTE_SST;
  const lista = tipo === "Inspección" ? inspecciones : tipo === "Novedad" ? novedades : incidentes;
  const etiqueta = "mb-1 block text-xs font-black uppercase tracking-wider text-slate-400";
  const hayFiltros = Object.values(filtros).some(Boolean);

  return <div>
    <Encabezado titulo="Inspecciones, novedades e incidentes" descripcion="Consulta los registros de la operación para identificar riesgos. Las inspecciones con falla crítica aparecen destacadas.">
      <button className={btnPrimary} onClick={() => setReporte(true)}><Icon name="download" size={18} />Generar reporte</button>
    </Encabezado>

    <div className="mb-4 overflow-x-auto"><Tabs tabs={PESTANAS.map((p) => p.titulo)} value={PESTANAS.find((p) => p.tipo === tipo)!.titulo} onChange={cambiarPestana} /></div>

    {/* Filtros (CA1) */}
    <section className={`${card} mb-4 grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6`}>
      <label className="block"><span className={etiqueta}>Desde</span><input type="date" value={filtros.desde} onChange={(e) => cambiar({ desde: e.target.value })} className={`${input} w-full border-slate-200`} /></label>
      <label className="block"><span className={etiqueta}>Hasta</span><input type="date" value={filtros.hasta} onChange={(e) => cambiar({ hasta: e.target.value })} className={`${input} w-full border-slate-200`} /></label>
      <label className="block"><span className={etiqueta}>Equipo</span><select value={filtros.equipo} onChange={(e) => cambiar({ equipo: e.target.value })} className={`${input} w-full border-slate-200`}><option value="">Todos</option>{opciones.equipos.map((x) => <option key={x}>{x}</option>)}</select></label>
      <label className="block"><span className={etiqueta}>Operario</span><select value={filtros.operario} onChange={(e) => cambiar({ operario: e.target.value })} className={`${input} w-full border-slate-200`}><option value="">Todos</option>{opciones.operarios.map((x) => <option key={x}>{x}</option>)}</select></label>
      <label className="block"><span className={etiqueta}>Estado</span><select value={filtros.estado} onChange={(e) => cambiar({ estado: e.target.value })} className={`${input} w-full border-slate-200`}><option value="">Todos</option>{estados.map((x) => <option key={x}>{x}</option>)}</select></label>
      {tipo === "Incidente" && <label className="block"><span className={etiqueta}>Severidad</span><select value={filtros.severidad} onChange={(e) => cambiar({ severidad: e.target.value as SeveridadSST | "" })} className={`${input} w-full border-slate-200`}><option value="">Todas</option>{SEVERIDADES_SST.map((x) => <option key={x}>{x}</option>)}</select></label>}
      {tipo === "Novedad" && <label className="block"><span className={etiqueta}>Tipo</span><select value={filtros.tipoNovedad} onChange={(e) => cambiar({ tipoNovedad: e.target.value })} className={`${input} w-full border-slate-200`}><option value="">Todos</option>{opciones.tiposNovedad.map((x) => <option key={x}>{x}</option>)}</select></label>}
      {tipo === "Inspección" && <div className="flex items-end"><button aria-pressed={!!filtros.soloCriticas} onClick={() => cambiar({ soloCriticas: !filtros.soloCriticas })} className={`${btnGhost} w-full ${filtros.soloCriticas ? "!border-red-400 !bg-red-50 !text-red-700" : ""}`}><Icon name="warning" size={17} />Solo críticas</button></div>}
    </section>
    {error && <div className="mb-4"><AvisoError texto={error} /></div>}

    {!lista ? <Cargando /> : !lista.length ? <Vacio icono="search" titulo={`No hay ${PESTANAS.find((p) => p.tipo === tipo)!.titulo.toLowerCase()}`} texto={hayFiltros ? "Prueba con otros filtros." : "Cuando se registren, aparecerán aquí."} /> : <>
      <p className="mb-2 text-sm font-bold text-slate-500">{lista.length} {lista.length === 1 ? "registro" : "registros"}</p>
      {tipo === "Inspección" && <TablaInspecciones lista={inspecciones!} onAbrir={(registro) => setSeleccion({ tipo: "Inspección", registro })} />}
      {tipo === "Novedad" && <TablaNovedades lista={novedades!} onAbrir={(registro) => setSeleccion({ tipo: "Novedad", registro })} />}
      {tipo === "Incidente" && <TablaIncidentes lista={incidentes!} onAbrir={(registro) => setSeleccion({ tipo: "Incidente", registro })} />}
    </>}

    {seleccion && <Detalle seleccion={seleccion} onClose={() => setSeleccion(null)} />}
    {reporte && <GenerarReporte filtros={filtros} tipoActual={tipo} usuario={usuario} onClose={() => setReporte(false)} />}
  </div>;
}

const ContadorEvidencias = ({ n }: { n: number }) => n ? <span className="inline-flex items-center gap-1 text-xs font-bold text-slate-500" title={`${n} evidencias`}><Icon name="clipboard" size={14} />{n}</span> : <span className="text-xs text-slate-300">—</span>;

// --- Tablas (escritorio) y tarjetas (celular) ---------------------------------

function TablaInspecciones({ lista, onAbrir }: { lista: InspeccionSST[]; onAbrir: (i: InspeccionSST) => void }) {
  const critica = (i: InspeccionSST) => i.resultado === "Con falla crítica";
  return <>
    <div className={`${card} hidden overflow-hidden md:block`}><table className="w-full">
      <thead className="border-b border-slate-200 bg-slate-50"><tr><th className={th}>Fecha</th><th className={th}>Equipo</th><th className={th}>Operario</th><th className={th}>Resultado</th><th className={th}>Estado</th><th className={th}>Evid.</th></tr></thead>
      <tbody>{lista.map((i) => <tr key={i.id} onClick={() => onAbrir(i)} className={`cursor-pointer border-b border-slate-100 last:border-0 ${critica(i) ? "bg-red-50/60 shadow-[inset_4px_0_0_#dc2626] hover:bg-red-50" : "hover:bg-[#F5B800]/5"}`}>
        <td className={`${td} whitespace-nowrap text-slate-500`}>{fechaHora(i.fecha)}</td>
        <td className={td}><span className="block font-black">{i.equipo}</span><span className="text-xs text-slate-400">{i.tipoEquipo}</span></td>
        <td className={td}>{i.operario}</td>
        <td className={td}>{critica(i) ? <ChipCritico /> : <span className="text-sm text-slate-500">Sin falla crítica</span>}{i.respuestas.some((r) => r.resultado === "No cumple") && <span className="mt-1 block text-xs text-slate-500">{i.respuestas.filter((r) => r.resultado === "No cumple").length} ítem(s) no conformes</span>}</td>
        <td className={td}><Status type={TONO_ESTADO[i.estado]}>{i.estado}</Status></td>
        <td className={td}><ContadorEvidencias n={i.evidencias.length} /></td>
      </tr>)}</tbody>
    </table></div>
    <ul className="space-y-3 md:hidden">{lista.map((i) => <li key={i.id}><button onClick={() => onAbrir(i)} className={`${card} block w-full p-4 text-left ${critica(i) ? "border-red-300 bg-red-50/60" : ""}`}>
      <div className="flex items-start justify-between gap-3"><span><span className="block text-lg font-black">{i.equipo}</span><span className="text-xs font-bold text-slate-400">{fechaHora(i.fecha)} · {i.operario}</span></span><Status type={TONO_ESTADO[i.estado]}>{i.estado}</Status></div>
      <div className="mt-2 flex items-center justify-between">{critica(i) ? <ChipCritico /> : <span className="text-sm text-slate-500">Sin falla crítica</span>}<ContadorEvidencias n={i.evidencias.length} /></div>
    </button></li>)}</ul>
  </>;
}

function TablaNovedades({ lista, onAbrir }: { lista: NovedadSST[]; onAbrir: (n: NovedadSST) => void }) {
  return <>
    <div className={`${card} hidden overflow-hidden md:block`}><table className="w-full">
      <thead className="border-b border-slate-200 bg-slate-50"><tr><th className={th}>Fecha</th><th className={th}>Equipo</th><th className={th}>Novedad</th><th className={th}>Operario</th><th className={th}>Estado</th><th className={th}>Evid.</th></tr></thead>
      <tbody>{lista.map((n) => <tr key={n.id} onClick={() => onAbrir(n)} className="cursor-pointer border-b border-slate-100 last:border-0 hover:bg-[#F5B800]/5">
        <td className={`${td} whitespace-nowrap text-slate-500`}>{fechaHora(n.fecha)}</td>
        <td className={td}><span className="block font-black">{n.equipo}</span><span className="text-xs text-slate-400">{n.tipoEquipo}</span></td>
        <td className={`${td} max-w-sm`}><span className="block text-xs font-black text-slate-500">{n.tipo}</span><span className="block truncate">{n.descripcion}</span></td>
        <td className={td}>{n.operario}</td>
        <td className={td}><Status type={TONO_ESTADO[n.estado]}>{n.estado}</Status></td>
        <td className={td}><ContadorEvidencias n={n.evidencias.length} /></td>
      </tr>)}</tbody>
    </table></div>
    <ul className="space-y-3 md:hidden">{lista.map((n) => <li key={n.id}><button onClick={() => onAbrir(n)} className={`${card} block w-full p-4 text-left`}>
      <div className="flex items-start justify-between gap-3"><span><span className="block text-lg font-black">{n.equipo}</span><span className="text-xs font-bold text-slate-400">{n.tipo} · {fechaHora(n.fecha)}</span></span><Status type={TONO_ESTADO[n.estado]}>{n.estado}</Status></div>
      <p className="mt-2 text-sm text-slate-600">{n.descripcion}</p>
    </button></li>)}</ul>
  </>;
}

function TablaIncidentes({ lista, onAbrir }: { lista: IncidenteSST[]; onAbrir: (i: IncidenteSST) => void }) {
  return <>
    <div className={`${card} hidden overflow-hidden md:block`}><table className="w-full">
      <thead className="border-b border-slate-200 bg-slate-50"><tr><th className={th}>Ocurrió</th><th className={th}>Equipo</th><th className={th}>Descripción</th><th className={th}>Severidad</th><th className={th}>Operario</th><th className={th}>Estado</th><th className={th}>Evid.</th></tr></thead>
      <tbody>{lista.map((i) => <tr key={i.id} onClick={() => onAbrir(i)} className="cursor-pointer border-b border-slate-100 last:border-0 hover:bg-[#F5B800]/5">
        <td className={`${td} whitespace-nowrap text-slate-500`}>{fechaHora(i.ocurridoEn)}</td>
        <td className={td}><span className="block font-black">{i.equipo}</span><span className="text-xs text-slate-400">{i.tipoEquipo}</span></td>
        <td className={`${td} max-w-xs`}><span className="block truncate">{i.descripcion}</span></td>
        <td className={td}><Status type={TONO_SEVERIDAD[i.severidad]}>{i.severidad}</Status></td>
        <td className={td}>{i.operario}</td>
        <td className={td}><Status type={TONO_ESTADO[i.estado]}>{i.estado}</Status></td>
        <td className={td}><ContadorEvidencias n={i.evidencias.length} /></td>
      </tr>)}</tbody>
    </table></div>
    <ul className="space-y-3 md:hidden">{lista.map((i) => <li key={i.id}><button onClick={() => onAbrir(i)} className={`${card} block w-full p-4 text-left`}>
      <div className="flex items-start justify-between gap-3"><span><span className="block text-lg font-black">{i.equipo}</span><span className="text-xs font-bold text-slate-400">{fechaHora(i.ocurridoEn)} · {i.operario}</span></span><Status type={TONO_SEVERIDAD[i.severidad]}>{i.severidad}</Status></div>
      <p className="mt-2 text-sm text-slate-600">{i.descripcion}</p>
      <div className="mt-2"><Status type={TONO_ESTADO[i.estado]}>{i.estado}</Status></div>
    </button></li>)}</ul>
  </>;
}

// --- Detalle (CA2) con evidencias (HU-26) ---------------------------------------

function Detalle({ seleccion, onClose }: { seleccion: Seleccion; onClose: () => void }) {
  const r = seleccion.registro;
  const titulo = `${seleccion.tipo} #${r.id} · ${r.equipo}`;
  return <Drawer title={titulo} subtitle={`${r.tipoEquipo} · ${fechaHora(r.fecha)}`} onClose={onClose} footer={<button className={`${btnGhost} w-full`} onClick={onClose}>Cerrar</button>}>
    <div className="flex flex-wrap items-center gap-2">
      <Status type={TONO_ESTADO[r.estado]}>{r.estado}</Status>
      {seleccion.tipo === "Inspección" && seleccion.registro.resultado === "Con falla crítica" && <ChipCritico />}
      {seleccion.tipo === "Incidente" && <Status type={TONO_SEVERIDAD[seleccion.registro.severidad]}>Severidad {seleccion.registro.severidad.toLowerCase()}</Status>}
    </div>

    {seleccion.tipo === "Inspección" && <DetalleInspeccion i={seleccion.registro} />}
    {seleccion.tipo === "Novedad" && <>
      <dl className="grid grid-cols-2 gap-4"><Dato etiqueta="Tipo">{seleccion.registro.tipo}</Dato><Dato etiqueta="Reportada por">{r.operario}</Dato></dl>
      <div><p className="text-xs font-black uppercase tracking-wider text-slate-400">Descripción</p><p className="mt-1 text-sm">{seleccion.registro.descripcion}</p></div>
      <div><p className="text-xs font-black uppercase tracking-wider text-slate-400">Observación</p><p className="mt-1 text-sm text-slate-600">{seleccion.registro.observacion || "Sin observaciones."}</p></div>
    </>}
    {seleccion.tipo === "Incidente" && <>
      <dl className="grid grid-cols-2 gap-4"><Dato etiqueta="Ocurrió">{fechaHora(seleccion.registro.ocurridoEn)}</Dato><Dato etiqueta="Reportado por">{r.operario}</Dato></dl>
      <div><p className="text-xs font-black uppercase tracking-wider text-slate-400">Descripción</p><p className="mt-1 text-sm">{seleccion.registro.descripcion}</p></div>
    </>}

    <section className="border-t border-slate-200 pt-5">
      <h3 className="mb-3 text-xs font-black uppercase tracking-wider text-slate-400">Evidencias ({r.evidencias.length})</h3>
      <VisorEvidencias evidencias={r.evidencias} />
    </section>
  </Drawer>;
}

function DetalleInspeccion({ i }: { i: InspeccionSST }) {
  const secciones = [...new Set(i.respuestas.map((r) => r.seccion))];
  const noConformes = i.respuestas.filter((r) => r.resultado === "No cumple");
  const tono = { Cumple: "text-emerald-700", "No cumple": "text-red-700", "No aplica": "text-slate-400" } as const;
  return <>
    <dl className="grid grid-cols-2 gap-4"><Dato etiqueta="Operario">{i.operario}</Dato><Dato etiqueta="Lista">{i.lista}</Dato></dl>
    {noConformes.length > 0 && <div className={`rounded-xl p-3 text-sm ${i.resultado === "Con falla crítica" ? "bg-red-50 text-red-800" : "bg-orange-50 text-orange-800"}`}>
      <p className="font-black">{noConformes.length} ítem(s) no conformes</p>
      <p className="mt-0.5">{noConformes.map((r) => r.item).join(", ")}</p>
    </div>}
    <div>
      <p className="mb-2 text-xs font-black uppercase tracking-wider text-slate-400">Respuestas</p>
      <div className="overflow-hidden rounded-xl border border-slate-200">{secciones.map((s) => <div key={s}>
        <p className="bg-slate-50 px-3 py-1.5 text-xs font-black uppercase tracking-wider text-slate-500">{s}</p>
        <ul className="divide-y divide-slate-100">{i.respuestas.filter((r) => r.seccion === s).map((r) => <li key={r.item} className={`px-3 py-2 text-sm ${r.resultado === "No cumple" ? "bg-red-50/50" : ""}`}>
          <div className="flex items-center justify-between gap-3"><span className="flex items-center gap-2 font-bold">{r.item}{r.critico && <span className="rounded bg-slate-100 px-1.5 text-[10px] font-black uppercase text-slate-500">Crítico</span>}</span><span className={`shrink-0 text-xs font-black ${tono[r.resultado]}`}>{r.resultado}</span></div>
          {r.observacion && <p className="mt-1 text-xs text-slate-600">{r.observacion}</p>}
        </li>)}</ul>
      </div>)}</div>
    </div>
    <div><p className="text-xs font-black uppercase tracking-wider text-slate-400">Observación general</p><p className="mt-1 text-sm text-slate-600">{i.observacionGeneral || "Sin observación general."}</p></div>
  </>;
}
