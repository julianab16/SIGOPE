// Detalle de un mantenimiento. Lo usan la gestión de mantenimientos (editable) y el
// historial de equipos (solo lectura).
//   HU-18 CA4 reprogramar con motivo · HU-19 responsables · HU-20 estados
//   HU-21 actividades y materiales · HU-22 detalles y evidencias · HU-23 finalizar
import { useEffect, useState } from "react";
import { taller } from "../../services/taller";
import type { ActividadMantenimiento, Mantenimiento, MaterialMantenimiento, NovedadTaller, Responsable } from "../../types";
import CargaEvidencias from "../CargaEvidencias";
import { Cargando, Field, Icon, Toast, btnGhost, btnPrimary, card, input, textoError, type Aviso, type IconName } from "../ui";
import { AvisoError, Bloque, ChipCritico, ChipMantenimiento, ChipNovedad, ChipPrioridad, Dato, Dialogo, GaleriaEvidencias, TIPO_NOVEDAD, Vacio, fechaCorta, fechaHora, hoy } from "./comunes";

type Accion = "reprogramar" | "iniciar" | "cancelar" | "finalizar" | "asignar" | null;

export default function DetalleMantenimiento({ id, editable, onVolver, onCambio, textoVolver = "Volver a mantenimientos" }: {
  id: number;
  /** false: solo lectura (historial o usuario con permiso "Solo ver"). */
  editable: boolean;
  onVolver: () => void;
  onCambio?: (m: Mantenimiento) => void;
  textoVolver?: string;
}) {
  const [m, setM] = useState<Mantenimiento | null>(null);
  const [novedad, setNovedad] = useState<NovedadTaller | null>(null);
  const [error, setError] = useState("");
  const [aviso, setAviso] = useState<Aviso>(null);
  const [accion, setAccion] = useState<Accion>(null);

  useEffect(() => {
    let vigente = true;
    taller.mantenimientos.obtener(id).then(async (x) => {
      if (!vigente) return;
      setM(x);
      if (x.novedadId !== null) setNovedad(await taller.novedades.obtener(x.novedadId).catch(() => null));
    }).catch((e) => setError(textoError(e)));
    return () => { vigente = false; };
  }, [id]);

  /** Aplica el resultado de una acción, avisa a la lista y muestra el mensaje. */
  const aplicar = (x: Mantenimiento, texto?: string) => {
    setM(x); onCambio?.(x);
    if (texto) setAviso({ texto });
    if (x.novedadId !== null) taller.novedades.obtener(x.novedadId).then(setNovedad).catch(() => undefined);
  };

  if (error && !m) return <div><BotonVolver texto={textoVolver} onClick={onVolver} /><AvisoError texto={error} /></div>;
  if (!m) return <Cargando />;

  const abierto = m.estado === "Programado" || m.estado === "En ejecución";
  const gestiona = editable && abierto;

  return <div>
    <BotonVolver texto={textoVolver} onClick={onVolver} />

    {/* Encabezado con estado y acciones */}
    <section className={`${card} p-5 sm:p-6`}>
      <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
        <div className="flex min-w-0 items-start gap-4">
          <span className="grid size-14 shrink-0 place-items-center rounded-2xl bg-[#F5B800]/20 text-[#8A6500]"><Icon name="wrench" size={26} /></span>
          <div className="min-w-0">
            <p className="text-xs font-black uppercase tracking-wider text-slate-400">Mantenimiento #{m.id}</p>
            <h2 className="mt-1 text-2xl font-black sm:text-3xl">{m.equipo} <span className="text-base font-bold text-slate-400">{m.tipoEquipo}</span></h2>
            <div className="mt-2 flex flex-wrap items-center gap-2"><ChipMantenimiento estado={m.estado} /><ChipPrioridad prioridad={m.prioridad} /><span className="text-sm font-bold text-slate-500">{m.tipo}</span></div>
          </div>
        </div>
        {gestiona && <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap lg:justify-end">
          <button className={btnGhost} onClick={() => setAccion("reprogramar")}><Icon name="calendar" size={18} />Reprogramar</button>
          <button className={`${btnGhost} text-red-600`} onClick={() => setAccion("cancelar")}><Icon name="x" size={18} />Cancelar</button>
          {m.estado === "Programado" && <button className={`${btnPrimary} col-span-2`} onClick={() => setAccion("iniciar")}><Icon name="arrow" size={18} />Iniciar ejecución</button>}
          {m.estado === "En ejecución" && <button className={`${btnPrimary} col-span-2`} onClick={() => setAccion("finalizar")}><Icon name="check" size={18} />Finalizar</button>}
        </div>}
      </div>
      {gestiona && m.estado === "Programado" && !m.responsables.length && <p className="mt-4 flex items-center gap-2 rounded-xl bg-orange-50 p-3 text-sm font-bold text-orange-700"><Icon name="info" size={17} />Asigna al menos un responsable para poder iniciar la ejecución.</p>}
      {m.estado === "Cancelado" && <p className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-800"><strong>Cancelado:</strong> {m.motivoCancelacion}</p>}
      {m.estado === "Finalizado" && <div className="mt-4 rounded-xl bg-emerald-50 p-4 text-sm text-emerald-900">
        <p className="font-black">Finalizado el {m.finalizadoEn && fechaHora(m.finalizadoEn)} por {m.finalizadoPor}</p>
        {m.observacionesFinales && <p className="mt-1">{m.observacionesFinales}</p>}
        <p className="mt-1 font-bold">El equipo quedó {m.equipoFueraDeServicio ? "Fuera de servicio" : "Disponible"}.</p>
      </div>}
    </section>

    <div className="mt-6 grid gap-6 xl:grid-cols-3">
      <div className="space-y-6 xl:col-span-2">
        <Bloque titulo="Datos del mantenimiento" icono="clipboard">
          <dl className="grid gap-4 sm:grid-cols-3">
            <Dato etiqueta="Fecha programada">{fechaCorta(m.fechaProgramada)}</Dato>
            <Dato etiqueta="Creado por">{m.creadoPor}</Dato>
            <Dato etiqueta="Creado el">{fechaHora(m.creadoEn)}</Dato>
          </dl>
          <p className="mt-4 text-sm text-slate-600">{m.descripcion || <span className="text-slate-400">Sin descripción.</span>}</p>
          {novedad && <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4">
            <div className="flex flex-wrap items-center gap-2"><span className="text-sm font-black">Novedad de origen #{novedad.id}</span><ChipNovedad estado={novedad.estado} />{novedad.itemCritico && <ChipCritico />}</div>
            <p className="mt-1 text-sm text-slate-600">{novedad.tipoNombre ?? TIPO_NOVEDAD[novedad.tipo]} · {novedad.descripcion}</p>
            <p className="mt-1 text-xs text-slate-400">Reportada por {novedad.reportadoPor} el {fechaHora(novedad.reportadoEn)}</p>
          </div>}
        </Bloque>

        <Actividades m={m} editable={gestiona} onCambio={aplicar} />
        <Materiales m={m} editable={gestiona} onCambio={aplicar} />
        <DetallesYEvidencias m={m} editable={gestiona} onCambio={aplicar} />
      </div>

      <div className="space-y-6">
        <Bloque titulo="Responsables" icono="users" accion={gestiona && <button className="text-sm font-black text-[#8A6500] hover:underline" onClick={() => setAccion("asignar")}>{m.responsables.length ? "Reasignar" : "Asignar"}</button>}>
          {m.responsables.length ? <ul className="space-y-2">{m.responsables.map((r) => <li key={r.id} className="flex items-center gap-3"><span className="grid size-9 place-items-center rounded-full bg-[#2B2B2B] text-xs font-black text-white">{iniciales(r.nombre)}</span><span><span className="block text-sm font-black">{r.nombre}</span><span className="block text-xs text-slate-400">{r.rol}</span></span></li>)}</ul>
            : <p className="text-sm text-slate-500">Sin responsables asignados.</p>}
        </Bloque>
        <LineaDeTiempo m={m} />
      </div>
    </div>

    {accion === "reprogramar" && <Reprogramar m={m} onClose={() => setAccion(null)} onListo={(x) => { setAccion(null); aplicar(x, "Mantenimiento reprogramado."); }} />}
    {accion === "cancelar" && <Cancelar m={m} onClose={() => setAccion(null)} onListo={(x) => { setAccion(null); aplicar(x, "Mantenimiento cancelado."); }} />}
    {accion === "iniciar" && <Iniciar m={m} onClose={() => setAccion(null)} onListo={(x) => { setAccion(null); aplicar(x, `Mantenimiento en ejecución. ${x.equipo} quedó En mantenimiento.`); }} />}
    {accion === "finalizar" && <Finalizar m={m} onClose={() => setAccion(null)} onListo={(x) => { setAccion(null); aplicar(x, "Mantenimiento finalizado."); }} />}
    {accion === "asignar" && <Asignar m={m} onClose={() => setAccion(null)} onListo={(x) => { setAccion(null); aplicar(x, "Responsables actualizados."); }} />}
    {aviso && <Toast text={aviso.texto} error={aviso.error} onClose={() => setAviso(null)} />}
  </div>;
}

const iniciales = (nombre: string) => nombre.split(" ").map((p) => p[0]).slice(0, 2).join("");

function BotonVolver({ texto, onClick }: { texto: string; onClick: () => void }) {
  return <button onClick={onClick} className="mb-4 flex min-h-11 items-center gap-2 rounded-xl px-2 text-sm font-black text-[#8A6500] hover:bg-[#F5B800]/10"><span className="rotate-180"><Icon name="arrow" size={18} /></span>{texto}</button>;
}

/** Ejecuta una acción del servicio guardando el estado de carga y el error. */
function useAccion() {
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState("");
  const correr = async (fn: () => Promise<void>) => {
    setOcupado(true); setError("");
    try { await fn(); } catch (e) { setError(textoError(e)); } finally { setOcupado(false); }
  };
  return { ocupado, error, setError, correr };
}

// --- HU-21: actividades -----------------------------------------------------

function Actividades({ m, editable, onCambio }: { m: Mantenimiento; editable: boolean; onCambio: (m: Mantenimiento, texto?: string) => void }) {
  const [nueva, setNueva] = useState({ descripcion: "", fecha: hoy() });
  const [editando, setEditando] = useState<ActividadMantenimiento | null>(null);
  const { ocupado, error, setError, correr } = useAccion();

  const agregar = () => correr(async () => {
    if (!nueva.descripcion.trim()) throw new Error("Describe la actividad.");
    onCambio(await taller.mantenimientos.agregarActividad(m.id, nueva), "Actividad agregada.");
    setNueva({ descripcion: "", fecha: nueva.fecha });
  });
  const guardar = () => editando && correr(async () => {
    onCambio(await taller.mantenimientos.actualizarActividad(m.id, editando.id, { descripcion: editando.descripcion, fecha: editando.fecha }), "Actividad actualizada.");
    setEditando(null);
  });
  const eliminar = (a: ActividadMantenimiento) => correr(async () => onCambio(await taller.mantenimientos.eliminarActividad(m.id, a.id), "Actividad eliminada."));

  return <Bloque titulo={`Actividades realizadas (${m.actividades.length})`} icono="check">
    {m.actividades.length ? <ol className="space-y-2">{m.actividades.map((a) => editando?.id === a.id
      ? <li key={a.id} className="grid gap-2 rounded-xl border-2 border-[#F5B800] p-3 sm:grid-cols-[1fr_160px_auto]">
          <input aria-label="Descripción" value={editando.descripcion} onChange={(e) => setEditando({ ...editando, descripcion: e.target.value })} className={`${input} border-slate-200`} />
          <input aria-label="Fecha" type="date" value={editando.fecha} onChange={(e) => setEditando({ ...editando, fecha: e.target.value })} className={`${input} border-slate-200`} />
          <div className="flex gap-2"><button disabled={ocupado} className={btnPrimary} onClick={guardar}>Guardar</button><button className={btnGhost} onClick={() => { setEditando(null); setError(""); }}>Cancelar</button></div>
        </li>
      : <li key={a.id} className="flex items-start gap-3 rounded-xl bg-slate-50 p-3">
          <span className="mt-0.5 shrink-0 rounded-md bg-white px-2 py-1 text-xs font-black text-slate-500 ring-1 ring-slate-200">{fechaCorta(a.fecha)}</span>
          <p className="min-w-0 flex-1 text-sm">{a.descripcion}</p>
          {editable && <Acciones onEditar={() => setEditando(a)} onEliminar={() => void eliminar(a)} />}
        </li>)}</ol>
      : <Vacio icono="clipboard" titulo="Sin actividades" texto={editable ? "Registra al menos una actividad para poder finalizar." : undefined} />}
    {editable && <div className="mt-4 grid gap-2 border-t border-slate-100 pt-4 sm:grid-cols-[1fr_160px_auto]">
      <input aria-label="Nueva actividad" value={nueva.descripcion} onChange={(e) => setNueva({ ...nueva, descripcion: e.target.value })} onKeyDown={(e) => e.key === "Enter" && void agregar()} placeholder="Ej. Cambio de filtro de aire" className={`${input} border-slate-200`} />
      <input aria-label="Fecha de la actividad" type="date" value={nueva.fecha} onChange={(e) => setNueva({ ...nueva, fecha: e.target.value })} className={`${input} border-slate-200`} />
      <button disabled={ocupado} className={btnPrimary} onClick={() => void agregar()}><Icon name="plus" size={18} />Agregar</button>
    </div>}
    {error && <div className="mt-3"><AvisoError texto={error} /></div>}
  </Bloque>;
}

// --- HU-21: repuestos y materiales (sin inventario ni costos) ----------------

function Materiales({ m, editable, onCambio }: { m: Mantenimiento; editable: boolean; onCambio: (m: Mantenimiento, texto?: string) => void }) {
  const [nuevo, setNuevo] = useState({ descripcion: "", cantidad: "" });
  const [editando, setEditando] = useState<(Omit<MaterialMantenimiento, "cantidad"> & { cantidad: string }) | null>(null);
  const { ocupado, error, setError, correr } = useAccion();
  const numero = (v: string) => Number(v.replace(",", "."));

  const agregar = () => correr(async () => {
    if (!nuevo.descripcion.trim()) throw new Error("Describe el repuesto o material.");
    if (!(numero(nuevo.cantidad) > 0)) throw new Error("La cantidad debe ser mayor que cero.");
    onCambio(await taller.mantenimientos.agregarMaterial(m.id, { descripcion: nuevo.descripcion, cantidad: numero(nuevo.cantidad) }), "Material agregado.");
    setNuevo({ descripcion: "", cantidad: "" });
  });
  const guardar = () => editando && correr(async () => {
    onCambio(await taller.mantenimientos.actualizarMaterial(m.id, editando.id, { descripcion: editando.descripcion, cantidad: numero(editando.cantidad) }), "Material actualizado.");
    setEditando(null);
  });
  const eliminar = (x: MaterialMantenimiento) => correr(async () => onCambio(await taller.mantenimientos.eliminarMaterial(m.id, x.id), "Material eliminado."));

  return <Bloque titulo={`Repuestos y materiales (${m.materiales.length})`} icono="equipment">
    {m.materiales.length ? <div className="overflow-hidden rounded-xl border border-slate-200"><table className="w-full text-sm">
      <thead className="bg-slate-50"><tr><th className="px-4 py-2 text-left text-xs font-black uppercase tracking-wider text-slate-400">Descripción</th><th className="w-28 px-4 py-2 text-right text-xs font-black uppercase tracking-wider text-slate-400">Cantidad</th>{editable && <th className="w-24" />}</tr></thead>
      <tbody>{m.materiales.map((x) => editando?.id === x.id
        ? <tr key={x.id} className="border-t border-slate-100"><td className="p-2"><input aria-label="Descripción" value={editando.descripcion} onChange={(e) => setEditando({ ...editando, descripcion: e.target.value })} className={`${input} w-full border-slate-200`} /></td>
            <td className="p-2"><input aria-label="Cantidad" inputMode="decimal" value={editando.cantidad} onChange={(e) => setEditando({ ...editando, cantidad: e.target.value })} className={`${input} w-full border-slate-200 text-right`} /></td>
            <td className="p-2"><div className="flex gap-1"><button disabled={ocupado} aria-label="Guardar" className="grid size-10 place-items-center rounded-lg bg-[#F5B800]" onClick={guardar}><Icon name="check" size={18} /></button><button aria-label="Cancelar" className="grid size-10 place-items-center rounded-lg border border-slate-200" onClick={() => { setEditando(null); setError(""); }}><Icon name="x" size={18} /></button></div></td></tr>
        : <tr key={x.id} className="border-t border-slate-100"><td className="px-4 py-3">{x.descripcion}</td><td className="px-4 py-3 text-right font-black">{x.cantidad.toLocaleString("es-CO")}</td>
            {editable && <td className="px-2"><Acciones onEditar={() => setEditando({ ...x, cantidad: String(x.cantidad) })} onEliminar={() => void eliminar(x)} /></td>}</tr>)}</tbody>
    </table></div> : <p className="text-sm text-slate-500">No se han registrado repuestos ni materiales.</p>}
    {editable && <div className="mt-4 grid gap-2 border-t border-slate-100 pt-4 sm:grid-cols-[1fr_120px_auto]">
      <input aria-label="Nuevo material" value={nuevo.descripcion} onChange={(e) => setNuevo({ ...nuevo, descripcion: e.target.value })} placeholder="Ej. Filtro de aceite" className={`${input} border-slate-200`} />
      <input aria-label="Cantidad" inputMode="decimal" value={nuevo.cantidad} onChange={(e) => setNuevo({ ...nuevo, cantidad: e.target.value })} onKeyDown={(e) => e.key === "Enter" && void agregar()} placeholder="Cantidad" className={`${input} border-slate-200`} />
      <button disabled={ocupado} className={btnPrimary} onClick={() => void agregar()}><Icon name="plus" size={18} />Agregar</button>
    </div>}
    {error && <div className="mt-3"><AvisoError texto={error} /></div>}
  </Bloque>;
}

function Acciones({ onEditar, onEliminar }: { onEditar: () => void; onEliminar: () => void }) {
  return <div className="flex shrink-0 gap-1">
    <button aria-label="Editar" title="Editar" onClick={onEditar} className="grid size-9 place-items-center rounded-lg text-slate-400 hover:bg-white hover:text-[#8A6500]"><Icon name="edit" size={17} /></button>
    <button aria-label="Eliminar" title="Eliminar" onClick={onEliminar} className="grid size-9 place-items-center rounded-lg text-slate-400 hover:bg-white hover:text-red-600"><Icon name="trash" size={17} /></button>
  </div>;
}

// --- HU-22: detalles escritos y evidencias -----------------------------------

function DetallesYEvidencias({ m, editable, onCambio }: { m: Mantenimiento; editable: boolean; onCambio: (m: Mantenimiento, texto?: string) => void }) {
  const [texto, setTexto] = useState(m.detalles);
  const { ocupado, error, correr } = useAccion();
  useEffect(() => setTexto(m.detalles), [m.detalles]);

  const guardar = () => correr(async () => onCambio(await taller.mantenimientos.guardarDetalles(m.id, texto), "Detalles guardados."));

  return <Bloque titulo="Detalles y evidencias" icono="info">
    {editable ? <>
      <textarea aria-label="Detalles del trabajo" value={texto} onChange={(e) => setTexto(e.target.value)} className={`${input} min-h-28 w-full resize-y border-slate-200 py-3`} placeholder="Hallazgos, causa de la falla, recomendaciones…" />
      <div className="mt-2 flex justify-end"><button disabled={ocupado || texto.trim() === m.detalles} className={btnGhost} onClick={() => void guardar()}>{ocupado ? "Guardando…" : "Guardar detalles"}</button></div>
    </> : <p className="whitespace-pre-line text-sm text-slate-600">{m.detalles || <span className="text-slate-400">Sin detalles escritos.</span>}</p>}
    {error && <div className="mt-3"><AvisoError texto={error} /></div>}
    <div className="mt-5"><GaleriaEvidencias evidencias={m.evidencias} /></div>
    {editable && m.evidencias.length < 5 && <CargaEvidencias key={m.evidencias.length} tipo="maintenance" idRegistro={m.id} existentes={m.evidencias.length} ocultarSubidos
      subirArchivo={(archivo) => taller.mantenimientos.subirEvidencia(m.id, archivo)}
      onSubida={() => void taller.mantenimientos.obtener(m.id).then((x) => onCambio(x, "Evidencia adjuntada."))} />}
  </Bloque>;
}

// --- Línea de tiempo: estados, reprogramaciones y asignaciones (HU-18 CA4, HU-19 CA2, HU-20 CA3) ---

function LineaDeTiempo({ m }: { m: Mantenimiento }) {
  const eventos: { fecha: string; icono: IconName; titulo: string; detalle: string; usuario: string }[] = [
    ...m.historialEstados.map((h) => ({ fecha: h.fecha, icono: (h.a === "Cancelado" ? "x" : h.a === "Finalizado" ? "check" : h.de ? "arrow" : "plus") as IconName, titulo: h.de ? `${h.de} → ${h.a}` : "Programado", detalle: h.motivo, usuario: h.usuario })),
    ...m.reprogramaciones.map((r) => ({ fecha: r.fecha, icono: "calendar" as IconName, titulo: `Reprogramado: ${fechaCorta(r.fechaAnterior)} → ${fechaCorta(r.fechaNueva)}`, detalle: r.motivo, usuario: r.usuario })),
    ...m.asignaciones.map((a, i) => ({ fecha: a.fecha, icono: "users" as IconName, titulo: i === 0 ? "Responsables asignados" : "Responsables reasignados", detalle: a.responsables.join(", "), usuario: a.usuario })),
  ].sort((a, b) => b.fecha.localeCompare(a.fecha));

  return <Bloque titulo="Historial" icono="history">
    <ol className="relative space-y-4 before:absolute before:bottom-2 before:left-[15px] before:top-2 before:w-0.5 before:bg-slate-200">
      {eventos.map((e, i) => <li key={i} className="relative flex gap-3">
        <span className="relative z-10 grid size-8 shrink-0 place-items-center rounded-full bg-white text-[#8A6500] ring-2 ring-slate-200"><Icon name={e.icono} size={15} /></span>
        <div className="min-w-0 pt-0.5"><p className="text-sm font-black">{e.titulo}</p>{e.detalle && <p className="text-sm text-slate-600">{e.detalle}</p>}<p className="text-xs text-slate-400">{e.usuario} · {fechaHora(e.fecha)}</p></div>
      </li>)}
    </ol>
  </Bloque>;
}

// --- Diálogos de acciones -------------------------------------------------------

type PropsDialogo = { m: Mantenimiento; onClose: () => void; onListo: (m: Mantenimiento) => void };

function Reprogramar({ m, onClose, onListo }: PropsDialogo) {
  const [fecha, setFecha] = useState(m.fechaProgramada);
  const [motivo, setMotivo] = useState("");
  const { ocupado, error, correr } = useAccion();
  const listo = () => correr(async () => {
    if (fecha === m.fechaProgramada) throw new Error("Elige una fecha diferente a la actual.");
    if (!motivo.trim()) throw new Error("Escribe el motivo de la reprogramación.");
    onListo(await taller.mantenimientos.reprogramar(m.id, fecha, motivo));
  });
  return <Dialogo titulo="Reprogramar" descripcion={`Fecha actual: ${fechaCorta(m.fechaProgramada)}. El cambio queda registrado en el historial.`} onClose={onClose}
    footer={<><button className={`${btnGhost} flex-1`} onClick={onClose}>Cancelar</button><button disabled={ocupado} className={`${btnPrimary} flex-1`} onClick={() => void listo()}>Reprogramar</button></>}>
    <Field label="Nueva fecha"><input type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} className={`${input} w-full border-slate-200`} /></Field>
    <Field label="Motivo"><textarea value={motivo} onChange={(e) => setMotivo(e.target.value)} className={`${input} min-h-24 w-full resize-y border-slate-200 py-3`} placeholder="Ej. Esperando repuestos" /></Field>
    <AvisoError texto={error} />
  </Dialogo>;
}

