// HU-16: consultar novedades y fallas reportadas · HU-17: evaluarlas o descartarlas.
import { useEffect, useState } from "react";
import { AvisoError, ChipCritico, ChipNovedad, Dato, Encabezado, GaleriaEvidencias, Opciones, TIPO_NOVEDAD, Vacio, fechaHora, irA, useParametrosHash } from "../../components/taller/comunes";
import { Cargando, Drawer, Field, Icon, Tabs, Toast, btnGhost, btnPrimary, card, input, td, textoError, th, type Aviso } from "../../components/ui";
import { taller } from "../../services/taller";
import { ESTADOS_NOVEDAD, TIPOS_MANTENIMIENTO, type Equipo, type FiltrosNovedades, type NovedadTaller, type TipoMantenimiento } from "../../types";
import type { PropsVistaTaller } from "./PanelTaller";

export default function NovedadesTaller({ puedeGestionar }: PropsVistaTaller) {
  const params = useParametrosHash();
  const [filtros, setFiltros] = useState<FiltrosNovedades>(() => ({ estado: (params.get("estado") as FiltrosNovedades["estado"]) ?? "", equipo: "", desde: "", hasta: "" }));
  const [soloCriticas, setSoloCriticas] = useState(false);
  const [novedades, setNovedades] = useState<NovedadTaller[] | null>(null);
  const [equipos, setEquipos] = useState<Equipo[]>([]);
  const [error, setError] = useState("");
  const [aviso, setAviso] = useState<Aviso>(null);
  const abiertaId = Number(params.get("id")) || null;

  useEffect(() => { taller.equipos.listar().then(setEquipos).catch(() => undefined); }, []);
  useEffect(() => {
    setError("");
    taller.novedades.listar(filtros).then(setNovedades).catch((e) => { setError(textoError(e)); setNovedades([]); });
  }, [filtros]);

  const cambiar = (c: Partial<FiltrosNovedades>) => setFiltros((f) => ({ ...f, ...c }));
  const hayFiltros = !!(filtros.equipo || filtros.estado || filtros.desde || filtros.hasta || soloCriticas);
  const visibles = (novedades ?? []).filter((n) => !soloCriticas || n.itemCritico);
  const abrir = (id: number | null) => irA("novedades", id ? { id } : {});
  const actualizar = (n: NovedadTaller) => setNovedades((x) => x?.map((y) => (y.id === n.id ? n : y)) ?? x);

  return <div>
    <Encabezado titulo="Novedades y fallas" descripcion="Reportes de los operarios. Evalúalos para decidir el tipo de mantenimiento o descártalos con una justificación." />

    {/* Filtros (HU-16 CA2) */}
    <section className={`${card} mb-4 grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_160px_160px_auto]`}>
      <label className="block"><span className="mb-1 block text-xs font-black uppercase tracking-wider text-slate-400">Equipo</span>
        <select value={filtros.equipo} onChange={(e) => cambiar({ equipo: e.target.value })} className={`${input} w-full border-slate-200`}><option value="">Todos</option>{equipos.map((e) => <option key={e.codigo} value={e.codigo}>{e.codigo} · {e.tipo}</option>)}</select></label>
      <label className="block"><span className="mb-1 block text-xs font-black uppercase tracking-wider text-slate-400">Estado</span>
        <select value={filtros.estado} onChange={(e) => cambiar({ estado: e.target.value as FiltrosNovedades["estado"] })} className={`${input} w-full border-slate-200`}><option value="">Todos</option>{ESTADOS_NOVEDAD.map((s) => <option key={s}>{s}</option>)}</select></label>
      <label className="block"><span className="mb-1 block text-xs font-black uppercase tracking-wider text-slate-400">Desde</span><input type="date" value={filtros.desde} onChange={(e) => cambiar({ desde: e.target.value })} className={`${input} w-full border-slate-200`} /></label>
      <label className="block"><span className="mb-1 block text-xs font-black uppercase tracking-wider text-slate-400">Hasta</span><input type="date" value={filtros.hasta} onChange={(e) => cambiar({ hasta: e.target.value })} className={`${input} w-full border-slate-200`} /></label>
      <div className="flex items-end gap-2 sm:col-span-2 lg:col-span-1">
        <button aria-pressed={soloCriticas} onClick={() => setSoloCriticas(!soloCriticas)} className={`${btnGhost} flex-1 ${soloCriticas ? "!border-red-400 !bg-red-50 !text-red-700" : ""}`}><Icon name="warning" size={17} />Críticas</button>
        {hayFiltros && <button onClick={() => { setFiltros({ equipo: "", estado: "", desde: "", hasta: "" }); setSoloCriticas(false); }} className={btnGhost} aria-label="Limpiar filtros"><Icon name="x" size={17} /></button>}
      </div>
    </section>
    {error && <div className="mb-4"><AvisoError texto={error} /></div>}

    {/* Lista (HU-16 CA1) */}
    {!novedades ? <Cargando /> : !visibles.length ? <Vacio icono="search" titulo="No hay novedades" texto={hayFiltros ? "Prueba con otros filtros." : "Cuando un operario reporte una falla aparecerá aquí."} /> : <>
      <div className={`${card} hidden overflow-hidden md:block`}><table className="w-full">
        <thead className="border-b border-slate-200 bg-slate-50"><tr><th className={th}>Equipo</th><th className={th}>Descripción</th><th className={th}>Reportada</th><th className={th}>Operario</th><th className={th}>Estado</th></tr></thead>
        <tbody>{visibles.map((n) => <tr key={n.id} onClick={() => abrir(n.id)} className="cursor-pointer border-b border-slate-100 last:border-0 hover:bg-[#F5B800]/5">
          <td className={td}><span className="block font-black">{n.equipo}</span><span className="text-xs text-slate-400">{n.tipoEquipo}</span></td>
          <td className={`${td} max-w-md`}><span className="flex flex-wrap items-center gap-2 text-xs font-black text-slate-500">{TIPO_NOVEDAD[n.tipo]}{n.itemCritico && <ChipCritico />}</span><span className="mt-1 block truncate">{n.descripcion}</span></td>
          <td className={`${td} whitespace-nowrap text-slate-500`}>{fechaHora(n.reportadoEn)}</td>
          <td className={td}>{n.reportadoPor}</td>
          <td className={td}><ChipNovedad estado={n.estado} /></td>
        </tr>)}</tbody>
      </table></div>
      <ul className="space-y-3 md:hidden">{visibles.map((n) => <li key={n.id}><button onClick={() => abrir(n.id)} className={`${card} block w-full p-4 text-left`}>
        <div className="flex items-start justify-between gap-3"><span><span className="block text-lg font-black">{n.equipo}</span><span className="text-xs font-bold text-slate-400">{TIPO_NOVEDAD[n.tipo]}</span></span><ChipNovedad estado={n.estado} /></div>
        {n.itemCritico && <div className="mt-2"><ChipCritico /></div>}
        <p className="mt-2 text-sm text-slate-600">{n.descripcion}</p>
        <p className="mt-2 text-xs text-slate-400">{n.reportadoPor} · {fechaHora(n.reportadoEn)}</p>
      </button></li>)}</ul>
    </>}

    {abiertaId && <DetalleNovedad key={abiertaId} id={abiertaId} puedeGestionar={puedeGestionar} onClose={() => abrir(null)} onCambio={(n, texto) => { actualizar(n); setAviso({ texto }); }} />}
    {aviso && <Toast text={aviso.texto} error={aviso.error} onClose={() => setAviso(null)} />}
  </div>;
}

