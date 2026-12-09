// Resumen del taller: lo que requiere atención hoy (novedades por evaluar,
// mantenimientos abiertos y equipos que no están disponibles).
import { useEffect, useState } from "react";
import { ChipCritico, ChipEquipo, ChipMantenimiento, ChipPrioridad, Encabezado, nombreTipoNovedad, Vacio, fechaCorta, fechaHora, hoy, irA } from "../../components/taller/comunes";
import { Cargando, Icon, btnPrimary, card, textoError } from "../../components/ui";
import { taller } from "../../services/taller";
import type { Equipo, Mantenimiento, NovedadTaller } from "../../types";
import type { PropsVistaTaller } from "./PanelTaller";

export default function InicioTaller({ puedeGestionar }: PropsVistaTaller) {
  const [datos, setDatos] = useState<{ novedades: NovedadTaller[]; mantenimientos: Mantenimiento[]; equipos: Equipo[] } | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    Promise.all([taller.novedades.listar(), taller.mantenimientos.listar(), taller.equipos.listar()])
      .then(([novedades, mantenimientos, equipos]) => setDatos({ novedades, mantenimientos, equipos }))
      .catch((e) => setError(textoError(e)));
  }, []);

  if (error) return <p role="alert" className="rounded-xl bg-red-50 p-4 font-bold text-red-700">{error}</p>;
  if (!datos) return <Cargando />;

  const porEvaluar = datos.novedades.filter((n) => n.estado === "Reportada");
  const abiertos = datos.mantenimientos.filter((m) => m.estado === "Programado" || m.estado === "En ejecución");
  const vencidos = abiertos.filter((m) => m.estado === "Programado" && m.fechaProgramada < hoy());
  const noDisponibles = datos.equipos.filter((e) => e.estado !== "Disponible");

  return <div>
    <Encabezado titulo="Resumen del taller" descripcion="Lo que requiere atención: fallas reportadas, trabajos abiertos y equipos no disponibles.">
      {puedeGestionar && <button className={btnPrimary} onClick={() => irA("mantenimientos", { nuevo: 1 })}><Icon name="plus" size={18} />Programar mantenimiento</button>}
    </Encabezado>

    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <Indicador etiqueta="Novedades por evaluar" valor={porEvaluar.length} detalle={`${porEvaluar.filter((n) => n.itemCritico).length} por ítem crítico`} onClick={() => irA("novedades", { estado: "Reportada" })} />
      <Indicador etiqueta="Programados" valor={abiertos.filter((m) => m.estado === "Programado").length} detalle={vencidos.length ? `${vencidos.length} con fecha vencida` : "Al día"} onClick={() => irA("mantenimientos", { pestana: "Programados" })} />
      <Indicador etiqueta="En ejecución" valor={abiertos.filter((m) => m.estado === "En ejecución").length} detalle="Trabajos en curso" onClick={() => irA("mantenimientos", { pestana: "En ejecución" })} />
      <Indicador etiqueta="Equipos no disponibles" valor={noDisponibles.length} detalle={`de ${datos.equipos.length} equipos`} onClick={() => irA("historial")} />
    </div>

    <div className="mt-6 grid gap-6 xl:grid-cols-2">
      <section className={`${card} overflow-hidden`}>
        <Titulo texto="Próximos mantenimientos" onVerTodo={() => irA("mantenimientos", { pestana: "Todos" })} />
        {abiertos.length ? <ul className="divide-y divide-slate-100">{abiertos.slice(0, 6).map((m) => <li key={m.id}>
          <button onClick={() => irA("mantenimientos", { id: m.id })} className="flex w-full items-center gap-3 px-5 py-3 text-left hover:bg-slate-50">
            <ChipPrioridad prioridad={m.prioridad} anchoFijo />
            <span className="min-w-0 flex-1"><span className="block font-black">{m.equipo} <span className="text-sm font-bold text-slate-400">· {m.tipo}</span></span><span className="block truncate text-sm text-slate-500">{m.descripcion || "Sin descripción"}</span></span>
            <span className="hidden text-right sm:block"><span className={`block text-sm font-black ${m.fechaProgramada < hoy() && m.estado === "Programado" ? "text-red-600" : ""}`}>{fechaCorta(m.fechaProgramada)}</span><ChipMantenimiento estado={m.estado} /></span>
          </button>
        </li>)}</ul> : <div className="p-5"><Vacio titulo="No hay mantenimientos abiertos" /></div>}
      </section>

      <section className={`${card} overflow-hidden`}>
        <Titulo texto="Novedades por evaluar" onVerTodo={() => irA("novedades")} />
        {porEvaluar.length ? <ul className="divide-y divide-slate-100">{porEvaluar.slice(0, 6).map((n) => <li key={n.id}>
          <button onClick={() => irA("novedades", { id: n.id })} className="flex w-full items-start gap-3 px-5 py-3 text-left hover:bg-slate-50">
            <span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-xl bg-orange-50 text-red-700"><Icon name="warning" size={18} /></span>
            <span className="min-w-0 flex-1"><span className="flex flex-wrap items-center gap-2 font-black">{n.equipo}<span className="text-sm font-bold text-slate-400">{nombreTipoNovedad(n)}</span>{n.itemCritico && <ChipCritico />}</span><span className="block truncate text-sm text-slate-500">{n.descripcion}</span><span className="block text-xs text-slate-400">{n.reportadoPor} · {fechaHora(n.reportadoEn)}</span></span>
          </button>
        </li>)}</ul> : <div className="p-5"><Vacio icono="check" titulo="Todo evaluado" texto="No hay novedades pendientes de evaluación." /></div>}
      </section>
    </div>

    <section className={`${card} mt-6 overflow-hidden`}>
      <Titulo texto="Equipos que no están disponibles" onVerTodo={() => irA("historial")} textoVer="Ver historial" />
      {noDisponibles.length ? <ul className="divide-y divide-slate-100">{noDisponibles.map((e) => <li key={e.codigo}>
        <button onClick={() => irA("historial", { equipo: e.codigo })} className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left hover:bg-slate-50">
          <span><span className="block font-black">{e.codigo}</span><span className="block text-sm text-slate-500">{e.tipo}</span></span><ChipEquipo estado={e.estado} />
        </button>
      </li>)}</ul> : <div className="p-5"><Vacio icono="check" titulo="Todos los equipos están disponibles" /></div>}
    </section>
  </div>;
}

function Indicador({ etiqueta, valor, detalle, onClick }: { etiqueta: string; valor: number; detalle: string; onClick: () => void }) {
  return <button onClick={onClick} className={`${card} px-4 py-5 text-left transition hover:border-[#F5B800] sm:px-5 sm:py-6`}>
    <span className="block text-3xl font-black">{valor}</span>
    <span className="mt-1 block text-sm font-black text-slate-700">{etiqueta}</span>
    <span className="block text-xs text-slate-400">{detalle}</span>
  </button>;
}

function Titulo({ texto, onVerTodo, textoVer = "Ver todo" }: { texto: string; onVerTodo: () => void; textoVer?: string }) {
  return <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4"><h3 className="font-black">{texto}</h3><button onClick={onVerTodo} className="flex items-center gap-1 text-sm font-black text-[#8A6500] hover:underline">{textoVer}<Icon name="arrow" size={15} /></button></div>;
}