function Cancelar({ m, onClose, onListo }: PropsDialogo) {
  const [motivo, setMotivo] = useState("");
  const { ocupado, error, correr } = useAccion();
  const listo = () => correr(async () => {
    if (!motivo.trim()) throw new Error("El motivo de cancelación es obligatorio.");
    onListo(await taller.mantenimientos.cambiarEstado(m.id, "Cancelado", motivo));
  });
  return <Dialogo titulo="Cancelar mantenimiento" descripcion="Un mantenimiento cancelado ya no se puede modificar." onClose={onClose}
    footer={<><button className={`${btnGhost} flex-1`} onClick={onClose}>Volver</button><button disabled={ocupado} className={`${btnPrimary} flex-1 !bg-red-600 !text-white`} onClick={() => void listo()}>Cancelar mantenimiento</button></>}>
    <Field label="Motivo"><textarea value={motivo} onChange={(e) => setMotivo(e.target.value)} className={`${input} min-h-24 w-full resize-y border-slate-200 py-3`} placeholder="Ej. El equipo se envió al proveedor" /></Field>
    <AvisoError texto={error} />
  </Dialogo>;
}

function Iniciar({ m, onClose, onListo }: PropsDialogo) {
  const { ocupado, error, correr } = useAccion();
  const sinResponsables = !m.responsables.length;
  return <Dialogo titulo="Iniciar ejecución" descripcion={sinResponsables ? undefined : `${m.equipo} pasará a estado "En mantenimiento" y no estará disponible para operar.`} onClose={onClose}
    footer={<><button className={`${btnGhost} flex-1`} onClick={onClose}>Volver</button><button disabled={ocupado || sinResponsables} className={`${btnPrimary} flex-1`} onClick={() => void correr(async () => onListo(await taller.mantenimientos.cambiarEstado(m.id, "En ejecución")))}>Iniciar</button></>}>
    {sinResponsables && <AvisoError texto="Sin responsable no puede pasar a En ejecución. Asigna al menos uno primero." />}
    {error && <AvisoError texto={error} />}
  </Dialogo>;
}

