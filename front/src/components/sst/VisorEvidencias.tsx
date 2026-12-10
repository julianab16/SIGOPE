// HU-26: evidencias adjuntas a un reporte.
//   CA1 se ven ampliadas (visor a pantalla completa con anterior/siguiente)
//   CA2 se pueden descargar
//   CA3 muestra quién y cuándo las adjuntó
import { useEffect, useState } from "react";
import type { EvidenciaSST } from "../../types";
import { Icon } from "../ui";
import { ImagenEvidencia, fechaHora } from "../taller/comunes";

export default function VisorEvidencias({ evidencias }: { evidencias: EvidenciaSST[] }) {
  const [abierta, setAbierta] = useState<number | null>(null);
  if (!evidencias.length) return <p className="text-sm text-slate-500">Este registro no tiene evidencias adjuntas.</p>;
  return <>
    <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">{evidencias.map((e, i) => <li key={e.id}>
      <button onClick={() => setAbierta(i)} aria-label={`Ampliar ${e.nombre}`} className="group block w-full overflow-hidden rounded-xl border border-slate-200 bg-slate-50 text-left hover:border-[#F5B800]">
        {e.tipo === "pdf"
          ? <span className="grid aspect-[4/3] place-items-center text-slate-400"><span className="text-center"><Icon name="clipboard" size={30} /><span className="mt-1 block text-[11px] font-black">PDF</span></span></span>
          : <ImagenEvidencia url={e.url} nombre={e.nombre} />}
        <span className="block truncate px-2 pt-1.5 text-xs font-bold text-slate-700 group-hover:text-[#8A6500]">{e.nombre}</span>
        <span className="block truncate px-2 pb-1.5 text-[11px] text-slate-400">{e.subidoPor} · {fechaHora(e.subidoEn)}</span>
      </button>
    </li>)}</ul>
    {abierta !== null && <Visor evidencias={evidencias} indice={abierta} onCambio={setAbierta} onCerrar={() => setAbierta(null)} />}
  </>;
}

function Visor({ evidencias, indice, onCambio, onCerrar }: { evidencias: EvidenciaSST[]; indice: number; onCambio: (i: number) => void; onCerrar: () => void }) {
  const e = evidencias[indice];
  const hay = evidencias.length > 1;
  const mover = (paso: number) => onCambio((indice + paso + evidencias.length) % evidencias.length);
  useEffect(() => {
    const teclas = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") onCerrar();
      if (hay && ev.key === "ArrowRight") mover(1);
      if (hay && ev.key === "ArrowLeft") mover(-1);
    };
    window.addEventListener("keydown", teclas);
    return () => window.removeEventListener("keydown", teclas);
  });

  return <div role="dialog" aria-modal="true" aria-label={`Evidencia ${e.nombre}`} className="fixed inset-0 z-[70] flex flex-col bg-slate-950/90" onClick={onCerrar}>
    <div className="flex items-center justify-between gap-3 p-4 text-white" onClick={(ev) => ev.stopPropagation()}>
      <div className="min-w-0">
        <p className="truncate text-sm font-black">{e.nombre}</p>
        <p className="text-xs text-white/60">Adjuntada por {e.subidoPor} el {fechaHora(e.subidoEn)}{hay ? ` · ${indice + 1} de ${evidencias.length}` : ""}</p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <a href={e.url} download={e.nombre} className="flex h-10 items-center gap-2 rounded-xl bg-[#F5B800] px-4 text-sm font-black text-[#2B2B2B]"><Icon name="download" size={17} />Descargar</a>
        <button onClick={onCerrar} aria-label="Cerrar" className="grid size-10 place-items-center rounded-xl text-white/70 hover:bg-white/10 hover:text-white"><Icon name="x" /></button>
      </div>
    </div>
    <div className="relative flex min-h-0 flex-1 items-center justify-center px-4 pb-6" onClick={(ev) => ev.stopPropagation()}>
      {hay && <button onClick={() => mover(-1)} aria-label="Anterior" className="absolute left-3 grid size-11 place-items-center rounded-full bg-white/10 text-white hover:bg-white/20 sm:left-6"><span className="rotate-180"><Icon name="arrow" /></span></button>}
      {e.tipo === "pdf"
        ? <iframe title={e.nombre} src={e.url} className="h-full w-full max-w-4xl rounded-xl bg-white" />
        : <span className="block w-full max-w-2xl"><ImagenEvidencia url={e.url} nombre={e.nombre} className="mx-auto max-h-[75vh] max-w-full rounded-xl object-contain shadow-2xl" /></span>}
      {hay && <button onClick={() => mover(1)} aria-label="Siguiente" className="absolute right-3 grid size-11 place-items-center rounded-full bg-white/10 text-white hover:bg-white/20 sm:right-6"><Icon name="arrow" /></button>}
    </div>
  </div>;
}
