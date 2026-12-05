import { useEffect, useState } from "react";
import { Cargando, Field, Icon, Switch, Tabs, btnGhost, btnPrimary, card, input, textoError } from "../components/ui";
import { suiteApi, type NewsTypeCatalog, type SeverityCatalog, type SystemParameterHistory, type SystemParameters } from "../services/suite";

const FORMATOS = ["pdf", "jpg", "jpeg", "png", "webp"];
const PESTANAS = ["Parámetros", "Tipos de novedad", "Severidades", "Historial"];
type TipoDraft = { name: string; description: string };
type SeveridadDraft = { name: string; level: number; color_hex: string };

export default function ConfiguracionSistema() {
  const [pestana, setPestana] = useState(PESTANAS[0]);
  const [parametros, setParametros] = useState<SystemParameters | null>(null);
  const [tipos, setTipos] = useState<NewsTypeCatalog[]>([]);
  const [severidades, setSeveridades] = useState<SeverityCatalog[]>([]);
  const [historial, setHistorial] = useState<SystemParameterHistory[]>([]);
  const [tipoDraft, setTipoDraft] = useState<TipoDraft>({ name: "", description: "" });
  const [severidadDraft, setSeveridadDraft] = useState<SeveridadDraft>({ name: "", level: 1, color_hex: "#64748b" });
  const [tipoEditando, setTipoEditando] = useState<number | null>(null);
  const [severidadEditando, setSeveridadEditando] = useState<number | null>(null);
  const [cargando, setCargando] = useState(true);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState("");
  const [mensaje, setMensaje] = useState("");

  const cargar = async () => {
    setCargando(true);
    setError("");
    try {
      const config = await suiteApi.parameters.get();
      const tiposNovedad = await suiteApi.catalogs.newsTypes.list();
      const niveles = await suiteApi.catalogs.severities.list();
      const cambios = await suiteApi.parameters.history();
      setParametros(config);
      setTipos(tiposNovedad);
      setSeveridades(niveles);
      setHistorial(cambios);
    } catch (e) {
      setError(textoError(e));
    } finally {
      setCargando(false);
    }
  };

  useEffect(() => { void cargar(); }, []);

  const guardarParametros = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!parametros) return;
    setGuardando(true);
    setError("");
    setMensaje("");
    try {
      const guardados = await suiteApi.parameters.update({
        session_inactivity_minutes: parametros.session_inactivity_minutes,
        alert_advance_days: parametros.alert_advance_days,
        max_evidence_size_mb: parametros.max_evidence_size_mb,
        allowed_evidence_formats: parametros.allowed_evidence_formats,
      });
      setParametros(guardados);
      setHistorial(await suiteApi.parameters.history());
      setMensaje("Parámetros actualizados.");
    } catch (e) {
      setError(textoError(e));
    } finally {
      setGuardando(false);
    }
  };

  const guardarTipo = async (event: React.FormEvent) => {
    event.preventDefault();
    setGuardando(true);
    setError("");
    setMensaje("");
    try {
      if (tipoEditando === null) await suiteApi.catalogs.newsTypes.create(tipoDraft);
      else await suiteApi.catalogs.newsTypes.update(tipoEditando, tipoDraft);
      setTipoDraft({ name: "", description: "" });
      setTipoEditando(null);
      setTipos(await suiteApi.catalogs.newsTypes.list());
      setMensaje(tipoEditando === null ? "Tipo de novedad creado." : "Tipo de novedad actualizado.");
    } catch (e) {
      setError(textoError(e));
    } finally {
      setGuardando(false);
    }
  };

  const guardarSeveridad = async (event: React.FormEvent) => {
    event.preventDefault();
    setGuardando(true);
    setError("");
    setMensaje("");
    try {
      if (severidadEditando === null) await suiteApi.catalogs.severities.create(severidadDraft);
      else await suiteApi.catalogs.severities.update(severidadEditando, severidadDraft);
      setSeveridadDraft({ name: "", level: 1, color_hex: "#64748b" });
      setSeveridadEditando(null);
      setSeveridades(await suiteApi.catalogs.severities.list());
      setMensaje(severidadEditando === null ? "Severidad creada." : "Severidad actualizada.");
    } catch (e) {
      setError(textoError(e));
    } finally {
      setGuardando(false);
    }
  };

  const eliminarTipo = async (id: number) => {
    if (!window.confirm("¿Eliminar este tipo de novedad?")) return;
    setError("");
    try {
      await suiteApi.catalogs.newsTypes.delete(id);
      setTipos(await suiteApi.catalogs.newsTypes.list());
      setMensaje("Tipo de novedad eliminado.");
    } catch (e) {
      setError(textoError(e));
    }
  };

  const eliminarSeveridad = async (id: number) => {
    if (!window.confirm("¿Eliminar esta severidad?")) return;
    setError("");
    try {
      await suiteApi.catalogs.severities.delete(id);
      setSeveridades(await suiteApi.catalogs.severities.list());
      setMensaje("Severidad eliminada.");
    } catch (e) {
      setError(textoError(e));
    }
  };

  const cambiarTipoActivo = async (tipo: NewsTypeCatalog, activo: boolean) => {
    setError("");
    try {
      const actualizado = await suiteApi.catalogs.newsTypes.update(tipo.id, { is_active: activo });
      setTipos((actuales) => actuales.map((item) => item.id === tipo.id ? actualizado : item));
    } catch (e) {
      setError(textoError(e));
    }
  };

  const cambiarSeveridadActiva = async (severidad: SeverityCatalog, activa: boolean) => {
    setError("");
    try {
      const actualizada = await suiteApi.catalogs.severities.update(severidad.id, { is_active: activa });
      setSeveridades((actuales) => actuales.map((item) => item.id === severidad.id ? actualizada : item));
    } catch (e) {
      setError(textoError(e));
    }
  };

  if (cargando) return <Cargando />;

  return <section>
    <div className="mb-6">
      <p className="text-xs font-black uppercase tracking-wider text-[#8A6500]">Administración · HU-07</p>
      <h2 className="mt-1 text-2xl font-black">Configuración del sistema</h2>
      <p className="mt-1 text-sm text-slate-500">Gestiona las reglas generales y los catálogos que usan los formularios de reporte.</p>
    </div>
    {error && <p role="alert" className="mb-4 rounded-xl bg-red-50 p-4 text-sm font-bold text-red-700">{error}</p>}
    {mensaje && <p role="status" className="mb-4 rounded-xl bg-emerald-50 p-4 text-sm font-bold text-emerald-800">{mensaje}</p>}
    <div className="mb-5"><Tabs tabs={PESTANAS} value={pestana} onChange={(value) => { setPestana(value); setError(""); setMensaje(""); }} /></div>

    {pestana === "Parámetros" && parametros && <form onSubmit={guardarParametros} className={`${card} max-w-3xl space-y-5 p-5 sm:p-7`}>
      <div className="grid gap-5 sm:grid-cols-2">
        <Field label="Inactividad antes de cerrar sesión (minutos)">
          <input required min={5} max={480} type="number" value={parametros.session_inactivity_minutes} onChange={(e) => setParametros({ ...parametros, session_inactivity_minutes: Number(e.target.value) })} className={`${input} w-full border-slate-200`} />
        </Field>
        <Field label="Anticipación de alertas de vencimiento (días)">
          <input required min={1} max={365} type="number" value={parametros.alert_advance_days} onChange={(e) => setParametros({ ...parametros, alert_advance_days: Number(e.target.value) })} className={`${input} w-full border-slate-200`} />
        </Field>
        <Field label="Tamaño máximo por evidencia (MB)">
          <input required min={1} max={50} type="number" value={parametros.max_evidence_size_mb} onChange={(e) => setParametros({ ...parametros, max_evidence_size_mb: Number(e.target.value) })} className={`${input} w-full border-slate-200`} />
        </Field>
      </div>
      <fieldset>
        <legend className="mb-3 text-sm font-extrabold text-slate-700">Formatos de evidencia permitidos</legend>
        <div className="flex flex-wrap gap-3">{FORMATOS.map((formato) => <label key={formato} className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm font-bold uppercase">
          <input type="checkbox" checked={parametros.allowed_evidence_formats.includes(formato)} onChange={(e) => setParametros({
            ...parametros,
            allowed_evidence_formats: e.target.checked
              ? [...parametros.allowed_evidence_formats, formato]
              : parametros.allowed_evidence_formats.filter((actual) => actual !== formato),
          })} />
          {formato}
        </label>)}</div>
      </fieldset>
      <button disabled={guardando} className={btnPrimary}><Icon name="check" size={18} />{guardando ? "Guardando..." : "Guardar parámetros"}</button>
    </form>}

    {pestana === "Tipos de novedad" && <div className="grid gap-5 xl:grid-cols-[minmax(300px,0.8fr)_minmax(0,1.2fr)]">
      <form onSubmit={guardarTipo} className={`${card} h-fit space-y-4 p-5`}>
        <h3 className="text-lg font-black">{tipoEditando === null ? "Agregar tipo" : "Editar tipo"}</h3>
        <Field label="Nombre"><input required maxLength={100} value={tipoDraft.name} onChange={(e) => setTipoDraft({ ...tipoDraft, name: e.target.value })} className={`${input} w-full border-slate-200`} /></Field>
        <Field label="Descripción"><textarea maxLength={500} value={tipoDraft.description} onChange={(e) => setTipoDraft({ ...tipoDraft, description: e.target.value })} className={`${input} min-h-24 w-full border-slate-200 py-3`} /></Field>
        <div className="flex gap-2"><button disabled={guardando} className={btnPrimary}>{tipoEditando === null ? "Crear tipo" : "Guardar cambios"}</button>{tipoEditando !== null && <button type="button" className={btnGhost} onClick={() => { setTipoEditando(null); setTipoDraft({ name: "", description: "" }); }}>Cancelar</button>}</div>
      </form>
      <div className={`${card} overflow-hidden`}>
        <div className="border-b border-slate-200 p-5"><h3 className="font-black">Tipos configurados</h3></div>
        <ul className="divide-y divide-slate-100">{tipos.map((tipo) => <li key={tipo.id} className="flex flex-wrap items-center gap-3 p-4">
          <div className="min-w-0 flex-1"><p className="font-black">{tipo.name}</p><p className="text-xs text-slate-500">{tipo.code} · {tipo.description || "Sin descripción"}</p></div>
          <label className="flex items-center gap-2 text-xs font-bold text-slate-500"><Switch on={tipo.is_active} onChange={(active) => void cambiarTipoActivo(tipo, active)} />Activo</label>
          <button aria-label={`Editar ${tipo.name}`} className="grid size-9 place-items-center rounded-lg text-slate-500 hover:bg-slate-100" onClick={() => { setTipoEditando(tipo.id); setTipoDraft({ name: tipo.name, description: tipo.description }); }}><Icon name="edit" size={17} /></button>
          <button aria-label={`Eliminar ${tipo.name}`} className="grid size-9 place-items-center rounded-lg text-red-500 hover:bg-red-50" onClick={() => void eliminarTipo(tipo.id)}><Icon name="trash" size={17} /></button>
        </li>)}</ul>
      </div>
    </div>}

    {pestana === "Severidades" && <div className="grid gap-5 xl:grid-cols-[minmax(300px,0.8fr)_minmax(0,1.2fr)]">
      <form onSubmit={guardarSeveridad} className={`${card} h-fit space-y-4 p-5`}>
        <h3 className="text-lg font-black">{severidadEditando === null ? "Agregar severidad" : "Editar severidad"}</h3>
        <Field label="Nombre"><input required maxLength={80} value={severidadDraft.name} onChange={(e) => setSeveridadDraft({ ...severidadDraft, name: e.target.value })} className={`${input} w-full border-slate-200`} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Nivel"><input required min={1} max={100} type="number" value={severidadDraft.level} onChange={(e) => setSeveridadDraft({ ...severidadDraft, level: Number(e.target.value) })} className={`${input} w-full border-slate-200`} /></Field>
          <Field label="Color"><input required type="color" value={severidadDraft.color_hex} onChange={(e) => setSeveridadDraft({ ...severidadDraft, color_hex: e.target.value })} className={`${input} w-full border-slate-200 p-2`} /></Field>
        </div>
        <div className="flex gap-2"><button disabled={guardando} className={btnPrimary}>{severidadEditando === null ? "Crear severidad" : "Guardar cambios"}</button>{severidadEditando !== null && <button type="button" className={btnGhost} onClick={() => { setSeveridadEditando(null); setSeveridadDraft({ name: "", level: 1, color_hex: "#64748b" }); }}>Cancelar</button>}</div>
      </form>
      <div className={`${card} overflow-hidden`}>
        <div className="border-b border-slate-200 p-5"><h3 className="font-black">Severidades configuradas</h3></div>
        <ul className="divide-y divide-slate-100">{severidades.map((severidad) => <li key={severidad.id} className="flex flex-wrap items-center gap-3 p-4">
          <span className="size-4 rounded-full" style={{ backgroundColor: severidad.color_hex }} />
          <div className="min-w-0 flex-1"><p className="font-black">{severidad.name} <span className="font-semibold text-slate-400">· nivel {severidad.level}</span></p><p className="text-xs text-slate-500">{severidad.code}</p></div>
          <label className="flex items-center gap-2 text-xs font-bold text-slate-500"><Switch on={severidad.is_active} onChange={(active) => void cambiarSeveridadActiva(severidad, active)} />Activa</label>
          <button aria-label={`Editar ${severidad.name}`} className="grid size-9 place-items-center rounded-lg text-slate-500 hover:bg-slate-100" onClick={() => { setSeveridadEditando(severidad.id); setSeveridadDraft({ name: severidad.name, level: severidad.level, color_hex: severidad.color_hex }); }}><Icon name="edit" size={17} /></button>
          <button aria-label={`Eliminar ${severidad.name}`} className="grid size-9 place-items-center rounded-lg text-red-500 hover:bg-red-50" onClick={() => void eliminarSeveridad(severidad.id)}><Icon name="trash" size={17} /></button>
        </li>)}</ul>
      </div>
    </div>}

    {pestana === "Historial" && <div className={`${card} overflow-hidden`}>
      <div className="border-b border-slate-200 p-5"><h3 className="font-black">Cambios recientes de parámetros</h3><p className="mt-1 text-sm text-slate-500">Se muestran las últimas 50 modificaciones registradas.</p></div>
      {historial.length === 0 ? <p className="p-6 text-sm text-slate-500">No hay cambios registrados.</p> : <ul className="divide-y divide-slate-100">{historial.map((registro) => <li key={registro.history_id} className="grid gap-2 p-4 sm:grid-cols-[1fr_auto]">
        <div><p className="font-black">{registro.history_user || "Usuario no disponible"}</p><p className="mt-1 text-xs text-slate-500">{new Date(registro.history_date).toLocaleString("es-CO")}</p></div>
        <p className="text-sm text-slate-600">{registro.session_inactivity_minutes} min · alertas {registro.alert_advance_days} días · evidencia {registro.max_evidence_size_mb} MB · {registro.allowed_evidence_formats.join(", ")}</p>
      </li>)}</ul>}
    </div>}
  </section>;
}
