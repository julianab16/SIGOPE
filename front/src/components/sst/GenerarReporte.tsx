// HU-37: generar y exportar reportes de inspecciones, novedades e incidentes.
//   CA1 se genera según los filtros   CA2 exporta a PDF y Excel
//   CA3 incluye fecha de generación y usuario   CA4 se genera en ≤ 30 s (se muestra el tiempo)
import { useEffect, useState } from "react";
import { consultasSST } from "../../services/sstConsultas";
import { descargarArchivo, reporteExcel, reportePdf, type ReporteTabular } from "../../services/exportarReporte";
import type { FilaReporteSST, FiltrosRegistrosSST, TipoRegistroSST } from "../../types";
import { Field, Icon, btnGhost, btnPrimary, input, textoError } from "../ui";
import { AvisoError, Dialogo, fechaCorta, fechaHora, hoy } from "../taller/comunes";

const OPCIONES: { valor: TipoRegistroSST | "Todos"; etiqueta: string }[] = [
  { valor: "Todos", etiqueta: "Inspecciones, novedades e incidentes" },
  { valor: "Inspección", etiqueta: "Solo inspecciones" },
  { valor: "Novedad", etiqueta: "Solo novedades" },
  { valor: "Incidente", etiqueta: "Solo incidentes" },
];

/** Texto legible de los filtros aplicados. */
export function resumenFiltros(f: FiltrosRegistrosSST) {
  const partes = [
    f.desde && `desde ${fechaCorta(f.desde)}`,
    f.hasta && `hasta ${fechaCorta(f.hasta)}`,
    f.equipo && `equipo ${f.equipo}`,
    f.operario && `operario ${f.operario}`,
    f.estado && `estado ${f.estado}`,
    f.tipoNovedad && `tipo ${f.tipoNovedad}`,
    f.severidad && `severidad ${f.severidad}`,
    f.soloCriticas && "solo con falla crítica",
  ].filter(Boolean);
  return partes.length ? partes.join(" · ") : "sin filtros (todos los registros)";
}

export default function GenerarReporte({ filtros, tipoActual, usuario, onClose }: {
  filtros: FiltrosRegistrosSST;
  tipoActual: TipoRegistroSST;
  usuario: string;
  onClose: () => void;
}) {
  const [tipo, setTipo] = useState<TipoRegistroSST | "Todos">(tipoActual);
  const [filas, setFilas] = useState<FilaReporteSST[] | null>(null);
  const [error, setError] = useState("");
  const [resultado, setResultado] = useState("");
  const [generando, setGenerando] = useState(false);

  // Los filtros propios de una pestaña (estado, severidad, tipo, críticas) solo aplican a ese tipo de registro.
  const aplicados: FiltrosRegistrosSST = tipo === tipoActual ? filtros : { desde: filtros.desde, hasta: filtros.hasta, equipo: filtros.equipo, operario: filtros.operario };

  useEffect(() => {
    setFilas(null); setError(""); setResultado("");
    consultasSST.reporte(tipo, aplicados).then(setFilas).catch((e) => setError(textoError(e)));
  }, [tipo]); // eslint-disable-line react-hooks/exhaustive-deps

  const exportar = async (formato: "pdf" | "xlsx") => {
    setGenerando(true); setError(""); setResultado("");
    const inicio = performance.now();
    try {
      const datos = await consultasSST.reporte(tipo, aplicados);
      const generado = new Date();
      const reporte: ReporteTabular = {
        titulo: `Reporte SST · ${OPCIONES.find((o) => o.valor === tipo)!.etiqueta}`,
        encabezado: [
          `Generado el ${fechaHora(generado.toISOString())} por ${usuario}`,
          `Filtros: ${resumenFiltros(aplicados)}`,
          `Registros: ${datos.length}`,
        ],
        columnas: [
          { titulo: "Tipo", ancho: 62 }, { titulo: "ID", ancho: 34 }, { titulo: "Fecha", ancho: 78 }, { titulo: "Equipo", ancho: 60 },
          { titulo: "Categoría", ancho: 100 }, { titulo: "Estado", ancho: 72 }, { titulo: "Severidad", ancho: 56 },
          { titulo: "Descripción", ancho: 186 }, { titulo: "Reportado por", ancho: 72 },
        ],
        filas: datos.map((f) => [f.tipoRegistro, f.id, fechaHora(f.fecha), f.equipo, f.categoria, f.estado, f.severidad || "—", f.descripcion, f.reportadoPor]),
      };
      const nombre = `reporte-sst-${hoy()}.${formato}`;
      if (formato === "pdf") descargarArchivo(reportePdf(reporte), nombre, "application/pdf");
      else descargarArchivo(reporteExcel(reporte), nombre, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      const segundos = (performance.now() - inicio) / 1000;
      setResultado(`Se descargó ${nombre} con ${datos.length} registros. Generado en ${segundos.toLocaleString("es-CO", { maximumFractionDigits: 1 })} s.`);
    } catch (e) {
      setError(textoError(e));
    } finally {
      setGenerando(false);
    }
  };

  return <Dialogo titulo="Generar reporte" descripcion="Usa los filtros aplicados en la consulta. Incluye la fecha de generación y tu nombre." onClose={onClose}
    footer={<>
      <button className={`${btnGhost} flex-1`} disabled={generando || !filas?.length} onClick={() => void exportar("xlsx")}><Icon name="download" size={17} />Excel</button>
      <button className={`${btnPrimary} flex-1`} disabled={generando || !filas?.length} onClick={() => void exportar("pdf")}><Icon name="download" size={17} />{generando ? "Generando…" : "PDF"}</button>
    </>}>
    <Field label="Registros a incluir">
      <select value={tipo} onChange={(e) => setTipo(e.target.value as TipoRegistroSST | "Todos")} className={`${input} w-full border-slate-200`}>
        {OPCIONES.map((o) => <option key={o.valor} value={o.valor}>{o.etiqueta}</option>)}
      </select>
    </Field>
    <div className="rounded-xl bg-slate-50 p-4 text-sm">
      <p><span className="font-black">Filtros:</span> {resumenFiltros(aplicados)}</p>
      <p className="mt-1"><span className="font-black">Registros:</span> {filas ? filas.length : "calculando…"}</p>
      <p className="mt-1 text-xs text-slate-500">Generado por {usuario}</p>
      {filas && !filas.length && <p className="mt-2 text-xs font-bold text-slate-600">No hay registros para exportar con estos filtros.</p>}
      {tipo !== tipoActual && <p className="mt-2 text-xs text-slate-500">Los filtros de estado, severidad y tipo de la pestaña actual no se aplican a los demás registros.</p>}
    </div>
    {resultado && <p role="status" className="flex items-start gap-2 rounded-xl bg-emerald-50 p-3 text-sm font-bold text-emerald-800"><Icon name="check" size={17} className="mt-0.5 shrink-0" />{resultado}</p>}
    <AvisoError texto={error} />
  </Dialogo>;
}
