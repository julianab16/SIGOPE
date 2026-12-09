// HU-18 a HU-23: lista priorizada de mantenimientos, programación y detalle de cada uno.
import { useEffect, useState } from "react";
import DetalleMantenimiento from "../../components/taller/DetalleMantenimiento";
import FormularioMantenimiento from "../../components/taller/FormularioMantenimiento";
import { AvisoError, ChipMantenimiento, ChipPrioridad, Encabezado, Vacio, fechaCorta, hoy, irA, useParametrosHash } from "../../components/taller/comunes";
import { Cargando, Icon, Tabs, Toast, btnPrimary, card, input, td, textoError, th, type Aviso } from "../../components/ui";
import { taller } from "../../services/taller";
import { PRIORIDADES, TIPOS_MANTENIMIENTO, type Equipo, type EstadoMantenimiento, type Mantenimiento, type NovedadTaller, type Prioridad, type TipoMantenimiento } from "../../types";
import type { PropsVistaTaller } from "./PanelTaller";

// Una pestaña por estado (más "Todos"): un mantenimiento aparece solo en la de su estado.
const PESTANAS: Record<string, EstadoMantenimiento[]> = {
  Programados: ["Programado"],
  "En ejecución": ["En ejecución"],
  Finalizados: ["Finalizado"],
  Cancelados: ["Cancelado"],
  Todos: ["Programado", "En ejecución", "Finalizado", "Cancelado"],
};

