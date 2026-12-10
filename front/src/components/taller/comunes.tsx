// Piezas compartidas por las vistas del Jefe de Taller: etiquetas, chips de estado,
// formato de fechas, diálogo, estado vacío, galería de evidencias y navegación por hash.
import { useEffect, useState } from "react";
import type { EstadoEquipo, EstadoMantenimiento, EstadoNovedad, Evidencia, Prioridad, TipoNovedad } from "../../types";
import { Icon, Status, card, type IconName, type Tone } from "../ui";

export const TIPO_NOVEDAD: Record<TipoNovedad, string> = {
  mechanical_failure: "Falla mecánica",
  unsafe_condition: "Condición insegura",
  damage: "Daño",
  environmental: "Observación ambiental",
};

/** Nombre visible del tipo de novedad: el del catálogo del backend o, si no viene, el conocido. */
export const nombreTipoNovedad = (n: { tipo: TipoNovedad; tipoNombre?: string }) => n.tipoNombre ?? TIPO_NOVEDAD[n.tipo] ?? n.tipo;

const TONO_MANTENIMIENTO: Record<EstadoMantenimiento, Tone> = { Programado: "neutral", "En ejecución": "warn", Finalizado: "ok", Cancelado: "danger" };
const TONO_NOVEDAD: Record<EstadoNovedad, Tone> = { Reportada: "warn", Evaluada: "neutral", Descartada: "danger", Atendida: "ok" };
const TONO_EQUIPO: Record<EstadoEquipo, Tone> = { Disponible: "ok", "En mantenimiento": "warn", "Fuera de servicio": "danger" };

export const ChipMantenimiento = ({ estado }: { estado: EstadoMantenimiento }) => <Status type={TONO_MANTENIMIENTO[estado]}>{estado}</Status>;
export const ChipNovedad = ({ estado }: { estado: EstadoNovedad }) => <Status type={TONO_NOVEDAD[estado]}>{estado}</Status>;
export const ChipEquipo = ({ estado }: { estado: EstadoEquipo }) => <Status type={TONO_EQUIPO[estado]}>{estado}</Status>;

/** `anchoFijo`: las tres prioridades ocupan el mismo ancho para alinear columnas. */
export function ChipPrioridad({ prioridad, anchoFijo = false }: { prioridad: Prioridad; anchoFijo?: boolean }) {
  const estilo = { Alta: "bg-red-600 text-white", Media: "bg-[#F5B800] text-[#2B2B2B]", Baja: "bg-slate-200 text-slate-700" }[prioridad];
  return <span className={`inline-flex items-center justify-center whitespace-nowrap rounded-md px-2 py-0.5 text-[11px] font-black uppercase tracking-wider ${anchoFijo ? "w-[68px] shrink-0" : ""} ${estilo}`}>{prioridad}</span>;
}

export function ChipCritico() {
  return <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-red-50 px-2.5 py-0.5 text-[11px] font-black uppercase tracking-wider text-red-700 ring-1 ring-inset ring-red-600/20"><Icon name="warning" size={12} />Ítem crítico</span>;
}

// --- Fechas -----------------------------------------------------------------

/** Fecha local de hoy en formato YYYY-MM-DD (para inputs de tipo date). */
export function hoy() {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 10);
}
/** "2026-12-02" → "02/12/2026". */
export const fechaCorta = (iso: string) => (iso ? iso.slice(0, 10).split("-").reverse().join("/") : "");
/** ISO con hora → "02/12/2026 07:10". */
export const fechaHora = (iso: string) => new Date(iso).toLocaleString("es-CO", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });

// --- Navegación por hash ----------------------------------------------------
// Las vistas viven en `#pagina?param=valor`, igual que en el panel del operario.

