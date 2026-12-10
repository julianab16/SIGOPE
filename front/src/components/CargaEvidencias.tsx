import { useEffect, useRef, useState } from "react";
import { api, usaDatosDePrueba } from "../services/api";
import { suiteApi } from "../services/suite";
import type { EvidenciaAdjunta, TipoRegistroOperativo } from "../types";
import { btnPrimary, Icon, textoError } from "./ui";

const DEFAULT_MAX_MB = 5;
const DEFAULT_FORMATS = ["jpg", "jpeg", "png", "pdf"];
const MAX_ARCHIVOS = 5;

function extension(nombre: string) {
  return nombre.toLowerCase().split(".").pop() ?? "";
}

function esImagen(archivo: File) {
  return archivo.type.startsWith("image/") || ["jpg", "jpeg", "png", "webp"].includes(extension(archivo.name));
}

function formatoPermitido(archivo: File, formatos: string[]) {
  return formatos.includes(extension(archivo.name));
}

async function comprimirImagen(archivo: File, maxBytes: number, formatos: string[]) {
  if (archivo.size <= maxBytes) return archivo;
  if (!esImagen(archivo)) throw new Error(`Los archivos PDF no pueden superar ${Math.floor(maxBytes / (1024 * 1024))} MB.`);
  const [mime, extensionSalida] = formatos.includes("jpg") || formatos.includes("jpeg")
    ? ["image/jpeg", formatos.includes("jpg") ? "jpg" : "jpeg"]
    : formatos.includes("webp")
      ? ["image/webp", "webp"]
      : formatos.includes("png")
        ? ["image/png", "png"]
        : ["", ""];
  if (!mime) throw new Error("No se puede comprimir la imagen con los formatos permitidos. Reduce el tamaño del archivo.");

  let imagen: ImageBitmap;
  try {
    imagen = await createImageBitmap(archivo);
  } catch {
    throw new Error(`No se pudo comprimir ${archivo.name}.`);
  }
  try {
    let escala = Math.min(1, 2000 / Math.max(imagen.width, imagen.height));
    for (let intento = 0; intento < 6; intento++, escala *= 0.75) {
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(imagen.width * escala));
      canvas.height = Math.max(1, Math.round(imagen.height * escala));
      const contexto = canvas.getContext("2d");
      if (!contexto) throw new Error(`No se pudo comprimir ${archivo.name}.`);
      contexto.fillStyle = "#fff";
      contexto.fillRect(0, 0, canvas.width, canvas.height);
      contexto.drawImage(imagen, 0, 0, canvas.width, canvas.height);
      for (let calidad = 0.88; calidad >= 0.4; calidad -= 0.12) {
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, mime, calidad));
        if (blob && blob.size <= maxBytes) {
          const nombre = archivo.name.replace(/\.[^.]+$/, "") || "evidencia";
          return new File([blob], `${nombre}.${extensionSalida}`, { type: mime, lastModified: archivo.lastModified });
        }
      }
    }
    throw new Error(`${archivo.name} sigue superando ${Math.floor(maxBytes / (1024 * 1024))} MB después de comprimirlo.`);
  } finally {
    imagen.close();
  }
}

