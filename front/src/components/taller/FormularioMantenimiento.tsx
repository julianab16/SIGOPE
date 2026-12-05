// HU-18: programar un mantenimiento (equipo, tipo, fecha, prioridad y novedad de origen opcional).
import { useState } from "react";
import { taller } from "../../services/taller";
import { PRIORIDADES, TIPOS_MANTENIMIENTO, type DatosMantenimiento, type Equipo, type Mantenimiento, type NovedadTaller } from "../../types";
import { Drawer, Field, btnGhost, btnPrimary, erroresDeFormulario, input } from "../ui";
import { AvisoError, ChipCritico, Opciones, TIPO_NOVEDAD, fechaCorta, hoy } from "./comunes";

const CAMPOS = ["equipo", "tipo", "fechaProgramada", "prioridad", "descripcion", "novedadId"];

export default function FormularioMantenimiento({ equipos, novedades, inicial = {}, onClose, onCreado }: {
  equipos: Equipo[];
  /** Novedades que todavía pueden originar un mantenimiento (reportadas o evaluadas, sin mantenimiento abierto). */
  novedades: NovedadTaller[];
  inicial?: Partial<DatosMantenimiento>;
  onClose: () => void;
  onCreado: (m: Mantenimiento) => void;
}) {
  const [d, setD] = useState<DatosMantenimiento>({ equipo: "", tipo: "Preventivo", fechaProgramada: hoy(), prioridad: "Media", descripcion: "", novedadId: null, ...inicial });
  const [errores, setErrores] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [guardando, setGuardando] = useState(false);

  const cambiar = (cambios: Partial<DatosMantenimiento>) => {
    setD((x) => ({ ...x, ...cambios }));
    setErrores((x) => { const y = { ...x }; Object.keys(cambios).forEach((k) => delete y[k]); return y; });
    setError("");
  };
  const delEquipo = novedades.filter((n) =>
    n.equipo === d.equipo
    && n.estado !== "Descartada"
    && n.estado !== "Atendida"
    && n.mantenimientoId === null,
  );
  const origen = novedades.find((n) => n.id === d.novedadId) ?? null;

  const elegirNovedad = (id: number | null) => {
    const n = novedades.find((x) => x.id === id);
    // Una novedad evaluada sugiere el tipo de mantenimiento y una descripción.
    cambiar({ novedadId: id, ...(n?.evaluacion?.tipoMantenimiento ? { tipo: n.evaluacion.tipoMantenimiento } : {}), ...(n && !d.descripcion.trim() ? { descripcion: n.evaluacion?.descripcion || n.descripcion } : {}) });
  };

  const guardar = async () => {
    const locales: Record<string, string> = {};
    if (!d.equipo) locales.equipo = "Elige un equipo.";
    if (!d.fechaProgramada) locales.fechaProgramada = "Elige la fecha programada.";
    if (Object.keys(locales).length) return setErrores(locales);
    setGuardando(true);
    try { onCreado(await taller.mantenimientos.crear(d)); }
    catch (e) { const { campos, resto } = erroresDeFormulario(e, CAMPOS); setErrores(campos); setError(resto ?? ""); }
    finally { setGuardando(false); }
  };

  const borde = (campo: string) => (errores[campo] ? "border-red-400" : "border-slate-200");
  return <Drawer title="Programar mantenimiento" subtitle="Queda en estado Programado. Luego asigna responsables para poder iniciarlo." onClose={onClose}
    footer={<><button className={`${btnGhost} flex-1`} onClick={onClose}>Cancelar</button><button className={`${btnPrimary} flex-1`} disabled={guardando} onClick={guardar}>{guardando ? "Guardando…" : "Programar"}</button></>}>
    <Field label="Equipo" error={errores.equipo}>
      <select value={d.equipo} onChange={(e) => cambiar({ equipo: e.target.value, novedadId: null })} className={`${input} w-full ${borde("equipo")}`}>
        <option value="">Selecciona un equipo</option>
        {equipos.map((e) => <option key={e.codigo} value={e.codigo}>{e.codigo} · {e.tipo}{e.estado !== "Disponible" ? ` (${e.estado})` : ""}</option>)}
      </select>
    </Field>

    <Field label="Novedad de origen (opcional)" error={errores.novedadId}>
      <select value={d.novedadId ?? ""} disabled={!d.equipo} onChange={(e) => elegirNovedad(e.target.value ? Number(e.target.value) : null)} className={`${input} w-full ${borde("novedadId")} disabled:bg-slate-50 disabled:text-slate-400`}>
        <option value="">{!d.equipo ? "Primero elige el equipo" : delEquipo.length ? "Sin novedad (preventivo u otro)" : "Este equipo no tiene novedades pendientes"}</option>
        {delEquipo.map((n) => <option key={n.id} value={n.id}>#{n.id} · {n.tipoNombre ?? TIPO_NOVEDAD[n.tipo]} · {fechaCorta(n.reportadoEn)} ({n.estado})</option>)}
      </select>
    </Field>
    {origen && <div className="rounded-xl bg-slate-50 p-4 text-sm">
      <div className="flex flex-wrap items-center gap-2"><span className="font-black">Novedad #{origen.id}</span>{origen.itemCritico && <ChipCritico />}</div>
      <p className="mt-1 text-slate-600">{origen.descripcion}</p>
      {origen.evaluacion && <p className="mt-2 text-xs font-bold text-slate-500">Evaluación: {origen.evaluacion.tipoMantenimiento} · {origen.evaluacion.descripcion}</p>}
    </div>}

    <Field label="Tipo de mantenimiento" error={errores.tipo}><Opciones etiqueta="Tipo de mantenimiento" opciones={TIPOS_MANTENIMIENTO} valor={d.tipo} onCambio={(tipo) => cambiar({ tipo })} /></Field>
    <Field label="Prioridad" error={errores.prioridad}><Opciones etiqueta="Prioridad" opciones={PRIORIDADES} valor={d.prioridad} onCambio={(prioridad) => cambiar({ prioridad })} /></Field>
    <Field label="Fecha programada" error={errores.fechaProgramada}>
      <input type="date" value={d.fechaProgramada} onChange={(e) => cambiar({ fechaProgramada: e.target.value })} className={`${input} w-full ${borde("fechaProgramada")}`} />
    </Field>
    <Field label="Descripción del trabajo (opcional)" error={errores.descripcion}>
      <textarea value={d.descripcion} onChange={(e) => cambiar({ descripcion: e.target.value })} className={`${input} min-h-24 w-full resize-y py-3 ${borde("descripcion")}`} placeholder="Ej. Cambio de aceite y filtros (servicio de 250 h)" />
    </Field>
    <AvisoError texto={error} />
  </Drawer>;
}