/** Parámetros de la query del hash actual; se actualizan con cada cambio de hash. */
export function useParametrosHash() {
  const leer = () => new URLSearchParams(location.hash.split("?")[1] ?? "");
  const [params, setParams] = useState(leer);
  useEffect(() => { const f = () => setParams(leer()); window.addEventListener("hashchange", f); return () => window.removeEventListener("hashchange", f); }, []);
  return params;
}
/** Navega a otra vista del taller, con parámetros opcionales. */
export function irA(pagina: string, params: Record<string, string | number> = {}) {
  const query = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])).toString();
  location.hash = query ? `${pagina}?${query}` : pagina;
}

// --- Componentes ------------------------------------------------------------

/** Encabezado de cada vista del taller. */
export function Encabezado({ titulo, descripcion, children }: { titulo: string; descripcion: string; children?: React.ReactNode }) {
  return <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
    <div><h2 className="text-2xl font-black text-[#2B2B2B]">{titulo}</h2><p className="mt-1 text-sm text-slate-500">{descripcion}</p></div>
    {children && <div className="flex flex-wrap gap-2">{children}</div>}
  </div>;
}

/** Tarjeta con título para agrupar una parte del detalle. */
export function Bloque({ titulo, icono, accion, children }: { titulo: string; icono: IconName; accion?: React.ReactNode; children: React.ReactNode }) {
  return <section className={`${card} p-5 sm:p-6`}>
    <div className="mb-4 flex items-center justify-between gap-3">
      <h3 className="flex items-center gap-2 text-base font-black"><span className="grid size-8 place-items-center rounded-lg bg-[#F5B800]/15 text-[#8A6500]"><Icon name={icono} size={17} /></span>{titulo}</h3>
      {accion}
    </div>
    {children}
  </section>;
}

export function Vacio({ icono = "info", titulo, texto }: { icono?: IconName; titulo: string; texto?: string }) {
  return <div className="grid place-items-center rounded-2xl border-2 border-dashed border-slate-200 bg-white px-6 py-10 text-center">
    <span className="grid size-12 place-items-center rounded-full bg-slate-100 text-slate-400"><Icon name={icono} size={22} /></span>
    <p className="mt-3 font-black text-slate-700">{titulo}</p>
    {texto && <p className="mt-1 max-w-sm text-sm text-slate-500">{texto}</p>}
  </div>;
}

/** Diálogo centrado (confirmaciones y formularios cortos con motivo). */
export function Dialogo({ titulo, descripcion, onClose, children, footer }: { titulo: string; descripcion?: string; onClose: () => void; children?: React.ReactNode; footer: React.ReactNode }) {
  return <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/40 p-4" onClick={onClose}>
    <div role="dialog" aria-modal="true" aria-label={titulo} className="w-full max-w-[460px] rounded-2xl bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
      <div className="flex items-start justify-between gap-3 p-6 pb-0">
        <div><h2 className="text-xl font-black">{titulo}</h2>{descripcion && <p className="mt-1 text-sm text-slate-500">{descripcion}</p>}</div>
        <button aria-label="Cerrar" onClick={onClose} className="grid size-10 shrink-0 place-items-center rounded-xl text-slate-500 hover:bg-slate-100"><Icon name="x" /></button>
      </div>
      {children && <div className="space-y-4 p-6">{children}</div>}
      <div className={`flex gap-3 border-t border-slate-200 p-5 ${children ? "" : "mt-6"}`}>{footer}</div>
    </div>
  </div>;
}

/** Mensaje de error dentro de un formulario o bloque. */
export const AvisoError = ({ texto }: { texto: string }) => texto ? <p role="alert" className="flex items-start gap-2 rounded-xl bg-red-50 p-3 text-sm font-bold text-red-700"><Icon name="warning" size={17} className="mt-0.5 shrink-0" />{texto}</p> : null;

