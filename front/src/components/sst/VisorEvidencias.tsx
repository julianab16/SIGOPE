// HU-26: evidencias adjuntas a un reporte.
//   CA1 se ven ampliadas (visor a pantalla completa con anterior/siguiente)
//   CA2 se pueden descargar
//   CA3 muestra quién y cuándo las adjuntó
import { useEffect, useState } from "react";
import type { EvidenciaSST } from "../../types";
import { Icon } from "../ui";
import { ArchivoNoDisponible, fechaHora } from "../taller/comunes";
import { obtenerArchivo } from "../../services/api";

function useUrlArchivo(url: string) {
  const [src, setSrc] = useState("");
  const [fallo, setFallo] = useState(false);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState("");
  useEffect(() => {
    let activo = true;
    let urlObjeto = "";
    setSrc("");
    setFallo(false);
    setCargando(true);
    setError("");
    obtenerArchivo(url).then((archivo) => {
      urlObjeto = URL.createObjectURL(archivo);
      if (activo) setSrc(urlObjeto);
      else URL.revokeObjectURL(urlObjeto);
    }).catch((e: unknown) => {
      if (activo) {
        setError(e instanceof Error ? e.message : "No se pudo cargar el archivo adjunto.");
        setSrc(url);
      }
    }).finally(() => {
      if (activo) setCargando(false);
    });
    return () => {
      activo = false;
      if (urlObjeto) URL.revokeObjectURL(urlObjeto);
    };
  }, [url]);
  const marcarFallo = () => {
    setError((actual) => actual || "El navegador no pudo mostrar el archivo adjunto.");
    setFallo(true);
  };
  return { src, fallo, cargando, error, marcarFallo };
}

function ImagenProtegida({ url, nombre, className }: { url: string; nombre: string; className?: string }) {
  const archivo = useUrlArchivo(url);
  if (archivo.fallo) return <ArchivoNoDisponible compacto />;
  if (archivo.cargando || !archivo.src) return <span className={`${className ?? "aspect-[4/3] w-full"} grid place-items-center bg-slate-100 text-xs font-bold text-slate-400`}>Cargando imagen…</span>;
  return <img src={archivo.src} alt={nombre} className={className ?? "aspect-[4/3] w-full object-cover"} onError={archivo.marcarFallo} />;
}

const fechaSegura = (fecha: string) => fecha && !Number.isNaN(Date.parse(fecha)) ? fechaHora(fecha) : "Fecha no disponible";
const usuarioSeguro = (usuario: string) => usuario || "Usuario no identificado";

export default function VisorEvidencias({ evidencias }: { evidencias: EvidenciaSST[] }) {
  const [abierta, setAbierta] = useState<number | null>(null);
  if (!evidencias.length) return <p className="text-sm text-slate-500">Este registro no tiene evidencias adjuntas.</p>;
  return <>
    <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">{evidencias.map((e, i) => <li key={e.id}>
      <button onClick={() => setAbierta(i)} aria-label={`Ampliar ${e.nombre}`} className="group block w-full overflow-hidden rounded-xl border border-slate-200 bg-slate-50 text-left hover:border-[#F5B800]">
        {e.tipo === "pdf"
          ? <span className="grid aspect-[4/3] place-items-center text-slate-400"><span className="text-center"><Icon name="clipboard" size={30} /><span className="mt-1 block text-[11px] font-black">PDF</span></span></span>
          : <ImagenProtegida url={e.url} nombre={e.nombre} />}
        <span className="block truncate px-2 pt-1.5 text-xs font-bold text-slate-700 group-hover:text-[#8A6500]">{e.nombre}</span>
        <span className="block truncate px-2 pb-1.5 text-[11px] text-slate-400">{usuarioSeguro(e.subidoPor)} · {fechaSegura(e.subidoEn)}</span>
      </button>
    </li>)}</ul>
    {abierta !== null && <Visor evidencias={evidencias} indice={abierta} onCambio={setAbierta} onCerrar={() => setAbierta(null)} />}
  </>;
}

