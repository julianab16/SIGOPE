import { useEffect, useState } from "react";
import { Cargando, Drawer, Field, Icon, Tabs, btnGhost, btnPrimary, card, input, textoError } from "../components/ui";
import { api } from "../services/api";
import { suiteApi, type NewsTypeCatalog, type SSTAction, type SSTEquipmentStatus, type SSTReport, type SSTTracking } from "../services/suite";

const TABS = ["Reportes", "Estado de equipos"];
const STATUS_LABEL: Record<string, string> = {
  abierto: "Abierto",
  en_seguimiento: "En seguimiento",
  cerrado: "Cerrado",
  pendiente: "Pendiente",
  atendida: "Atendida",
  usable: "Disponible",
  en_mantenimiento: "En mantenimiento",
  no_usable: "Fuera de servicio",
  con_falla_critica: "Con falla crítica",
  // Estados de novedades e incidentes (mismos nombres que el backend).
  repostado: "Reportado",
  reported: "Reportado",
  in_review: "En revisión",
  in_progress: "En atención",
  resolved: "Resuelto",
  closed: "Cerrado",
  // Estados de mantenimiento.
  programado: "Programado",
  en_ejecucion: "En ejecución",
  finalizado: "Finalizado",
  cancelado: "Cancelado",
};
// En las novedades el backend llama "Atendido" al estado resuelto.
const STATUS_LABEL_NOVEDAD: Record<string, string> = { resolved: "Atendido" };
const SEVERIDAD_LABEL: Record<string, string> = { leve: "Leve", media: "Media", grave: "Grave" };
/** Nombre legible de una severidad; las del catálogo que no se conocen se muestran con mayúscula inicial. */
const nombreSeveridad = (codigo?: string) => codigo ? SEVERIDAD_LABEL[codigo] ?? codigo.charAt(0).toUpperCase() + codigo.slice(1).replace(/_/g, " ") : "";
const FECHA = (value: string) => new Date(value).toLocaleString("es-CO", { dateStyle: "short", timeStyle: "short" });