/** Aviso que ocupa el lugar de una imagen cuyo archivo el servidor no entrega. */
export function ArchivoNoDisponible({ compacto = false }: { compacto?: boolean }) {
  return <span className="grid aspect-[4/3] w-full place-items-center bg-slate-100 px-2 text-center text-slate-400">
    <span><Icon name="warning" size={compacto ? 22 : 32} className="mx-auto" /><span className="mt-1 block text-[11px] font-black text-slate-500">Archivo no disponible</span></span>
  </span>;
}

/**
 * Miniatura de una imagen de evidencia. Si el archivo no se puede cargar (por ejemplo,
 * porque no está en el servidor que se consulta), avisa en lugar de mostrar una imagen rota.
 */
export function ImagenEvidencia({ url, nombre, className = "aspect-[4/3] w-full object-cover", onFallo }: { url: string; nombre: string; className?: string; onFallo?: () => void }) {
  const [fallo, setFallo] = useState(false);
  useEffect(() => setFallo(false), [url]);
  return fallo ? <ArchivoNoDisponible /> : <img src={url} alt={nombre} className={className} onError={() => { setFallo(true); onFallo?.(); }} />;
}

/** Miniaturas de las evidencias (imágenes) o enlace (PDF). */
export function GaleriaEvidencias({ evidencias }: { evidencias: Evidencia[] }) {
  if (!evidencias.length) return <p className="text-sm text-slate-500">Sin evidencias adjuntas.</p>;
  return <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">{evidencias.map((e) => <MiniaturaEvidencia key={e.id} e={e} />)}</ul>;
}

function MiniaturaEvidencia({ e }: { e: Evidencia }) {
  const [disponible, setDisponible] = useState(true);
  const pdf = e.nombre.toLowerCase().endsWith(".pdf");
  const contenido = <>
    {pdf ? <span className="grid aspect-[4/3] place-items-center text-slate-400"><Icon name="clipboard" size={32} /></span> : <ImagenEvidencia url={e.url} nombre={e.nombre} onFallo={() => setDisponible(false)} />}
    <span className="block truncate px-2 py-1.5 text-xs font-bold text-slate-600 group-hover:text-[#8A6500]">{e.nombre}</span>
  </>;
  const marco = "group block overflow-hidden rounded-xl border border-slate-200 bg-slate-50";
  return <li>
    {/* Si el archivo no está disponible no se ofrece un enlace que lleve a un error. */}
    {disponible ? <a href={e.url} target="_blank" rel="noreferrer" className={`${marco} hover:border-[#F5B800]`}>{contenido}</a> : <div className={marco} title="El servidor no tiene este archivo">{contenido}</div>}
    <span className="mt-1 block truncate text-[11px] text-slate-400">{e.subidoPor} · {fechaHora(e.subidoEn)}</span>
  </li>;
}

/** Dato con etiqueta para las fichas de detalle. */
export function Dato({ etiqueta, children }: { etiqueta: string; children: React.ReactNode }) {
  return <div><dt className="text-xs font-black uppercase tracking-wider text-slate-400">{etiqueta}</dt><dd className="mt-1 text-sm font-bold text-[#2B2B2B]">{children}</dd></div>;
}

/** Selector de una opción entre pocas (tipo, prioridad…), como botones grandes. */
export function Opciones<T extends string>({ opciones, valor, onCambio, etiqueta }: { opciones: readonly T[]; valor: T | ""; onCambio: (v: T) => void; etiqueta: string }) {
  return <div role="radiogroup" aria-label={etiqueta} className="grid gap-2" style={{ gridTemplateColumns: `repeat(${opciones.length}, minmax(0, 1fr))` }}>
    {opciones.map((o) => <button key={o} type="button" role="radio" aria-checked={valor === o} onClick={() => onCambio(o)}
      className={`min-h-12 rounded-xl border-2 px-3 text-sm font-black transition ${valor === o ? "border-[#F5B800] bg-[#F5B800]/15 text-[#2B2B2B]" : "border-slate-200 bg-white text-slate-500 hover:border-slate-300"}`}>{o}</button>)}
  </div>;
}
