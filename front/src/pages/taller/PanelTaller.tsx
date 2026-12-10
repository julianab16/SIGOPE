// Panel propio del Jefe de Taller: menú, encabezado y navegación entre sus vistas.
// Es independiente del panel de administración y del de operación.
import { useEffect, useState } from "react";
import { Icon, Marca, type IconName } from "../../components/ui";
import NotificationBell from "../../components/NotificationBell";
import { fijarUsuarioActual } from "../../services/taller";
import type { Sesion } from "../../types";
import AlertasCriticas from "../AlertasCriticas";
import DocumentosAsociados from "../DocumentosAsociados";
import SeguimientoSST from "../SeguimientoSST";
import EstadisticasTaller from "./EstadisticasTaller";
import HistorialEquipos from "./HistorialEquipos";
import InicioTaller from "./InicioTaller";
import MantenimientosTaller from "./MantenimientosTaller";
import NovedadesTaller from "./NovedadesTaller";

/** Lo que recibe cada vista del taller. */
export type PropsVistaTaller = { puedeGestionar: boolean };

const documentosTaller = (_: PropsVistaTaller) => <DocumentosAsociados />;
const alertasTaller = (_: PropsVistaTaller) => <AlertasCriticas vistaTaller />;
const seguimientoTaller = ({ puedeGestionar }: PropsVistaTaller) => <SeguimientoSST puedeGestionar={puedeGestionar} />;

export default function PanelTaller({
  sesion,
  onSalir,
  puedeConsultarDocumentos = false,
  puedeConsultarSST = false,
}: {
  sesion: Sesion;
  onSalir: () => void;
  puedeConsultarDocumentos?: boolean;
  puedeConsultarSST?: boolean;
}) {
  const puedeGestionar = sesion.esAdmin || sesion.permisos["Mantenimientos"] === "Ver y gestionar";
  const puedeGestionarSST = sesion.esAdmin || sesion.permisos["Seguimiento SST"] === "Ver y gestionar";
  const vistas: { id: string; titulo: string; icono: IconName; componente: (p: PropsVistaTaller) => JSX.Element }[] = [
    { id: "inicio", titulo: "Resumen del taller", icono: "home", componente: InicioTaller },
    { id: "novedades", titulo: "Novedades y fallas", icono: "warning", componente: NovedadesTaller },
    { id: "mantenimientos", titulo: "Mantenimientos", icono: "wrench", componente: MantenimientosTaller },
    { id: "historial", titulo: "Historial de equipos", icono: "history", componente: HistorialEquipos },
    { id: "estadisticas", titulo: "Estadísticas", icono: "chart", componente: EstadisticasTaller },
    { id: "alertas", titulo: "Alertas críticas", icono: "shield", componente: alertasTaller },
    ...(puedeConsultarSST ? [{ id: "sst", titulo: "Seguimiento SST", icono: "shield" as const, componente: seguimientoTaller }] : []),
    ...(puedeConsultarDocumentos ? [{ id: "documentos", titulo: "Documentos", icono: "clipboard" as const, componente: documentosTaller }] : []),
  ];
  const leerHash = () => vistas.find((v) => v.id === location.hash.slice(1).split("?")[0])?.id ?? vistas[0].id;
  const [vista, setVista] = useState(leerHash);
  const [menu, setMenu] = useState(false);
  useEffect(() => { fijarUsuarioActual(sesion.nombre); }, [sesion.nombre]);
  useEffect(() => { const f = () => { setVista(leerHash()); setMenu(false); }; window.addEventListener("hashchange", f); return () => window.removeEventListener("hashchange", f); }, [puedeConsultarDocumentos, puedeConsultarSST]);
  const ir = (id: string) => { location.hash = id; setVista(id); setMenu(false); window.scrollTo({ top: 0 }); };
  const actual = vistas.find((v) => v.id === vista) ?? vistas[0];
  const Vista = actual.componente;
  const iniciales = sesion.nombre.split(" ").map((p) => p[0]).slice(0, 2).join("");

  return <div className="min-h-screen bg-[#F5F6F7]">
    {menu && <div className="fixed inset-0 z-30 bg-slate-900/50 lg:hidden" onClick={() => setMenu(false)} />}
    <aside className={`fixed inset-y-0 left-0 z-40 flex w-[272px] flex-col overflow-y-auto bg-[#242424] p-5 text-white transition-transform lg:translate-x-0 ${menu ? "translate-x-0" : "-translate-x-full"}`}>
      <div className="px-2 py-2"><Marca /></div>
      <p className="mt-8 px-3 text-[10px] font-black uppercase tracking-[0.18em] text-white/35">Taller</p>
      <nav className="mt-3 space-y-1">{vistas.map((v) => <button key={v.id} onClick={() => ir(v.id)} aria-current={vista === v.id ? "page" : undefined} className={`flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-left text-sm font-bold ${vista === v.id ? "bg-[#F5B800] text-[#2B2B2B]" : "text-white/65 hover:bg-white/5 hover:text-white"}`}><Icon name={v.icono} size={20} />{v.titulo}</button>)}</nav>
      <div className="mt-auto border-t border-white/10 pt-4"><div className="flex items-center gap-3 p-3"><span className="grid size-10 place-items-center rounded-full bg-[#F5B800] font-black text-[#2B2B2B]">{iniciales}</span><span className="min-w-0 flex-1"><span className="block truncate text-sm font-black">{sesion.nombre}</span><span className="block text-xs text-white/45">{sesion.rol}</span></span><button onClick={onSalir} title="Cerrar sesión" aria-label="Cerrar sesión" className="grid size-10 place-items-center rounded-lg text-white/60 hover:bg-white/5 hover:text-white"><Icon name="logout" size={18} /></button></div></div>
    </aside>
    <main className="min-h-screen lg:ml-[272px]">
      <header className="sticky top-0 z-20 flex h-[72px] items-center justify-between gap-3 border-b border-slate-200 bg-white/95 px-4 backdrop-blur sm:h-[84px] sm:px-8">
        <button aria-label="Abrir menú" onClick={() => setMenu(true)} className="grid size-11 shrink-0 place-items-center rounded-xl border border-slate-200 lg:hidden"><Icon name="menu" size={22} /></button>
        <div className="min-w-0 flex-1"><p className="text-xs font-black uppercase tracking-wider text-[#8A6500]">SIGOPE · Taller</p><h1 className="mt-1 truncate text-lg font-black text-[#2B2B2B] sm:text-2xl">{actual.titulo}</h1></div>
        <div className="flex items-center gap-3"><NotificationBell /><div className="hidden text-right sm:block"><p className="text-sm font-black">{sesion.nombre}</p><p className="text-xs text-slate-400">{sesion.rol}</p></div><span className="grid size-10 place-items-center rounded-full bg-[#2B2B2B] text-xs font-black text-white">{iniciales}</span></div>
      </header>
      <div className="p-4 sm:p-6 lg:p-8"><Vista key={actual.id} puedeGestionar={puedeGestionar} /></div>
    </main>
  </div>;
}