function Visor({ evidencias, indice, onCambio, onCerrar }: { evidencias: EvidenciaSST[]; indice: number; onCambio: (i: number) => void; onCerrar: () => void }) {
  const e = evidencias[indice];
  const hay = evidencias.length > 1;
  const mover = (paso: number) => onCambio((indice + paso + evidencias.length) % evidencias.length);
  const archivo = useUrlArchivo(e.url);
  const [descargando, setDescargando] = useState(false);
  const [errorDescarga, setErrorDescarga] = useState("");
  useEffect(() => {
    const teclas = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") onCerrar();
      if (hay && ev.key === "ArrowRight") mover(1);
      if (hay && ev.key === "ArrowLeft") mover(-1);
    };
    window.addEventListener("keydown", teclas);
    return () => window.removeEventListener("keydown", teclas);
  });
  const descargar = async () => {
    setDescargando(true);
    setErrorDescarga("");
    try {
      const blob = await obtenerArchivo(e.url);
      const urlObjeto = URL.createObjectURL(blob);
      const enlace = document.createElement("a");
      enlace.href = urlObjeto;
      enlace.download = e.nombre;
      enlace.click();
      window.setTimeout(() => URL.revokeObjectURL(urlObjeto), 1000);
    } catch (error) {
      setErrorDescarga(error instanceof Error ? error.message : "No se pudo descargar la evidencia.");
    } finally {
      setDescargando(false);
    }
  };

  return <div role="dialog" aria-modal="true" aria-label={`Evidencia ${e.nombre}`} className="fixed inset-0 z-[70] flex flex-col bg-slate-950/90" onClick={onCerrar}>
    <div className="flex items-center justify-between gap-3 p-4 text-white" onClick={(ev) => ev.stopPropagation()}>
      <div className="min-w-0">
        <p className="truncate text-sm font-black">{e.nombre}</p>
        <p className="text-xs text-white/60">Adjuntada por {usuarioSeguro(e.subidoPor)} el {fechaSegura(e.subidoEn)}{hay ? ` · ${indice + 1} de ${evidencias.length}` : ""}</p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <button type="button" onClick={descargar} disabled={descargando} className="flex h-10 items-center gap-2 rounded-xl bg-[#F5B800] px-4 text-sm font-black text-[#2B2B2B] disabled:opacity-60"><Icon name="download" size={17} />{descargando ? "Descargando…" : "Descargar"}</button>
        <button onClick={onCerrar} aria-label="Cerrar" className="grid size-10 place-items-center rounded-xl text-white/70 hover:bg-white/10 hover:text-white"><Icon name="x" /></button>
      </div>
    </div>
    {errorDescarga && <p role="alert" className="mx-4 rounded-lg bg-red-500/15 px-3 py-2 text-sm font-bold text-red-200">
      {errorDescarga} <a href={e.url} target="_blank" rel="noreferrer" className="underline">Abrir archivo</a>
    </p>}
    <div className="relative flex min-h-0 flex-1 items-center justify-center px-4 pb-6" onClick={(ev) => ev.stopPropagation()}>
      {hay && <button onClick={() => mover(-1)} aria-label="Anterior" className="absolute left-3 grid size-11 place-items-center rounded-full bg-white/10 text-white hover:bg-white/20 sm:left-6"><span className="rotate-180"><Icon name="arrow" /></span></button>}
      {e.tipo === "pdf"
        ? archivo.fallo
          ? <p role="alert" className="text-sm font-bold text-white">{archivo.error} <a href={e.url} target="_blank" rel="noreferrer" className="underline">Abrir archivo</a></p>
          : archivo.cargando || !archivo.src
            ? <p className="text-sm font-bold text-white/70">Cargando archivo…</p>
            : archivo.src === e.url
              ? <a href={e.url} target="_blank" rel="noreferrer" className="rounded-xl bg-white px-5 py-3 text-sm font-bold text-slate-800 underline">Abrir PDF en otra pestaña</a>
              : <iframe title={e.nombre} src={archivo.src} className="h-full w-full max-w-4xl rounded-xl bg-white" />
        : archivo.fallo
          ? <p role="alert" className="text-sm font-bold text-white">{archivo.error} <a href={e.url} target="_blank" rel="noreferrer" className="underline">Abrir archivo</a></p>
          : archivo.cargando || !archivo.src
            ? <p className="text-sm font-bold text-white/70">Cargando imagen…</p>
            : <span className="block w-full max-w-2xl"><img src={archivo.src} alt={e.nombre} className="mx-auto max-h-[75vh] max-w-full rounded-xl object-contain shadow-2xl" onError={archivo.marcarFallo} /></span>}
      {hay && <button onClick={() => mover(1)} aria-label="Siguiente" className="absolute right-3 grid size-11 place-items-center rounded-full bg-white/10 text-white hover:bg-white/20 sm:right-6"><Icon name="arrow" /></button>}
    </div>
  </div>;
}
