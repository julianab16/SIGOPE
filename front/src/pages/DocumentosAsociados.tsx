import { useEffect, useMemo, useState } from "react";
import { Cargando, Drawer, Field, Icon, btnGhost, btnPrimary, card, input, textoError } from "../components/ui";
import { api } from "../services/api";
import { suiteApi, type AssociatedDocument, type ActiveResponsible } from "../services/suite";
import type { Equipo } from "../types";

const CATEGORIAS = [
  ["soat", "SOAT"],
  ["tecnomecanica", "Revisión Técnico-Mecánica"],
  ["poliza", "Póliza / Seguro"],
  ["certificado_operacion", "Certificado de Operación / Altura"],
  ["licencia", "Licencia de Conducción"],
  ["manual", "Manual / Ficha Técnica"],
  ["otro", "Otro Documento"],
];
const FORMATOS_ARCHIVO = ".pdf,.jpg,.jpeg,.png,.webp";

type DocumentoDraft = {
  title: string;
  category: string;
  targetType: "equipment" | "operator";
  equipment: string;
  operator: string;
  issue_date: string;
  expiration_date: string;
  file: File | null;
};
type ReemplazoDraft = { id: number; issue_date: string; expiration_date: string; file: File | null };
const draftVacio = (): DocumentoDraft => ({
  title: "",
  category: "otro",
  targetType: "equipment",
  equipment: "",
  operator: "",
  issue_date: "",
  expiration_date: "",
  file: null,
});