/** Detalle de una novedad con sus evidencias y la evaluación del jefe de taller (HU-16 CA3, HU-17). */
function DetalleNovedad({ id, puedeGestionar, onClose, onCambio }: { id: number; puedeGestionar: boolean; onClose: () => void; onCambio: (n: NovedadTaller, texto: string) => void }) {
  const [n, setN] = useState<NovedadTaller | null>(null);
  const [modo, setModo] = useState("Evaluar");
  const [tipo, setTipo] = useState<TipoMantenimiento | "">("");
  const [descripcion, setDescripcion] = useState("");
  const [justificacion, setJustificacion] = useState("");
  const [error, setError] = useState("");
  const [guardando, setGuardando] = useState(false);
  useEffect(() => { taller.novedades.obtener(id).then(setN).catch((e) => setError(textoError(e))); }, [id]);

  const evaluable = !!n && n.estado === "Reportada" && puedeGestionar;
  const programable = !!n && puedeGestionar && (n.estado === "Reportada" || n.estado === "Evaluada") && n.mantenimientoId === null;

  const guardar = async () => {
    if (!n) return;
    setError("");
    if (modo === "Evaluar" && !tipo) return setError("Elige el tipo de mantenimiento.");
    if (modo === "Evaluar" && !descripcion.trim()) return setError("Describe la evaluación.");
    if (modo === "Descartar" && !justificacion.trim()) return setError("La justificación es obligatoria para descartar.");
    setGuardando(true);
    try {
      const x = modo === "Evaluar" ? await taller.novedades.evaluar(n.id, { tipoMantenimiento: tipo as TipoMantenimiento, descripcion }) : await taller.novedades.descartar(n.id, justificacion);
      setN(x); onCambio(x, modo === "Evaluar" ? "Novedad evaluada." : "Novedad descartada.");
    } catch (e) { setError(textoError(e)); }
    finally { setGuardando(false); }
  };

  const pie = !n ? <button className={`${btnGhost} flex-1`} onClick={onClose}>Cerrar</button>
    : evaluable ? <><button className={`${btnGhost} flex-1`} onClick={onClose}>Cerrar</button><button disabled={guardando} className={`${btnPrimary} flex-1 ${modo === "Descartar" ? "!bg-red-600 !text-white" : ""}`} onClick={() => void guardar()}>{guardando ? "Guardando…" : modo === "Evaluar" ? "Guardar evaluación" : "Descartar novedad"}</button></>
    : programable ? <><button className={`${btnGhost} flex-1`} onClick={onClose}>Cerrar</button><button className={`${btnPrimary} flex-1`} onClick={() => irA("mantenimientos", { nuevo: 1, novedad: n.id, equipo: n.equipo })}><Icon name="wrench" size={18} />Programar mantenimiento</button></>
    : n.mantenimientoId !== null ? <><button className={`${btnGhost} flex-1`} onClick={onClose}>Cerrar</button><button className={`${btnPrimary} flex-1`} onClick={() => irA("mantenimientos", { id: n.mantenimientoId! })}>Ver mantenimiento #{n.mantenimientoId}</button></>
    : <button className={`${btnGhost} flex-1`} onClick={onClose}>Cerrar</button>;

  return <Drawer title={n ? `Novedad #${n.id} · ${n.equipo}` : "Novedad"} subtitle={n ? `${TIPO_NOVEDAD[n.tipo]} · ${n.tipoEquipo}` : undefined} onClose={onClose} footer={pie}>
    {!n ? (error ? <AvisoError texto={error} /> : <Cargando />) : <>
      <div className="flex flex-wrap items-center gap-2"><ChipNovedad estado={n.estado} />{n.itemCritico && <ChipCritico />}</div>
      {n.itemCritico && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-800">Se originó por un ítem crítico de la inspección: <strong>{n.itemCritico}</strong>.</p>}
      <dl className="grid grid-cols-2 gap-4"><Dato etiqueta="Reportada por">{n.reportadoPor}</Dato><Dato etiqueta="Fecha">{fechaHora(n.reportadoEn)}</Dato></dl>
      <div><p className="text-xs font-black uppercase tracking-wider text-slate-400">Descripción</p><p className="mt-1 text-sm">{n.descripcion}</p>{n.observacion && <p className="mt-2 text-sm text-slate-500">{n.observacion}</p>}</div>
      <div><p className="mb-2 text-xs font-black uppercase tracking-wider text-slate-400">Evidencias</p><GaleriaEvidencias evidencias={n.evidencias} /></div>

      {n.evaluacion && <div className={`rounded-xl p-4 text-sm ${n.evaluacion.descartada ? "bg-red-50 text-red-900" : "bg-slate-50"}`}>
        <p className="font-black">{n.evaluacion.descartada ? "Descartada" : `Evaluación · ${n.evaluacion.tipoMantenimiento}`}</p>
        <p className="mt-1">{n.evaluacion.descripcion}</p>
        <p className="mt-2 text-xs text-slate-500">{n.evaluacion.evaluadoPor} · {fechaHora(n.evaluacion.evaluadoEn)}</p>
      </div>}

      {evaluable && <div className="space-y-4 border-t border-slate-200 pt-5">
        <Tabs completo tabs={["Evaluar", "Descartar"]} value={modo} onChange={(t) => { setModo(t); setError(""); }} />
        {modo === "Evaluar" ? <>
          <Field label="Tipo de mantenimiento"><Opciones etiqueta="Tipo de mantenimiento" opciones={TIPOS_MANTENIMIENTO} valor={tipo} onCambio={setTipo} /></Field>
          <Field label="Evaluación"><textarea value={descripcion} onChange={(e) => setDescripcion(e.target.value)} className={`${input} min-h-24 w-full resize-y border-slate-200 py-3`} placeholder="Diagnóstico y qué hay que hacer" /></Field>
        </> : <Field label="Justificación"><textarea value={justificacion} onChange={(e) => setJustificacion(e.target.value)} className={`${input} min-h-24 w-full resize-y border-slate-200 py-3`} placeholder="Por qué no requiere mantenimiento" /></Field>}
        {error && <AvisoError texto={error} />}
      </div>}
    </>}
  </Drawer>;
}