export default function SeguimientoSST({ puedeGestionar = true }: { puedeGestionar?: boolean } = {}) {
  const inicial = new URLSearchParams(location.hash.split("?")[1] ?? "");
  const [tab, setTab] = useState(TABS.includes(inicial.get("tab") ?? "") ? inicial.get("tab")! : TABS[0]);
  const [reportes, setReportes] = useState<SSTReport[]>([]);
  const [tiposNovedad, setTiposNovedad] = useState<NewsTypeCatalog[]>([]);
  const [equipos, setEquipos] = useState<SSTEquipmentStatus[]>([]);
  const [tiposEquipoDisponibles, setTiposEquipoDisponibles] = useState<[number, string][]>([]);
  const [tipoEquipo, setTipoEquipo] = useState("");
  const [estadoEquipo, setEstadoEquipo] = useState("");
  const [seleccionado, setSeleccionado] = useState<SSTReport | null>(null);
  // HU-28 CA3: mantenimiento en curso de un equipo, en solo lectura.
  const [mantenimientoVisto, setMantenimientoVisto] = useState<SSTEquipmentStatus | null>(null);
  const [tracking, setTracking] = useState<SSTTracking | null>(null);
  const [responsables, setResponsables] = useState<{ id: number; name: string; role: string }[]>([]);
  const [nota, setNota] = useState("");
  const [accion, setAccion] = useState({ description: "", responsible: "", commitment_date: "" });
  const [estadoNuevo, setEstadoNuevo] = useState<SSTTracking["status"]>("en_seguimiento");
  const [observacionCierre, setObservacionCierre] = useState("");
  const [cargando, setCargando] = useState(true);
  const [cargandoDetalle, setCargandoDetalle] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState("");
  const [mensaje, setMensaje] = useState("");

  const cargar = async () => {
    setError("");
    try {
      const registros = await suiteApi.sst.reports();
      const tipos = await suiteApi.catalogs.newsTypes.list();
      setReportes(registros);
      setTiposNovedad(tipos);
    } catch (e) {
      setError(textoError(e));
    } finally {
      setCargando(false);
    }
  };

  const cargarEquipos = async () => {
    setCargando(true);
    setError("");
    try {
      const rows = await suiteApi.sst.equipmentStatus({
        tipo: tipoEquipo ? Number(tipoEquipo) : undefined,
        estado: estadoEquipo || undefined,
      });
      setEquipos(rows);
      if (!tipoEquipo && !estadoEquipo) {
        setTiposEquipoDisponibles([...new Map(rows.map((item) => [item.equipment_type, item.equipment_type_name])).entries()]);
      }
    } catch (e) {
      setError(textoError(e));
    } finally {
      setCargando(false);
    }
  };

  useEffect(() => { void cargar(); }, []);
  useEffect(() => { if (tab === "Estado de equipos") void cargarEquipos(); }, [tab, tipoEquipo, estadoEquipo]);

  useEffect(() => {
    const leerTab = () => {
      const selectedTab = new URLSearchParams(location.hash.split("?")[1] ?? "").get("tab");
      if (selectedTab && TABS.includes(selectedTab)) setTab(selectedTab);
    };
    window.addEventListener("hashchange", leerTab);
    return () => window.removeEventListener("hashchange", leerTab);
  }, []);

  useEffect(() => {
    const abrirDesdeHash = () => {
    const params = new URLSearchParams(location.hash.split("?")[1] ?? "");
    const type = params.get("record_type");
    const id = Number(params.get("record_id"));
    if ((type === "news" || type === "incident") && id && reportes.length) {
      const found = reportes.find((report) => report.recordType === type && report.id === id);
      if (found) void abrirDetalle(found);
    }
    };
    abrirDesdeHash();
    window.addEventListener("hashchange", abrirDesdeHash);
    return () => window.removeEventListener("hashchange", abrirDesdeHash);
  }, [reportes]);

  const abrirDetalle = async (reporte: SSTReport) => {
    setSeleccionado(reporte);
    setTracking(null);
    setCargandoDetalle(true);
    setError("");
    setMensaje("");
    try {
      const detalle = await suiteApi.sst.tracking(reporte.recordType, reporte.id);
      const listaResponsables = puedeGestionar ? await suiteApi.sst.responsibles() : [];
      setTracking(detalle);
      setResponsables(listaResponsables);
      setEstadoNuevo(detalle.status === "abierto" ? "en_seguimiento" : detalle.status);
      setNota("");
      setAccion({ description: "", responsible: "", commitment_date: "" });
      setObservacionCierre("");
    } catch (e) {
      setError(textoError(e));
    } finally {
      setCargandoDetalle(false);
    }
  };

  const refrescarDetalle = async () => {
    if (!seleccionado) return;
    setTracking(await suiteApi.sst.tracking(seleccionado.recordType, seleccionado.id));
  };

  const guardarObservacion = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!seleccionado || !nota.trim()) return;
    setGuardando(true);
    setError("");
    setMensaje("");
    try {
      await suiteApi.sst.addObservation(seleccionado.recordType, seleccionado.id, nota.trim());
      await refrescarDetalle();
      setNota("");
      setMensaje("Observación agregada.");
      await cargar();
    } catch (e) {
      setError(textoError(e));
    } finally {
      setGuardando(false);
    }
  };

  const guardarAccion = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!seleccionado) return;
    setGuardando(true);
    setError("");
    setMensaje("");
    try {
      await suiteApi.sst.addAction(seleccionado.recordType, seleccionado.id, {
        description: accion.description.trim(),
        responsible: Number(accion.responsible),
        commitment_date: accion.commitment_date,
      });
      await refrescarDetalle();
      setAccion({ description: "", responsible: "", commitment_date: "" });
      setMensaje("Acción de seguimiento agregada.");
      await cargar();
    } catch (e) {
      setError(textoError(e));
    } finally {
      setGuardando(false);
    }
  };

  const guardarEstado = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!seleccionado) return;
    setGuardando(true);
    setError("");
    setMensaje("");
    try {
      await suiteApi.sst.updateStatus(seleccionado.recordType, seleccionado.id, estadoNuevo, observacionCierre);
      await refrescarDetalle();
      setObservacionCierre("");
      setMensaje(estadoNuevo === "cerrado" ? "Seguimiento cerrado." : "Estado actualizado.");
      await cargar();
    } catch (e) {
      setError(textoError(e));
    } finally {
      setGuardando(false);
    }
  };

  const nombreTipo = (code: string) => tiposNovedad.find((tipo) => tipo.code === code)?.name ?? code;
  const nombreEstado = (status: string, tipo?: SSTReport["recordType"]) =>
    (tipo === "news" ? STATUS_LABEL_NOVEDAD[status] : undefined) ?? STATUS_LABEL[status] ?? status;

  if (cargando && !reportes.length && tab === "Reportes") return <Cargando />;

  return <section>
    <div className="mb-6">
      <h2 className="text-2xl font-black">Seguimiento y seguridad</h2>
      <p className="mt-1 text-sm text-slate-500">Gestiona reportes SST, consulta el estado de los equipos y atiende alertas críticas.</p>
    </div>
    <div className="mb-5"><Tabs tabs={TABS} value={tab} onChange={(value) => { setTab(value); setError(""); setMensaje(""); location.hash = `sst?tab=${encodeURIComponent(value)}`; }} /></div>
    {error && !seleccionado && <p role="alert" className="mb-4 rounded-xl bg-red-50 p-4 text-sm font-bold text-red-700">{error}</p>}
    {mensaje && !seleccionado && <p role="status" className="mb-4 rounded-xl bg-emerald-50 p-4 text-sm font-bold text-emerald-800">{mensaje}</p>}

    {tab === "Reportes" && (cargando ? <Cargando /> : reportes.length === 0
      ? <div className={`${card} p-8 text-center text-sm font-semibold text-slate-500`}>No hay reportes disponibles para seguimiento.</div>
      : <div className={`${card} overflow-hidden`}>
        <div className="overflow-x-auto"><table className="w-full min-w-[850px]">
          <thead className="border-b border-slate-200 bg-slate-50"><tr>{["Fecha", "Reporte", "Equipo", "Reportado por", "Estado", ""].map((heading) => <th key={heading} className="px-4 py-3 text-left text-xs font-black uppercase tracking-wider text-slate-400">{heading}</th>)}</tr></thead>
          <tbody className="divide-y divide-slate-100">{reportes.map((reporte) => <tr key={`${reporte.recordType}-${reporte.id}`}>
            <td className="px-4 py-4 text-sm text-slate-600">{FECHA(reporte.reportedAt)}</td>
            <td className="px-4 py-4"><p className="font-black">{reporte.recordType === "news" ? nombreTipo(reporte.title) : `${reporte.title} · ${nombreSeveridad(reporte.severity)}`}</p><p className="mt-1 max-w-xs truncate text-xs text-slate-500">{reporte.description}</p></td>
            <td className="px-4 py-4"><p className="text-sm font-bold">{reporte.equipmentCode}</p><p className="text-xs text-slate-500">{reporte.equipmentType}</p></td>
            <td className="px-4 py-4 text-sm">{reporte.reporter || "—"}</td>
            <td className="px-4 py-4"><span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-extrabold text-slate-600">{nombreEstado(reporte.status, reporte.recordType)}</span></td>
            <td className="px-4 py-4"><button className="rounded-lg bg-[#F5B800]/20 px-3 py-2 text-xs font-black text-[#765800] hover:bg-[#F5B800]/35" onClick={() => void abrirDetalle(reporte)}>Ver seguimiento</button></td>
          </tr>)}</tbody>
        </table></div>
      </div>)}

    {tab === "Estado de equipos" && <div>
      <div className={`${card} mb-5 grid gap-3 p-4 sm:grid-cols-2`}>
        <Field label="Tipo de equipo"><select value={tipoEquipo} onChange={(e) => setTipoEquipo(e.target.value)} className={`${input} w-full border-slate-200`}><option value="">Todos los tipos</option>{tiposEquipoDisponibles.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></Field>
        <Field label="Estado"><select value={estadoEquipo} onChange={(e) => setEstadoEquipo(e.target.value)} className={`${input} w-full border-slate-200`}><option value="">Todos los estados</option><option value="usable">Disponible</option><option value="en_mantenimiento">En mantenimiento</option><option value="no_usable">Fuera de servicio</option><option value="con_falla_critica">Con falla crítica</option></select></Field>
      </div>
      {cargando ? <Cargando /> : equipos.length === 0
        ? <div className={`${card} p-8 text-center text-sm font-semibold text-slate-500`}>No se encontraron equipos con estos filtros.</div>
        : <div className={`${card} overflow-hidden`}><div className="overflow-x-auto"><table className="w-full min-w-[760px]">
          <thead className="border-b border-slate-200 bg-slate-50"><tr>{["Equipo", "Tipo", "Estado", "Última inspección", "Mantenimiento activo"].map((heading) => <th key={heading} className="px-4 py-3 text-left text-xs font-black uppercase tracking-wider text-slate-400">{heading}</th>)}</tr></thead>
          <tbody className="divide-y divide-slate-100">{equipos.map((equipo) => <tr key={equipo.identifier}>
            <td className="px-4 py-4"><p className="font-black">{equipo.identifier}</p><p className="text-xs text-slate-500">{equipo.plate} · {equipo.model}</p></td>
            <td className="px-4 py-4 text-sm">{equipo.equipment_type_name}</td>
            <td className="px-4 py-4"><span className={`rounded-full px-3 py-1 text-xs font-extrabold ${equipo.has_critical_failure ? "bg-red-100 text-red-700" : "bg-slate-100 text-slate-600"}`}>{equipo.status_display}</span></td>
            <td className="px-4 py-4 text-sm">{equipo.last_inspection ? <><p className="font-bold">{equipo.last_inspection.global_result_display}</p><p className="text-xs text-slate-500">{FECHA(equipo.last_inspection.performed_at)} · {equipo.last_inspection.performed_by}</p></> : "Sin inspecciones"}</td>
            <td className="px-4 py-4 text-sm">{equipo.active_maintenance ? <button onClick={() => setMantenimientoVisto(equipo)} className="text-left hover:underline"><p className="font-bold text-[#8A6500]">{equipo.active_maintenance.maintenance_type_display} · {nombreEstado(equipo.active_maintenance.status)}</p><p className="text-xs text-slate-500">{equipo.active_maintenance.scheduled_date} · Prioridad {equipo.active_maintenance.priority}</p></button> : "Ninguno"}</td>
          </tr>)}</tbody>
        </table></div></div>}
    </div>}

    {mantenimientoVisto?.active_maintenance && <Drawer title={`Mantenimiento #${mantenimientoVisto.active_maintenance.id}`} subtitle={`${mantenimientoVisto.identifier} · ${mantenimientoVisto.equipment_type_name}`} onClose={() => setMantenimientoVisto(null)} footer={<button className={`${btnGhost} w-full`} onClick={() => setMantenimientoVisto(null)}>Cerrar</button>}>
      <p className="rounded-xl bg-slate-100 p-3 text-sm font-semibold text-slate-600">Solo lectura. La gestión del mantenimiento la hace el jefe de taller.</p>
      <dl className="grid grid-cols-2 gap-4">
        {[
          ["Tipo", mantenimientoVisto.active_maintenance.maintenance_type_display],
          ["Estado", nombreEstado(mantenimientoVisto.active_maintenance.status)],
          ["Fecha programada", mantenimientoVisto.active_maintenance.scheduled_date],
          ["Prioridad", mantenimientoVisto.active_maintenance.priority.charAt(0).toUpperCase() + mantenimientoVisto.active_maintenance.priority.slice(1)],
          ["Equipo", `${mantenimientoVisto.identifier}${mantenimientoVisto.model ? ` · ${mantenimientoVisto.model}` : ""}`],
          ["Estado del equipo", mantenimientoVisto.status_display],
        ].map(([etiqueta, valor]) => <div key={etiqueta}><dt className="text-xs font-black uppercase tracking-wider text-slate-400">{etiqueta}</dt><dd className="mt-1 text-sm font-bold">{valor}</dd></div>)}
      </dl>
    </Drawer>}

    {seleccionado && <Drawer title={`Seguimiento · ${seleccionado.equipmentCode}`} subtitle={`${seleccionado.recordType === "news" ? nombreTipo(seleccionado.title) : "Incidente"} · ${FECHA(seleccionado.reportedAt)}`} onClose={() => { setSeleccionado(null); setTracking(null); setError(""); setMensaje(""); }} footer={<button className={`${btnGhost} w-full`} onClick={() => { setSeleccionado(null); setTracking(null); setError(""); setMensaje(""); }}>Cerrar</button>}>
      {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm font-bold text-red-700">{error}</p>}
      {mensaje && <p role="status" className="rounded-xl bg-emerald-50 p-3 text-sm font-bold text-emerald-800">{mensaje}</p>}
      {cargandoDetalle || !tracking ? <Cargando /> : <>
        <div className="rounded-xl bg-slate-50 p-4"><p className="text-sm font-black">Estado: {tracking.status_display}</p><p className="mt-2 whitespace-pre-wrap text-sm text-slate-600">{seleccionado.description}</p><p className="mt-2 text-xs text-slate-500">Reportado por {seleccionado.reporter || "—"}</p></div>
        <section><h3 className="font-black">Observaciones</h3>
          {tracking.observations.length ? <ul className="mt-3 space-y-3">{tracking.observations.map((observation) => <li key={observation.id} className={`rounded-xl p-3 ${observation.is_closing ? "bg-emerald-50" : "bg-slate-50"}`}><p className="whitespace-pre-wrap text-sm">{observation.note}</p><p className="mt-2 text-xs text-slate-500">{observation.created_by_name} · {FECHA(observation.created_at)}{observation.is_closing ? " · Cierre" : ""}</p></li>)}</ul> : <p className="mt-2 text-sm text-slate-500">Sin observaciones.</p>}
        </section>
        <section><h3 className="font-black">Acciones</h3>
          {tracking.actions.length ? <ul className="mt-3 space-y-3">{tracking.actions.map((action) => <AccionSST key={action.id} action={action} />)}</ul> : <p className="mt-2 text-sm text-slate-500">Sin acciones registradas.</p>}
        </section>
        {puedeGestionar && tracking.status !== "cerrado" && <>
          <form onSubmit={guardarObservacion} className="space-y-3 rounded-xl border border-slate-200 p-4">
            <h3 className="font-black">Agregar observación</h3>
            <textarea required maxLength={5000} value={nota} onChange={(e) => setNota(e.target.value)} className={`${input} min-h-24 w-full border-slate-200 py-3`} placeholder="Describe el hallazgo o seguimiento" />
            <button disabled={guardando} className={`${btnPrimary} w-full`}>{guardando ? "Guardando..." : "Registrar observación"}</button>
          </form>
          <form onSubmit={guardarAccion} className="space-y-3 rounded-xl border border-slate-200 p-4">
            <h3 className="font-black">Crear acción de seguimiento</h3>
            <textarea required maxLength={3000} value={accion.description} onChange={(e) => setAccion({ ...accion, description: e.target.value })} className={`${input} min-h-20 w-full border-slate-200 py-3`} placeholder="Acción correctiva o preventiva" />
            <Field label="Responsable"><select required value={accion.responsible} onChange={(e) => setAccion({ ...accion, responsible: e.target.value })} className={`${input} w-full border-slate-200`}><option value="">Selecciona un responsable</option>{responsables.map((responsable) => <option key={responsable.id} value={responsable.id}>{responsable.name} · {responsable.role}</option>)}</select></Field>
            {responsables.length === 0 && <p className="text-sm text-slate-500">No hay usuarios activos con rol Jefe de Taller para asignar.</p>}
            <Field label="Fecha de compromiso"><input required type="date" value={accion.commitment_date} onChange={(e) => setAccion({ ...accion, commitment_date: e.target.value })} className={`${input} w-full border-slate-200`} /></Field>
            <button disabled={guardando || responsables.length === 0} className={`${btnPrimary} w-full`}>{guardando ? "Guardando..." : "Agregar acción"}</button>
          </form>
          <form onSubmit={guardarEstado} className="space-y-3 rounded-xl border border-slate-200 p-4">
            <h3 className="font-black">Actualizar estado</h3>
            <Field label="Nuevo estado"><select value={estadoNuevo} onChange={(e) => setEstadoNuevo(e.target.value as SSTTracking["status"])} className={`${input} w-full border-slate-200`}><option value="abierto">Abierto</option><option value="en_seguimiento">En seguimiento</option><option value="cerrado">Cerrado</option></select></Field>
            {estadoNuevo === "cerrado" && <Field label="Observación de cierre"><textarea required value={observacionCierre} onChange={(e) => setObservacionCierre(e.target.value)} className={`${input} min-h-20 w-full border-slate-200 py-3`} /></Field>}
            <button disabled={guardando} className={`${btnPrimary} w-full`}>{guardando ? "Guardando..." : "Guardar estado"}</button>
          </form>
        </>}
        {!puedeGestionar && <p className="rounded-xl bg-slate-100 p-3 text-sm font-semibold text-slate-600">Tienes acceso de consulta; solo los usuarios con gestión SST pueden actualizar el seguimiento.</p>}
        {puedeGestionar && tracking.status === "cerrado" && <p className="rounded-xl bg-slate-100 p-3 text-sm font-semibold text-slate-600">El seguimiento está cerrado y ya no admite cambios.</p>}
      </>}
    </Drawer>}
  </section>;
}

function AccionSST({ action }: { action: SSTAction }) {
  return <li className="rounded-xl bg-slate-50 p-3"><p className="whitespace-pre-wrap text-sm font-bold">{action.description}</p><p className="mt-2 text-xs text-slate-500">Responsable: {action.responsible_name} · Compromiso: {action.commitment_date}</p><p className="mt-1 text-xs text-slate-400">Creada por {action.created_by_name} · {FECHA(action.created_at)}{action.completed ? " · Completada" : ""}</p></li>;
}

