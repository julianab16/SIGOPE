import { useEffect, useState } from "react";
import { Cargando, Icon, btnGhost, card, textoError } from "../components/ui";
import { suiteApi, type CriticalAlert } from "../services/suite";

const fechaHora = (iso: string) => new Date(iso).toLocaleString("es-CO", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });

export default function AlertasCriticas({ vistaTaller = false }: { vistaTaller?: boolean } = {}) {
  const [alertas, setAlertas] = useState<CriticalAlert[]>([]);
  const [filtro, setFiltro] = useState<"activas" | "atendidas" | "todas">("activas");
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState("");

  const cargar = async () => {
    setError("");
    try {
      const resultado = filtro === "activas"
        ? await suiteApi.criticalAlerts.active()
        : await suiteApi.criticalAlerts.list(filtro === "atendidas" ? "atendida" : undefined);
      setAlertas(resultado);
    } catch (e) {
      setError(textoError(e));
    } finally {
      setCargando(false);
    }
  };

  useEffect(() => { void cargar(); }, [filtro]);

  return <section>
    <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div><h2 className="text-2xl font-black">Alertas tempranas críticas</h2><p className="mt-1 text-sm text-slate-500">Las fallas críticas reportadas en las inspecciones permanecen destacadas hasta que se atienden.</p></div>
      <div className="flex gap-2"><select aria-label="Filtrar alertas" value={filtro} onChange={(e) => setFiltro(e.target.value as typeof filtro)} className="min-h-12 rounded-xl border-2 border-slate-200 bg-white px-3 text-sm font-bold"><option value="activas">Activas</option><option value="atendidas">Atendidas</option><option value="todas">Todas</option></select><button className={btnGhost} onClick={() => { setCargando(true); void cargar(); }}><Icon name="history" size={18} />Actualizar</button></div>
    </div>
    {error && <p role="alert" className="mb-4 rounded-xl bg-red-50 p-4 text-sm font-bold text-red-700">{error}</p>}
    {cargando ? <Cargando /> : alertas.length === 0
      ? <div className={`${card} p-8 text-center`}><span className="mx-auto grid size-12 place-items-center rounded-full bg-emerald-50 text-emerald-600"><Icon name="check" size={24} /></span><p className="mt-3 font-black">No hay alertas {filtro === "activas" ? "críticas activas" : filtro === "atendidas" ? "atendidas" : "registradas"}</p><p className="mt-1 text-sm text-slate-500">Las alertas correspondientes al filtro aparecerán aquí.</p></div>
      : <div className="grid gap-4 lg:grid-cols-2">{alertas.map((alerta) => <article key={alerta.id} className={`${card} border-red-200 p-5`}>
        <div className="flex items-start gap-3"><span className="grid size-10 shrink-0 place-items-center rounded-xl bg-red-50 text-red-600"><Icon name="warning" /></span><div className="min-w-0 flex-1"><p className="font-black text-red-800">Falla crítica · {alerta.equipment_code}</p><p className="mt-1 text-sm text-slate-500">{alerta.equipment_type_name} · {fechaHora(alerta.triggered_at)}</p></div><span className={`rounded-full px-3 py-1 text-xs font-black ${alerta.status === "atendida" ? "bg-emerald-100 text-emerald-700" : "bg-red-100 text-red-700"}`}>{alerta.status_display}</span></div>
        <div className="mt-4"><p className="text-xs font-black uppercase text-slate-400">Ítems no conformes</p>{alerta.failed_items.length ? <ul className="mt-2 space-y-1 text-sm text-slate-700">{alerta.failed_items.map((item, index) => <li key={`${item.item_identifier ?? item.identifier ?? ""}-${index}`}>• <span className="font-bold">{item.item_text ?? item.name ?? item.text ?? item.item_identifier ?? item.identifier ?? "Ítem crítico"}</span>{item.notes ? <span className="text-slate-500"> — {item.notes}</span> : null}</li>)}</ul> : <p className="mt-2 text-sm text-slate-500">La inspección tuvo resultado crítico, sin un ítem específico registrado.</p>}</div>
        <p className="mt-4 text-xs text-slate-500">Reportada por {alerta.reported_by_name}.{alerta.status === "atendida" ? (alerta.attended_by_name ? ` Atendida por ${alerta.attended_by_name}${alerta.attended_at ? ` el ${fechaHora(alerta.attended_at)}` : ""}.` : "") : " Se atiende al registrar seguimiento SST o al evaluar una novedad o programar un mantenimiento del equipo en el taller."}</p>
        {vistaTaller && <button className="mt-4 text-xs font-black text-[#8A6500] underline" onClick={() => { location.hash = `novedades?equipo=${encodeURIComponent(alerta.equipment_code)}`; }}>Consultar novedades del equipo</button>}
      </article>)}</div>}
  </section>;
}
