// Gráficas simples con CSS (sin librerías) para las estadísticas (HU-35, HU-36).
// Una sola serie por gráfica (un solo color, sin leyenda), valor escrito junto a
// cada barra, ayuda al pasar el cursor y vista de tabla para cada gráfica.
import { useState } from "react";
import type { ConteoSST } from "../types";
import { Icon, card, type IconName } from "./ui";

const COLOR_SERIE = "#F5B800";

/** Cifra destacada (total, promedio…). */
export function TarjetaCifra({ etiqueta, valor, detalle, icono }: { etiqueta: string; valor: string | number; detalle?: string; icono?: IconName }) {
  return <div className={`${card} p-4 sm:p-5`}>
    <p className="flex items-center gap-1.5 text-xs font-black uppercase tracking-wider text-slate-400">{icono && <Icon name={icono} size={14} />}{etiqueta}</p>
    <p className="mt-2 text-3xl font-black text-[#2B2B2B]">{valor}</p>
    {detalle && <p className="mt-1 text-xs text-slate-500">{detalle}</p>}
  </div>;
}

/** Tarjeta con una gráfica y su vista de tabla. */
export function BloqueGrafico({ titulo, descripcion, datos, forma = "barras", colorDe, columnaEtiqueta = "Categoría" }: {
  titulo: string;
  descripcion?: string;
  datos: ConteoSST[];
  forma?: "barras" | "columnas";
  /** Color por etiqueta (solo para estados con significado, como la severidad). */
  colorDe?: (etiqueta: string) => string;
  columnaEtiqueta?: string;
}) {
  const [verTabla, setVerTabla] = useState(false);
  const total = datos.reduce((s, d) => s + d.total, 0);
  return <section className={`${card} p-5`}>
    <div className="mb-4 flex items-start justify-between gap-3">
      <div><h3 className="font-black">{titulo}</h3>{descripcion && <p className="mt-0.5 text-xs text-slate-500">{descripcion}</p>}</div>
      <button onClick={() => setVerTabla(!verTabla)} className="shrink-0 rounded-lg px-2 py-1 text-xs font-black text-[#8A6500] hover:bg-[#F5B800]/10">{verTabla ? "Ver gráfica" : "Ver tabla"}</button>
    </div>
    {!total ? <p className="py-8 text-center text-sm text-slate-400">Sin registros para estos filtros.</p>
      : verTabla ? <TablaConteo datos={datos} total={total} columnaEtiqueta={columnaEtiqueta} />
      : forma === "columnas" ? <Columnas datos={datos} colorDe={colorDe} /> : <Barras datos={datos} total={total} colorDe={colorDe} />}
  </section>;
}

function Barras({ datos, total, colorDe }: { datos: ConteoSST[]; total: number; colorDe?: (e: string) => string }) {
  const maximo = Math.max(...datos.map((d) => d.total), 1);
  return <ul className="space-y-2.5">{datos.map((d) => {
    const porcentaje = Math.round((d.total / total) * 100);
    return <li key={d.etiqueta} className="group relative grid grid-cols-[minmax(0,9rem)_1fr_auto] items-center gap-3">
      <span className="truncate text-sm font-bold text-slate-700" title={d.etiqueta}>{d.etiqueta}</span>
      <span className="h-5 rounded bg-slate-100">
        {d.total > 0 && <span className="block h-full rounded" style={{ width: `${Math.max(2, (d.total / maximo) * 100)}%`, background: colorDe?.(d.etiqueta) ?? COLOR_SERIE }} />}
      </span>
      <span className="w-14 text-right text-sm font-black text-[#2B2B2B]">{d.total}</span>
      <span role="tooltip" className="pointer-events-none absolute -top-8 left-36 z-10 hidden whitespace-nowrap rounded-lg bg-[#2B2B2B] px-2.5 py-1 text-xs font-bold text-white shadow-lg group-hover:block">{d.etiqueta}: {d.total} ({porcentaje}%)</span>
    </li>;
  })}</ul>;
}

function Columnas({ datos, colorDe }: { datos: ConteoSST[]; colorDe?: (e: string) => string }) {
  const maximo = Math.max(...datos.map((d) => d.total), 1);
  return <div className="mb-6 flex h-48 items-end gap-2 border-b border-slate-200 pt-6">{datos.map((d) =>
    <div key={d.etiqueta} className="group relative flex h-full min-w-0 flex-1 flex-col items-center justify-end">
      <span className="mb-1 text-xs font-black text-[#2B2B2B]">{d.total}</span>
      <span className="w-full max-w-12 rounded-t" style={{ height: `${Math.max(2, (d.total / maximo) * 100)}%`, background: colorDe?.(d.etiqueta) ?? COLOR_SERIE }} />
      <span className="absolute -bottom-6 w-full truncate text-center text-[11px] font-bold text-slate-500" title={d.etiqueta}>{d.etiqueta}</span>
      <span role="tooltip" className="pointer-events-none absolute -top-2 z-10 hidden whitespace-nowrap rounded-lg bg-[#2B2B2B] px-2.5 py-1 text-xs font-bold text-white shadow-lg group-hover:block">{d.etiqueta}: {d.total}</span>
    </div>)}
  </div>;
}

function TablaConteo({ datos, total, columnaEtiqueta }: { datos: ConteoSST[]; total: number; columnaEtiqueta: string }) {
  return <table className="w-full text-sm">
    <thead><tr className="border-b border-slate-200 text-left text-xs font-black uppercase tracking-wider text-slate-400"><th className="py-2">{columnaEtiqueta}</th><th className="py-2 text-right">Total</th><th className="py-2 text-right">%</th></tr></thead>
    <tbody>{datos.map((d) => <tr key={d.etiqueta} className="border-b border-slate-100 last:border-0"><td className="py-2 font-bold">{d.etiqueta}</td><td className="py-2 text-right font-black">{d.total}</td><td className="py-2 text-right text-slate-500">{Math.round((d.total / total) * 100)}%</td></tr>)}</tbody>
    <tfoot><tr><td className="pt-2 text-xs font-black uppercase text-slate-400">Total</td><td className="pt-2 text-right font-black">{total}</td><td /></tr></tfoot>
  </table>;
}
