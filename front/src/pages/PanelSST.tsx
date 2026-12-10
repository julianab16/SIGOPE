import { useEffect, useState } from "react";
import { Icon, Marca, type IconName } from "../components/ui";
import NotificationBell from "../components/NotificationBell";
import AlertasCriticas from "./AlertasCriticas";
import DocumentosAsociados from "./DocumentosAsociados";
import ConsultaRegistrosSST from "./sst/ConsultaRegistrosSST";
import EstadisticasSST from "./sst/EstadisticasSST";
import SeguimientoSST from "./SeguimientoSST";
import type { Sesion } from "../types";

type Props = { sesion: Sesion; onSalir: () => void };
type View = { id: string; title: string; icon: IconName; component: () => JSX.Element };

export default function PanelSST({ sesion, onSalir }: Props) {
  const puedeConsultarDocumentos = sesion.esAdmin || ["Solo ver", "Ver y gestionar"].includes(sesion.permisos.Documentos);
  const puedeGestionarSST = sesion.esAdmin || sesion.permisos["Seguimiento SST"] === "Ver y gestionar";
  const vistas: View[] = [
    { id: "sst", title: "Seguimiento SST", icon: "shield", component: () => <SeguimientoSST puedeGestionar={puedeGestionarSST} /> },
    { id: "consultas", title: "Inspecciones y reportes", icon: "search", component: () => <ConsultaRegistrosSST usuario={sesion.nombre} /> },
    { id: "estadisticas", title: "Estadísticas", icon: "chart", component: EstadisticasSST },
    { id: "alertas", title: "Alertas críticas", icon: "warning", component: AlertasCriticas },
    ...(puedeConsultarDocumentos ? [{ id: "documentos", title: "Documentos", icon: "clipboard" as const, component: DocumentosAsociados }] : []),
  ];
  const leerHash = () => vistas.find((vista) => vista.id === location.hash.slice(1).split("?")[0])?.id ?? vistas[0].id;
  const [vista, setVista] = useState(leerHash);
  const [menu, setMenu] = useState(false);

  useEffect(() => {
    const f = () => { setVista(leerHash()); setMenu(false); };
    window.addEventListener("hashchange", f);
    return () => window.removeEventListener("hashchange", f);
  }, [vistas.length]);

  const ir = (id: string) => {
    location.hash = id;
    setVista(id);
    setMenu(false);
    window.scrollTo({ top: 0 });
  };
  const actual = vistas.find((item) => item.id === vista) ?? vistas[0];
  const Vista = actual.component;
  const iniciales = sesion.nombre.split(" ").map((word) => word[0]).slice(0, 2).join("");

  return <div className="min-h-screen bg-[#F5F6F7]">
    {menu && <div className="fixed inset-0 z-30 bg-slate-900/50 lg:hidden" onClick={() => setMenu(false)} />}
    <aside className={`fixed inset-y-0 left-0 z-40 flex w-[272px] flex-col overflow-y-auto bg-[#242424] p-5 text-white transition-transform lg:translate-x-0 ${menu ? "translate-x-0" : "-translate-x-full"}`}>
      <div className="px-2 py-2"><Marca /></div>
      <p className="mt-8 px-3 text-[10px] font-black uppercase tracking-[0.18em] text-white/35">Seguridad y salud en el trabajo</p>
      <nav className="mt-3 space-y-1">{vistas.map((item) => <button key={item.id} onClick={() => ir(item.id)} aria-current={vista === item.id ? "page" : undefined} className={`flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-left text-sm font-bold ${vista === item.id ? "bg-[#F5B800] text-[#2B2B2B]" : "text-white/65 hover:bg-white/5 hover:text-white"}`}><Icon name={item.icon} size={20} />{item.title}</button>)}</nav>
      <div className="mt-auto border-t border-white/10 pt-4"><div className="flex items-center gap-3 p-3"><span className="grid size-10 place-items-center rounded-full bg-[#F5B800] font-black text-[#2B2B2B]">{iniciales}</span><span className="min-w-0 flex-1"><span className="block truncate text-sm font-black">{sesion.nombre}</span><span className="block text-xs text-white/45">{sesion.rol}</span></span><button onClick={onSalir} title="Cerrar sesión" aria-label="Cerrar sesión" className="grid size-10 place-items-center rounded-lg text-white/60 hover:bg-white/5 hover:text-white"><Icon name="logout" size={18} /></button></div></div>
    </aside>
    <main className="min-h-screen lg:ml-[272px]">
      <header className="sticky top-0 z-20 flex h-[72px] items-center justify-between gap-3 border-b border-slate-200 bg-white/95 px-4 backdrop-blur sm:h-[84px] sm:px-8">
        <button aria-label="Abrir menú" onClick={() => setMenu(true)} className="grid size-11 shrink-0 place-items-center rounded-xl border border-slate-200 lg:hidden"><Icon name="menu" size={22} /></button>
        <div className="min-w-0 flex-1"><p className="text-xs font-black uppercase tracking-wider text-[#8A6500]">SIGOPE · SST</p><h1 className="mt-1 truncate text-lg font-black text-[#2B2B2B] sm:text-2xl">{actual.title}</h1></div>
        <div className="flex items-center gap-3"><NotificationBell /><div className="hidden text-right sm:block"><p className="text-sm font-black">{sesion.nombre}</p><p className="text-xs text-slate-400">{sesion.rol}</p></div><span className="grid size-10 place-items-center rounded-full bg-[#2B2B2B] text-xs font-black text-white">{iniciales}</span></div>
      </header>
      <div className="p-4 sm:p-6 lg:p-8"><Vista key={actual.id} /></div>
    </main>
  </div>;
}