export default function CargaEvidencias({
  tipo,
  idRegistro,
  automatico = false,
  existentes = 0,
  subirArchivo,
  onSubida,
  ocultarSubidos = false,
}: {
  tipo: TipoRegistroOperativo;
  idRegistro?: number;
  automatico?: boolean;
  /** Archivos que el registro ya tiene: cuentan para el máximo de 5. */
  existentes?: number;
  /** Sube un archivo por otra vía (por ejemplo, el servicio del taller). Por defecto usa api.operacion. */
  subirArchivo?: (archivo: File) => Promise<{ id: number; url: string; nombre: string }>;
  /** Avisa cada archivo subido para que la vista lo agregue a su lista. */
  onSubida?: (evidencia: { id: number; url: string; nombre: string }) => void;
  /** No lista los archivos subidos (la vista ya los muestra). */
  ocultarSubidos?: boolean;
}) {
  const [archivos, setArchivos] = useState<File[]>([]);
  const [subidos, setSubidos] = useState<Pick<EvidenciaAdjunta, "id" | "url" | "nombre">[]>([]);
  const [subiendo, setSubiendo] = useState(false);
  const [error, setError] = useState("");
  const [maxBytes, setMaxBytes] = useState(DEFAULT_MAX_MB * 1024 * 1024);
  const [formatos, setFormatos] = useState(DEFAULT_FORMATS);
  const [configCargada, setConfigCargada] = useState(usaDatosDePrueba);
  const [camaraAbierta, setCamaraAbierta] = useState(false);
  const [capturando, setCapturando] = useState(false);
  const cargaAutomatica = useRef<number | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  useEffect(() => {
    if (usaDatosDePrueba) return;
    suiteApi.parameters.get().then((settings) => {
      setMaxBytes(settings.max_evidence_size_mb * 1024 * 1024);
      setFormatos(settings.allowed_evidence_formats);
      setConfigCargada(true);
    }).catch((e) => setError(`No se pudo cargar la configuración de evidencias: ${textoError(e)}`));
  }, []);

  useEffect(() => {
    if (camaraAbierta && videoRef.current && streamRef.current) {
      videoRef.current.srcObject = streamRef.current;
    }
  }, [camaraAbierta]);

  useEffect(() => () => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
  }, []);

  const agregarArchivos = async (nuevos: File[]) => {
    if (!nuevos.length) return false;
    setError("");
    if (existentes + archivos.length + subidos.length + nuevos.length > MAX_ARCHIVOS) {
      setError("Puedes adjuntar hasta 5 archivos por registro.");
      return false;
    }
    try {
      const procesados: File[] = [];
      for (const archivo of nuevos) {
        if (!formatoPermitido(archivo, formatos)) throw new Error(`Solo se permiten archivos ${formatos.map((formato) => formato.toUpperCase()).join(", ")}.`);
        procesados.push(await comprimirImagen(archivo, maxBytes, formatos));
      }
      setArchivos((actuales) => [...actuales, ...procesados]);
      return true;
    } catch (e) {
      setError(textoError(e));
      return false;
    }
  };

  const seleccionar = async (seleccionados: FileList | null) => {
    if (!seleccionados?.length) return;
    await agregarArchivos(Array.from(seleccionados));
  };

  const abrirCamara = async () => {
    setError("");
    if (!formatos.some((formato) => ["jpg", "jpeg", "png", "webp"].includes(formato))) {
      setError("La configuración actual no permite formatos de imagen.");
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setError("La cámara requiere un navegador compatible y una conexión segura (HTTPS o localhost).");
      return;
    }
    try {
      streamRef.current = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: "environment" } },
      });
      setCamaraAbierta(true);
    } catch (e) {
      const nombre = e instanceof DOMException ? e.name : "";
      if (nombre === "NotAllowedError" || nombre === "SecurityError") {
        setError("No se pudo acceder a la cámara. Revisa los permisos del navegador y vuelve a intentarlo.");
      } else if (nombre === "NotFoundError" || nombre === "OverconstrainedError") {
        setError("No se encontró una cámara disponible en este dispositivo.");
      } else if (nombre === "NotReadableError") {
        setError("La cámara está siendo usada por otra aplicación.");
      } else {
        setError(`No se pudo abrir la cámara: ${textoError(e)}`);
      }
    }
  };

  const cerrarCamara = () => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    setCamaraAbierta(false);
  };

  const tomarFoto = async () => {
    const video = videoRef.current;
    if (!video?.videoWidth || !video.videoHeight) {
      setError("La cámara todavía no está lista. Inténtalo de nuevo en un momento.");
      return;
    }
    setCapturando(true);
    setError("");
    try {
      const canvas = document.createElement("canvas");
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const contexto = canvas.getContext("2d");
      if (!contexto) throw new Error("No se pudo procesar la foto.");
      contexto.drawImage(video, 0, 0);

      const tipo = formatos.includes("jpg") || formatos.includes("jpeg")
        ? "image/jpeg"
        : formatos.includes("png")
          ? "image/png"
          : "image/webp";
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, tipo, 0.9));
      if (!blob) throw new Error("No se pudo generar la foto.");
      const extensionFoto = blob.type === "image/png" ? "png" : blob.type === "image/webp" ? "webp" : "jpg";
      const foto = new File([blob], `evidencia-${Date.now()}.${extensionFoto}`, { type: blob.type });
      if (await agregarArchivos([foto])) cerrarCamara();
    } catch (e) {
      setError(textoError(e));
    } finally {
      setCapturando(false);
    }
  };

  const subir = async () => {
    if (idRegistro === undefined) return;
    setSubiendo(true);
    setError("");
    try {
      for (const archivo of archivos) {
        const evidencia = subirArchivo ? await subirArchivo(archivo) : await api.operacion.subirEvidencia(tipo, idRegistro, archivo);
        setSubidos((actuales) => [...actuales, evidencia]);
        onSubida?.(evidencia);
        setArchivos((actuales) => actuales.filter((x) => x !== archivo));
      }
    } catch (e) {
      setError(textoError(e));
    } finally {
      setSubiendo(false);
    }
  };

  useEffect(() => {
    if (!automatico || idRegistro === undefined || !archivos.length || cargaAutomatica.current === idRegistro) return;
    cargaAutomatica.current = idRegistro;
    void subir();
  }, [automatico, idRegistro]);

  return <section className="mt-5 rounded-2xl border border-slate-200 bg-slate-50 p-4 sm:p-5">
    <h3 className="font-black">Evidencias (opcional)</h3>
    <p className="mt-1 text-sm text-slate-500">Hasta 5 archivos {formatos.map((formato) => formato.toUpperCase()).join(", ")}, máximo {Math.floor(maxBytes / (1024 * 1024))} MB cada uno.</p>
    {idRegistro === undefined && <p className="mt-1 text-xs font-semibold text-slate-500">Se adjuntarán al guardar el reporte. Puedes continuar sin archivos.</p>}
    <div className="mt-4 grid gap-2 sm:grid-cols-2">
      <button type="button" disabled={subiendo || !configCargada} onClick={() => void abrirCamara()} className="flex min-h-12 items-center justify-center rounded-xl bg-slate-900 px-4 text-sm font-bold text-white disabled:opacity-50">Tomar foto con la cámara</button>
      <label className="flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-xl border-2 border-dashed border-slate-300 bg-white px-4 text-sm font-bold text-slate-600 hover:border-[#F5B800]">
        <Icon name="plus" size={18} />{configCargada ? "Seleccionar archivos" : "Cargando reglas de evidencia..."}
        <input className="sr-only" type="file" disabled={subiendo || !configCargada} accept={formatos.map((formato) => `.${formato}`).join(",")} multiple onChange={(e) => { void seleccionar(e.target.files); e.currentTarget.value = ""; }} />
      </label>
    </div>
    {camaraAbierta && <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/90 p-4">
      <div role="dialog" aria-modal="true" aria-label="Tomar foto de evidencia" className="w-full max-w-xl rounded-2xl bg-white p-4 shadow-2xl">
        <h4 className="mb-3 text-lg font-black">Tomar foto</h4>
        <video ref={videoRef} autoPlay playsInline muted className="max-h-[65vh] w-full rounded-xl bg-black object-contain" />
        <div className="mt-4 flex gap-3">
          <button type="button" disabled={capturando} onClick={cerrarCamara} className="min-h-12 flex-1 rounded-xl border-2 border-slate-200 px-4 text-sm font-bold text-slate-700 disabled:opacity-50">Cancelar</button>
          <button type="button" disabled={capturando} onClick={() => void tomarFoto()} className={`${btnPrimary} min-h-12 flex-1 justify-center disabled:opacity-50`}>{capturando ? "Procesando..." : "Usar esta foto"}</button>
        </div>
      </div>
    </div>}
    {archivos.length > 0 && <ul className="mt-3 space-y-2">{archivos.map((f) => <li key={`${f.name}-${f.lastModified}`} className="flex items-center justify-between gap-3 rounded-lg bg-white px-3 py-2 text-sm"><span className="min-w-0 truncate font-semibold">{f.name}</span><button type="button" disabled={subiendo} aria-label={`Quitar ${f.name}`} onClick={() => setArchivos(archivos.filter((x) => x !== f))} className="text-slate-400 hover:text-red-600 disabled:opacity-50"><Icon name="x" size={17} /></button></li>)}</ul>}
    {archivos.length > 0 && idRegistro !== undefined && <button type="button" disabled={subiendo} onClick={() => void subir()} className={`${btnPrimary} mt-3 w-full`}>{subiendo ? "Subiendo..." : "Subir evidencias"}</button>}
    {!ocultarSubidos && subidos.length > 0 && <ul className="mt-3 space-y-2">{subidos.map((e) => <li key={e.id} className="flex items-center gap-2 rounded-lg bg-emerald-50 px-3 py-2 text-sm font-bold text-emerald-800"><Icon name="check" size={17} /><a href={e.url} target="_blank" rel="noreferrer" className="truncate underline">{e.nombre}</a></li>)}</ul>}
    {error && <p role="alert" className="mt-3 text-sm font-bold text-red-700">{error}</p>}
  </section>;
}