export default function DocumentosAsociados() {
  const [documentos, setDocumentos] = useState<AssociatedDocument[]>([]);
  const [equipos, setEquipos] = useState<Equipo[]>([]);
  const [operarios, setOperarios] = useState<ActiveResponsible[]>([]);
  const [busqueda, setBusqueda] = useState("");
  const [categoria, setCategoria] = useState("");
  const [vigencia, setVigencia] = useState<"todos" | "por_vencer">("todos");
  const [draft, setDraft] = useState<DocumentoDraft>(draftVacio);
  const [reemplazo, setReemplazo] = useState<ReemplazoDraft | null>(null);
  const [detalle, setDetalle] = useState<AssociatedDocument | null>(null);
  const [cargandoDetalle, setCargandoDetalle] = useState(false);
  const [modalNuevo, setModalNuevo] = useState(false);
  const [cargando, setCargando] = useState(true);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState("");
  const [mensaje, setMensaje] = useState("");

  const cargar = async () => {
    setError("");
    try {
      const filtros = { category: categoria || undefined, search: busqueda.trim() || undefined };
      const rows = vigencia === "por_vencer" ? await suiteApi.documents.expiring(filtros) : await suiteApi.documents.list(filtros);
      const listaEquipos = await api.equipos.listar();
      const listaOperarios = await suiteApi.sst.responsibles();
      setDocumentos(rows);
      setEquipos(listaEquipos);
      setOperarios(listaOperarios);
    } catch (e) {
      setError(textoError(e));
    } finally {
      setCargando(false);
    }
  };

  useEffect(() => { void cargar(); }, [categoria, vigencia]);

  const buscar = async (event: React.FormEvent) => {
    event.preventDefault();
    setCargando(true);
    await cargar();
  };

  const documentosVisibles = useMemo(() => {
    const termino = busqueda.trim().toLocaleLowerCase();
    if (!termino) return documentos;
    return documentos.filter((doc) =>
      [doc.title, doc.equipment_code, doc.operator_name, doc.category_display]
        .some((value) => value?.toLocaleLowerCase().includes(termino)),
    );
  }, [busqueda, documentos]);

  const crearDocumento = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!draft.file) {
      setError("Selecciona el archivo del documento.");
      return;
    }
    setGuardando(true);
    setError("");
    try {
      await suiteApi.documents.create({
        title: draft.title.trim(),
        category: draft.category,
        equipment: draft.targetType === "equipment" ? draft.equipment : undefined,
        operator: draft.targetType === "operator" ? Number(draft.operator) : undefined,
        issue_date: draft.issue_date,
        expiration_date: draft.expiration_date || undefined,
        file: draft.file,
      });
      setDraft(draftVacio());
      setModalNuevo(false);
      setMensaje("Documento cargado correctamente.");
      await cargar();
    } catch (e) {
      setError(textoError(e));
    } finally {
      setGuardando(false);
    }
  };

  const reemplazarDocumento = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!reemplazo?.file) {
      setError("Selecciona el nuevo archivo.");
      return;
    }
    setGuardando(true);
    setError("");
    try {
      await suiteApi.documents.replace(reemplazo.id, {
        issue_date: reemplazo.issue_date,
        expiration_date: reemplazo.expiration_date || undefined,
        file: reemplazo.file,
      });
      setReemplazo(null);
      setMensaje("Nueva versión del documento guardada.");
      await cargar();
    } catch (e) {
      setError(textoError(e));
    } finally {
      setGuardando(false);
    }
  };

  const abrirHistorial = async (documento: AssociatedDocument) => {
    setCargandoDetalle(true);
    setError("");
    try {
      setDetalle(await suiteApi.documents.get(documento.id));
    } catch (e) {
      setError(textoError(e));
    } finally {
      setCargandoDetalle(false);
    }
  };

  if (cargando && documentos.length === 0 && !error) return <Cargando />;

  return <section>
    <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div><p className="text-xs font-black uppercase tracking-wider text-[#8A6500]">HU-29</p><h2 className="mt-1 text-2xl font-black">Documentos asociados</h2><p className="mt-1 text-sm text-slate-500">Consulta los documentos de equipos y operarios, sus vencimientos y versiones.</p></div>
      <button className={btnPrimary} onClick={() => { setError(""); setDraft(draftVacio()); setModalNuevo(true); }}><Icon name="plus" size={18} />Cargar documento</button>
    </div>
    {error && <p role="alert" className="mb-4 rounded-xl bg-red-50 p-4 text-sm font-bold text-red-700">{error}</p>}
    {mensaje && <p role="status" className="mb-4 rounded-xl bg-emerald-50 p-4 text-sm font-bold text-emerald-800">{mensaje}</p>}

    <div className={`${card} mb-5 p-4`}>
      <form onSubmit={buscar} className="grid gap-3 md:grid-cols-[minmax(220px,1fr)_220px_200px_auto]">
        <Field label="Buscar"><input value={busqueda} onChange={(e) => setBusqueda(e.target.value)} placeholder="Título, equipo u operario" className={`${input} w-full border-slate-200`} /></Field>
        <Field label="Categoría"><select value={categoria} onChange={(e) => setCategoria(e.target.value)} className={`${input} w-full border-slate-200`}><option value="">Todas</option>{CATEGORIAS.map(([value, name]) => <option key={value} value={value}>{name}</option>)}</select></Field>
        <Field label="Vencimiento"><select value={vigencia} onChange={(e) => setVigencia(e.target.value as typeof vigencia)} className={`${input} w-full border-slate-200`}><option value="todos">Todos los documentos</option><option value="por_vencer">Por vencer</option></select></Field>
        <button className={`${btnGhost} self-end`}><Icon name="search" size={18} />Buscar</button>
      </form>
    </div>

    {cargando ? <Cargando /> : documentosVisibles.length === 0
      ? <div className={`${card} p-8 text-center text-sm font-semibold text-slate-500`}>No hay documentos para estos filtros.</div>
      : <div className={`${card} overflow-hidden`}>
        <div className="overflow-x-auto"><table className="w-full min-w-[880px]">
          <thead className="border-b border-slate-200 bg-slate-50"><tr>{["Documento", "Asociado a", "Vencimiento", "Versión", "Acciones"].map((item) => <th key={item} className="px-4 py-3 text-left text-xs font-black uppercase tracking-wider text-slate-400">{item}</th>)}</tr></thead>
          <tbody className="divide-y divide-slate-100">{documentosVisibles.map((doc) => {
            const ultimo = doc.versions[0];
            return <tr key={doc.id} className="align-top">
              <td className="px-4 py-4"><p className="font-black">{doc.title}</p><p className="mt-1 text-xs text-slate-500">{doc.category_display} · Emisión {doc.issue_date}</p></td>
              <td className="px-4 py-4 text-sm">{doc.equipment_code ? `Equipo ${doc.equipment_code}` : doc.operator_name || "Operario"}</td>
              <td className="px-4 py-4"><p className={`text-sm font-bold ${doc.is_expired ? "text-red-700" : doc.expires_within_alert_window ? "text-orange-700" : "text-slate-600"}`}>{doc.expiration_date || "Sin vencimiento"}</p>{doc.is_expired && <span className="text-xs font-bold text-red-600">Vencido</span>}{!doc.is_expired && doc.expires_within_alert_window && <span className="text-xs font-bold text-orange-600">Por vencer</span>}</td>
              <td className="px-4 py-4"><p className="text-sm font-black">v{doc.current_version}</p>{ultimo && <a className="mt-1 block max-w-48 truncate text-xs font-bold text-[#8A6500] underline" href={ultimo.file_url} target="_blank" rel="noreferrer">{ultimo.original_filename}</a>}</td>
              <td className="px-4 py-4"><div className="flex gap-2"><button className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-black text-slate-600 hover:bg-slate-50" onClick={() => void abrirHistorial(doc)}>Historial</button><button className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-black text-slate-600 hover:bg-slate-50" onClick={() => { setError(""); setReemplazo({ id: doc.id, issue_date: doc.issue_date, expiration_date: doc.expiration_date || "", file: null }); }}>Reemplazar</button></div></td>
            </tr>;
          })}</tbody>
        </table></div>
      </div>}

    {modalNuevo && <Drawer title="Cargar documento" subtitle="El documento debe estar asociado a un equipo o a un operario." onClose={() => setModalNuevo(false)} footer={<><button type="button" className={`${btnGhost} flex-1`} onClick={() => setModalNuevo(false)}>Cancelar</button><button form="nuevo-documento" disabled={guardando} className={`${btnPrimary} flex-1`}>{guardando ? "Cargando..." : "Guardar documento"}</button></>}>
      <form id="nuevo-documento" onSubmit={crearDocumento} className="space-y-4">
        <Field label="Título"><input required maxLength={150} value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} className={`${input} w-full border-slate-200`} /></Field>
        <Field label="Categoría"><select value={draft.category} onChange={(e) => setDraft({ ...draft, category: e.target.value })} className={`${input} w-full border-slate-200`}>{CATEGORIAS.map(([value, name]) => <option key={value} value={value}>{name}</option>)}</select></Field>
        <Field label="Asociar a"><select value={draft.targetType} onChange={(e) => setDraft({ ...draft, targetType: e.target.value as DocumentoDraft["targetType"], equipment: "", operator: "" })} className={`${input} w-full border-slate-200`}><option value="equipment">Equipo</option><option value="operator">Operario</option></select></Field>
        {draft.targetType === "equipment"
          ? <Field label="Equipo"><select required value={draft.equipment} onChange={(e) => setDraft({ ...draft, equipment: e.target.value })} className={`${input} w-full border-slate-200`}><option value="">Selecciona un equipo</option>{equipos.map((item) => <option key={item.codigo} value={item.codigo}>{item.codigo} · {item.tipo}</option>)}</select></Field>
          : <Field label="Operario"><select required value={draft.operator} onChange={(e) => setDraft({ ...draft, operator: e.target.value })} className={`${input} w-full border-slate-200`}><option value="">Selecciona un operario</option>{operarios.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.role}</option>)}</select></Field>}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Fecha de emisión"><input required type="date" value={draft.issue_date} onChange={(e) => setDraft({ ...draft, issue_date: e.target.value })} className={`${input} w-full border-slate-200 px-2`} /></Field>
          <Field label="Fecha de vencimiento"><input type="date" value={draft.expiration_date} onChange={(e) => setDraft({ ...draft, expiration_date: e.target.value })} className={`${input} w-full border-slate-200 px-2`} /></Field>
        </div>
        <Field label="Archivo"><input required type="file" accept={FORMATOS_ARCHIVO} onChange={(e) => setDraft({ ...draft, file: e.target.files?.[0] ?? null })} className="w-full text-sm" /></Field>
      </form>
      {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm font-bold text-red-700">{error}</p>}
    </Drawer>}

    {reemplazo && <Drawer title="Reemplazar archivo" subtitle="Se creará una nueva versión; las versiones anteriores seguirán disponibles." onClose={() => setReemplazo(null)} footer={<><button type="button" className={`${btnGhost} flex-1`} onClick={() => setReemplazo(null)}>Cancelar</button><button form="reemplazar-documento" disabled={guardando} className={`${btnPrimary} flex-1`}>{guardando ? "Guardando..." : "Guardar versión"}</button></>}>
      <form id="reemplazar-documento" onSubmit={reemplazarDocumento} className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Fecha de emisión"><input required type="date" value={reemplazo.issue_date} onChange={(e) => setReemplazo({ ...reemplazo, issue_date: e.target.value })} className={`${input} w-full border-slate-200 px-2`} /></Field>
          <Field label="Fecha de vencimiento"><input type="date" value={reemplazo.expiration_date} onChange={(e) => setReemplazo({ ...reemplazo, expiration_date: e.target.value })} className={`${input} w-full border-slate-200 px-2`} /></Field>
        </div>
        <Field label="Nuevo archivo"><input required type="file" accept={FORMATOS_ARCHIVO} onChange={(e) => setReemplazo({ ...reemplazo, file: e.target.files?.[0] ?? null })} className="w-full text-sm" /></Field>
      </form>
      {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm font-bold text-red-700">{error}</p>}
    </Drawer>}
    {detalle && <Drawer title={detalle.title} subtitle={`${detalle.category_display} · versión actual ${detalle.current_version}`} onClose={() => setDetalle(null)} footer={<button className={`${btnGhost} w-full`} onClick={() => setDetalle(null)}>Cerrar</button>}>
      {cargandoDetalle ? <Cargando /> : <ul className="space-y-3">{detalle.versions.map((version) => <li key={version.id} className="rounded-xl border border-slate-200 p-4">
        <div className="flex items-center justify-between gap-3"><p className="font-black">Versión {version.version}</p><span className="text-xs text-slate-500">{new Date(version.uploaded_at).toLocaleString("es-CO")}</span></div>
        <a href={version.file_url} target="_blank" rel="noreferrer" className="mt-2 block truncate text-sm font-bold text-[#8A6500] underline">{version.original_filename}</a>
        <p className="mt-2 text-xs text-slate-500">{Math.ceil(version.file_size / 1024)} KB · Cargado por {version.uploaded_by_name} · Emisión {version.issue_date} · Vence {version.expiration_date || "sin fecha"}</p>
      </li>)}</ul>}
      {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm font-bold text-red-700">{error}</p>}
    </Drawer>}
  </section>;
}