export default function MantenimientosTaller({ puedeGestionar }: PropsVistaTaller) {
  const params = useParametrosHash();
  const [lista, setLista] = useState<Mantenimiento[] | null>(null);
  const [equipos, setEquipos] = useState<Equipo[]>([]);
  const [novedades, setNovedades] = useState<NovedadTaller[]>([]);
  const [pestana, setPestana] = useState(() => (params.get("pestana") && PESTANAS[params.get("pestana")!] ? params.get("pestana")! : "Programados"));
  const [prioridad, setPrioridad] = useState<Prioridad | "">("");
  const [tipo, setTipo] = useState<TipoMantenimiento | "">("");
  const [buscar, setBuscar] = useState("");
  const [error, setError] = useState("");
  const [aviso, setAviso] = useState<Aviso>(null);

  const cargar = () => Promise.all([taller.mantenimientos.listar(), taller.equipos.listar(), taller.novedades.listar()])
    .then(([m, e, n]) => { setLista(m); setEquipos(e); setNovedades(n); })
    .catch((e) => setError(textoError(e)));
  useEffect(() => { void cargar(); }, []);

  const detalleId = Number(params.get("id")) || null;
  const nuevo = params.get("nuevo") === "1" && puedeGestionar;

  if (detalleId) return <>
    <DetalleMantenimiento key={detalleId} id={detalleId} editable={puedeGestionar} onVolver={() => { irA("mantenimientos"); void cargar(); }}
      onCambio={(m) => setLista((x) => x?.map((y) => (y.id === m.id ? m : y)) ?? x)} />
    {aviso && <Toast text={aviso.texto} error={aviso.error} onClose={() => setAviso(null)} />}
  </>;

  const cerrado = (id: number) => { const m = lista?.find((x) => x.id === id); return !m || m.estado === "Finalizado" || m.estado === "Cancelado"; };
  const disponibles = novedades.filter((n) => (n.estado === "Reportada" || n.estado === "Evaluada") && (n.mantenimientoId === null || cerrado(n.mantenimientoId)));
  const texto = buscar.trim().toLowerCase();
  const visibles = (lista ?? []).filter((m) => PESTANAS[pestana].includes(m.estado) && (!prioridad || m.prioridad === prioridad) && (!tipo || m.tipo === tipo)
    && (!texto || m.equipo.toLowerCase().includes(texto) || m.descripcion.toLowerCase().includes(texto) || m.responsables.some((r) => r.nombre.toLowerCase().includes(texto))));
  const cuenta = (p: string) => (lista ?? []).filter((m) => PESTANAS[p].includes(m.estado)).length;
  const vencido = (m: Mantenimiento) => m.estado === "Programado" && m.fechaProgramada < hoy();

  return <div>
    <Encabezado titulo="Mantenimientos" descripcion="Ordenados por prioridad y fecha programada. Abre uno para asignar responsables, registrar el trabajo o cambiar su estado.">
      {puedeGestionar && <button className={btnPrimary} onClick={() => irA("mantenimientos", { nuevo: 1 })}><Icon name="plus" size={18} />Programar mantenimiento</button>}
    </Encabezado>

    <div className="mb-4 overflow-x-auto"><Tabs tabs={Object.keys(PESTANAS)} value={pestana} onChange={setPestana} /></div>
    <section className={`${card} mb-4 grid gap-3 p-4 sm:grid-cols-[1fr_180px_180px]`}>
      <div className="relative"><Icon name="search" size={18} className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" /><input aria-label="Buscar" value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="Buscar por equipo, descripción o responsable" className={`${input} w-full border-slate-200 pl-11`} /></div>
      <select aria-label="Prioridad" value={prioridad} onChange={(e) => setPrioridad(e.target.value as Prioridad | "")} className={`${input} border-slate-200`}><option value="">Toda prioridad</option>{PRIORIDADES.map((p) => <option key={p}>{p}</option>)}</select>
      <select aria-label="Tipo" value={tipo} onChange={(e) => setTipo(e.target.value as TipoMantenimiento | "")} className={`${input} border-slate-200`}><option value="">Todo tipo</option>{TIPOS_MANTENIMIENTO.map((t) => <option key={t}>{t}</option>)}</select>
    </section>
    {error && <div className="mb-4"><AvisoError texto={error} /></div>}

    {!lista ? <Cargando /> : !visibles.length ? <Vacio icono="wrench" titulo={`Sin mantenimientos ${pestana === "Todos" ? "" : pestana.toLowerCase()}`} texto={puedeGestionar ? "Programa uno nuevo o cambia los filtros." : "Cambia los filtros para ver otros."} /> : <>
      <p className="mb-2 text-sm font-bold text-slate-500">{visibles.length} de {cuenta(pestana)}</p>
      <div className={`${card} hidden overflow-hidden md:block`}><table className="w-full">
        <thead className="border-b border-slate-200 bg-slate-50"><tr><th className={th}>Prioridad</th><th className={th}>Equipo</th><th className={th}>Trabajo</th><th className={th}>Fecha</th><th className={th}>Responsables</th><th className={th}>Estado</th></tr></thead>
        <tbody>{visibles.map((m) => <tr key={m.id} onClick={() => irA("mantenimientos", { id: m.id })} className="cursor-pointer border-b border-slate-100 last:border-0 hover:bg-[#F5B800]/5">
          <td className={td}><ChipPrioridad prioridad={m.prioridad} /></td>
          <td className={td}><span className="block font-black">{m.equipo}</span><span className="text-xs text-slate-400">{m.tipoEquipo}</span></td>
          <td className={`${td} max-w-xs`}><span className="block text-xs font-black text-slate-500">{m.tipo}{m.novedadId !== null && ` · Novedad #${m.novedadId}`}</span><span className="block truncate">{m.descripcion || "Sin descripción"}</span></td>
          <td className={`${td} whitespace-nowrap`}><span className={vencido(m) ? "font-black text-red-600" : ""}>{fechaCorta(m.fechaProgramada)}</span>{vencido(m) && <span className="block text-xs font-bold text-red-500">Vencido</span>}</td>
          <td className={td}>{m.responsables.length ? m.responsables.map((r) => r.nombre).join(", ") : <span className="font-bold text-orange-600">Sin asignar</span>}</td>
          <td className={td}><ChipMantenimiento estado={m.estado} /></td>
        </tr>)}</tbody>
      </table></div>
      <ul className="space-y-3 md:hidden">{visibles.map((m) => <li key={m.id}><button onClick={() => irA("mantenimientos", { id: m.id })} className={`${card} block w-full p-4 text-left`}>
        <div className="flex items-start justify-between gap-3"><span><span className="flex items-center gap-2 text-lg font-black">{m.equipo}<ChipPrioridad prioridad={m.prioridad} /></span><span className="text-xs font-bold text-slate-400">{m.tipo} · {m.tipoEquipo}</span></span><ChipMantenimiento estado={m.estado} /></div>
        <p className="mt-2 text-sm text-slate-600">{m.descripcion || "Sin descripción"}</p>
        <div className="mt-3 flex flex-wrap justify-between gap-2 text-xs font-bold"><span className={vencido(m) ? "text-red-600" : "text-slate-500"}><Icon name="calendar" size={13} className="mr-1 inline" />{fechaCorta(m.fechaProgramada)}{vencido(m) && " · Vencido"}</span><span className={m.responsables.length ? "text-slate-500" : "text-orange-600"}>{m.responsables.length ? m.responsables.map((r) => r.nombre).join(", ") : "Sin asignar"}</span></div>
      </button></li>)}</ul>
    </>}

    {nuevo && lista && <FormularioMantenimiento equipos={equipos} novedades={disponibles}
      inicial={{ ...(params.get("equipo") ? { equipo: params.get("equipo")! } : {}), ...(params.get("novedad") ? { novedadId: Number(params.get("novedad")) } : {}),
        ...(() => { const n = disponibles.find((x) => x.id === Number(params.get("novedad"))); return n ? { descripcion: n.evaluacion?.descripcion || n.descripcion, ...(n.evaluacion?.tipoMantenimiento ? { tipo: n.evaluacion.tipoMantenimiento } : {}), ...(n.itemCritico ? { prioridad: "Alta" as const } : {}) } : {}; })() }}
      onClose={() => irA("mantenimientos")}
      onCreado={(m) => { setAviso({ texto: `Mantenimiento #${m.id} programado. Asigna los responsables.` }); setLista((x) => [...(x ?? []), m]); irA("mantenimientos", { id: m.id }); }} />}
    {aviso && <Toast text={aviso.texto} error={aviso.error} onClose={() => setAviso(null)} />}
  </div>;
}
