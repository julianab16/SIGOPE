// HU-24: historial de mantenimiento de un equipo, con filtros por fechas y tipo.
// El detalle reutiliza DetalleMantenimiento en modo solo lectura (actividades, repuestos y evidencias).
import { useEffect, useState } from "react";
import DetalleMantenimiento from "../../components/taller/DetalleMantenimiento";
import { AvisoError, ChipEquipo, ChipMantenimiento, ChipPrioridad, Encabezado, Vacio, fechaCorta, irA, useParametrosHash } from "../../components/taller/comunes";
import { Cargando, Icon, btnGhost, card, input, textoError } from "../../components/ui";
import { taller } from "../../services/taller";
import { TIPOS_MANTENIMIENTO, type Equipo, type FiltrosHistorial, type Mantenimiento } from "../../types";
import type { PropsVistaTaller } from "./PanelTaller";

export default function HistorialEquipos(_: PropsVistaTaller) {
  const params = useParametrosHash();
  const codigo = params.get("equipo") ?? "";
  const detalleId = Number(params.get("id")) || null;
  const [equipos, setEquipos] = useState<Equipo[] | null>(null);
  const [buscar, setBuscar] = useState("");
  const [filtros, setFiltros] = useState<FiltrosHistorial>({ desde: "", hasta: "", tipo: "" });
  const [historial, setHistorial] = useState<Mantenimiento[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => { taller.equipos.listar().then(setEquipos).catch((e) => setError(textoError(e))); }, []);
  useEffect(() => {
    if (!codigo) return;
    setHistorial(null); setError("");
    taller.mantenimientos.historialEquipo(codigo, filtros).then(setHistorial).catch((e) => { setError(textoError(e)); setHistorial([]); });
  }, [codigo, filtros]);

  if (codigo && detalleId) return <DetalleMantenimiento key={detalleId} id={detalleId} editable={false} textoVolver={`Volver al historial de ${codigo}`} onVolver={() => irA("historial", { equipo: codigo })} />;

  const equipo = equipos?.find((e) => e.codigo === codigo);
  const texto = buscar.trim().toLowerCase();
  const visibles = (equipos ?? []).filter((e) => !texto || e.codigo.toLowerCase().includes(texto) || e.tipo.toLowerCase().includes(texto) || e.marca.toLowerCase().includes(texto));

  return <div>
    <Encabezado titulo="Historial de equipos" descripcion="Elige un equipo para ver su trayectoria de mantenimientos y decidir con base en ella." />
    <div className="grid gap-6 lg:grid-cols-[320px_1fr]">
      {/* Selector de equipo: en celular se oculta cuando ya hay uno elegido */}
      <aside className={`${card} self-start overflow-hidden ${codigo ? "hidden lg:block" : ""}`}>
        <div className="border-b border-slate-100 p-3"><div className="relative"><Icon name="search" size={18} className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" /><input aria-label="Buscar equipo" value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="Buscar equipo" className={`${input} w-full border-slate-200 pl-11`} /></div></div>
        {!equipos ? <Cargando /> : <ul className="max-h-[65vh] overflow-y-auto">{visibles.map((e) => <li key={e.codigo}>
          <button onClick={() => irA("historial", { equipo: e.codigo })} aria-current={e.codigo === codigo ? "true" : undefined} className={`flex w-full items-center justify-between gap-3 border-l-4 px-4 py-3 text-left ${e.codigo === codigo ? "border-[#F5B800] bg-[#F5B800]/10" : "border-transparent hover:bg-slate-50"}`}>
            <span className="min-w-0"><span className="block font-black">{e.codigo}</span><span className="block truncate text-xs text-slate-400">{e.tipo} · {e.marca}</span></span>
            {e.estado !== "Disponible" && <ChipEquipo estado={e.estado} />}
          </button>
        </li>)}</ul>}
      </aside>

      <section className="min-w-0">
        {!codigo ? <Vacio icono="history" titulo="Elige un equipo" texto="Verás sus mantenimientos del más reciente al más antiguo." /> : <>
          <button onClick={() => irA("historial")} className={`${btnGhost} mb-4 lg:hidden`}><span className="rotate-180"><Icon name="arrow" size={18} /></span>Cambiar equipo</button>
          <div className={`${card} mb-4 flex flex-wrap items-center justify-between gap-3 p-5`}>
            <div><h3 className="text-2xl font-black">{codigo}</h3><p className="text-sm text-slate-500">{equipo ? `${equipo.tipo} · ${equipo.marca}${equipo.horometro ? ` · ${equipo.horometro} h` : ""}` : ""}</p></div>
            {equipo && <ChipEquipo estado={equipo.estado} />}
          </div>
          <div className={`${card} mb-4 grid gap-3 p-4 sm:grid-cols-3`}>
            <label className="block"><span className="mb-1 block text-xs font-black uppercase tracking-wider text-slate-400">Desde</span><input type="date" value={filtros.desde} onChange={(e) => setFiltros({ ...filtros, desde: e.target.value })} className={`${input} w-full border-slate-200`} /></label>
            <label className="block"><span className="mb-1 block text-xs font-black uppercase tracking-wider text-slate-400">Hasta</span><input type="date" value={filtros.hasta} onChange={(e) => setFiltros({ ...filtros, hasta: e.target.value })} className={`${input} w-full border-slate-200`} /></label>
            <label className="block"><span className="mb-1 block text-xs font-black uppercase tracking-wider text-slate-400">Tipo</span><select value={filtros.tipo} onChange={(e) => setFiltros({ ...filtros, tipo: e.target.value as FiltrosHistorial["tipo"] })} className={`${input} w-full border-slate-200`}><option value="">Todos</option>{TIPOS_MANTENIMIENTO.map((t) => <option key={t}>{t}</option>)}</select></label>
          </div>
          {error && <div className="mb-4"><AvisoError texto={error} /></div>}
          {!historial ? <Cargando /> : !historial.length ? <Vacio icono="history" titulo="Sin mantenimientos" texto="Este equipo no tiene mantenimientos con esos filtros." /> : <>
            <Resumen historial={historial} />
            <ol className="relative mt-4 space-y-4 before:absolute before:bottom-4 before:left-[19px] before:top-4 before:w-0.5 before:bg-slate-200">
              {historial.map((m) => <li key={m.id} className="relative flex gap-4">
                <span className={`relative z-10 mt-4 grid size-10 shrink-0 place-items-center rounded-full ring-4 ring-[#F5F6F7] ${m.tipo === "Correctivo" ? "bg-[#2B2B2B] text-[#F5B800]" : "bg-[#F5B800] text-[#2B2B2B]"}`}><Icon name="wrench" size={18} /></span>
                <button onClick={() => irA("historial", { equipo: codigo, id: m.id })} className={`${card} min-w-0 flex-1 p-4 text-left transition hover:border-[#F5B800] sm:p-5`}>
                  <div className="flex flex-wrap items-center justify-between gap-2"><span className="flex flex-wrap items-center gap-2"><span className="font-black">{m.tipo}</span><ChipPrioridad prioridad={m.prioridad} /></span><ChipMantenimiento estado={m.estado} /></div>
                  <p className="mt-2 text-sm text-slate-600">{m.descripcion || "Sin descripción"}</p>
                  <div className="mt-3 grid gap-1 text-xs text-slate-500 sm:grid-cols-3">
                    <span><strong className="text-slate-700">Programado:</strong> {fechaCorta(m.fechaProgramada)}</span>
                    <span><strong className="text-slate-700">Cierre:</strong> {m.finalizadoEn ? fechaCorta(m.finalizadoEn) : m.estado === "Cancelado" ? "Cancelado" : "—"}</span>
                    <span className="truncate"><strong className="text-slate-700">Responsables:</strong> {m.responsables.map((r) => r.nombre).join(", ") || "—"}</span>
                  </div>
                  <p className="mt-2 text-xs font-bold text-slate-400">{m.actividades.length} actividades · {m.materiales.length} repuestos · {m.evidencias.length} evidencias</p>
                </button>
              </li>)}
            </ol>
          </>}
        </>}
      </section>
    </div>
  </div>;
}

function Resumen({ historial }: { historial: Mantenimiento[] }) {
  const finalizados = historial.filter((m) => m.estado === "Finalizado");
  const ultimo = finalizados.map((m) => m.finalizadoEn ?? "").sort().pop();
  const datos = [
    { etiqueta: "Mantenimientos", valor: String(historial.length) },
    { etiqueta: "Correctivos", valor: String(historial.filter((m) => m.tipo === "Correctivo").length) },
    { etiqueta: "Preventivos", valor: String(historial.filter((m) => m.tipo === "Preventivo").length) },
    { etiqueta: "Último cierre", valor: ultimo ? fechaCorta(ultimo) : "—" },
  ];
  return <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">{datos.map((d) => <div key={d.etiqueta} className={`${card} p-4`}><p className="text-xl font-black">{d.valor}</p><p className="text-xs font-bold text-slate-500">{d.etiqueta}</p></div>)}</div>;
}