function Finalizar({ m, onClose, onListo }: PropsDialogo) {
  const [observaciones, setObservaciones] = useState("");
  const [fueraDeServicio, setFueraDeServicio] = useState(false);
  const { ocupado, error, correr } = useAccion();
  const sinActividades = !m.actividades.length;
  return <Dialogo titulo="Finalizar mantenimiento" descripcion="Se registra la fecha y hora de cierre. Después no se podrá editar." onClose={onClose}
    footer={<><button className={`${btnGhost} flex-1`} onClick={onClose}>Volver</button><button disabled={ocupado || sinActividades} className={`${btnPrimary} flex-1`} onClick={() => void correr(async () => onListo(await taller.mantenimientos.finalizar(m.id, { observaciones, fueraDeServicio })))}>Finalizar</button></>}>
    {sinActividades && <AvisoError texto="Registra al menos una actividad antes de finalizar." />}
    <Field label="Observaciones finales"><textarea value={observaciones} onChange={(e) => setObservaciones(e.target.value)} className={`${input} min-h-24 w-full resize-y border-slate-200 py-3`} placeholder="Ej. Equipo probado en patio, sin fugas" /></Field>
    <div>
      <p className="mb-2 text-sm font-extrabold text-slate-700">¿Cómo queda el equipo?</p>
      <div className="grid grid-cols-2 gap-2">
        {[false, true].map((fuera) => <button key={String(fuera)} type="button" onClick={() => setFueraDeServicio(fuera)} aria-pressed={fueraDeServicio === fuera}
          className={`min-h-12 rounded-xl border-2 px-3 text-sm font-black ${fueraDeServicio === fuera ? (fuera ? "border-red-500 bg-red-50 text-red-700" : "border-emerald-500 bg-emerald-50 text-emerald-700") : "border-slate-200 text-slate-500"}`}>{fuera ? "Fuera de servicio" : "Disponible"}</button>)}
      </div>
    </div>
    {m.novedadId !== null && <p className="text-sm text-slate-500">La novedad #{m.novedadId} pasará a <strong>Atendida</strong> y quedará sin edición.</p>}
    <AvisoError texto={error} />
  </Dialogo>;
}

function Asignar({ m, onClose, onListo }: PropsDialogo) {
  const [lista, setLista] = useState<Responsable[] | null>(null);
  const [elegidos, setElegidos] = useState<number[]>(m.responsables.map((r) => r.id));
  const [buscar, setBuscar] = useState("");
  const { ocupado, error, setError, correr } = useAccion();
  useEffect(() => { taller.responsables.listar().then(setLista).catch((e) => setError(textoError(e))); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const alternar = (id: number) => setElegidos((x) => (x.includes(id) ? x.filter((y) => y !== id) : [...x, id]));
  const visibles = (lista ?? []).filter((r) => r.nombre.toLowerCase().includes(buscar.trim().toLowerCase()));
  const listo = () => correr(async () => {
    if (!elegidos.length) throw new Error("Elige al menos un responsable.");
    onListo(await taller.mantenimientos.asignar(m.id, elegidos));
  });
  return <Dialogo titulo={m.responsables.length ? "Reasignar responsables" : "Asignar responsables"} descripcion="Solo aparecen usuarios activos. Cada cambio queda registrado." onClose={onClose}
    footer={<><button className={`${btnGhost} flex-1`} onClick={onClose}>Cancelar</button><button disabled={ocupado || !lista} className={`${btnPrimary} flex-1`} onClick={() => void listo()}>Guardar ({elegidos.length})</button></>}>
    <div className="relative"><Icon name="search" size={18} className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" /><input aria-label="Buscar responsable" value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="Buscar por nombre" className={`${input} w-full border-slate-200 pl-11`} /></div>
    {!lista ? <Cargando /> : <ul className="max-h-72 space-y-1 overflow-y-auto">{visibles.map((r) => <li key={r.id}>
      <label className={`flex min-h-12 cursor-pointer items-center gap-3 rounded-xl px-3 ${elegidos.includes(r.id) ? "bg-[#F5B800]/15" : "hover:bg-slate-50"}`}>
        <input type="checkbox" checked={elegidos.includes(r.id)} onChange={() => alternar(r.id)} className="size-5 accent-[#F5B800]" />
        <span className="min-w-0 flex-1"><span className="block text-sm font-black">{r.nombre}</span><span className="block text-xs text-slate-400">{r.rol}</span></span>
      </label>
    </li>)}</ul>}
    <AvisoError texto={error} />
  </Dialogo>;
}
