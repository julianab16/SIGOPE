// Datos locales de las consultas, estadísticas y reportes SST (HU-25, 26, 35, 37).
// Usan los mismos equipos de mockData.ts. Los estados y resultados siguen los del
// backend: inspecciones "En progreso"/"Completada" y "Con falla crítica"/"Sin falla
// crítica"; novedades e incidentes con sus estados de operational_reports.
import type { EvidenciaSST, IncidenteSST, InspeccionSST, NovedadSST, RespuestaInspeccionSST } from "../types";
import { equipos, listas } from "./mockData";

const tipoDe = (codigo: string) => equipos.find((e) => e.codigo === codigo)?.tipo ?? "";

/** Imagen SVG que ocupa el lugar de las fotos adjuntas. */
function foto(texto: string, color = "#2B2B2B") {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800"><rect width="100%" height="100%" fill="${color}"/><rect x="40" y="40" width="1120" height="720" rx="28" fill="none" stroke="#F5B800" stroke-width="6" stroke-dasharray="22 16"/><text x="50%" y="47%" fill="#F5B800" font-family="sans-serif" font-size="54" font-weight="700" text-anchor="middle">${texto}</text><text x="50%" y="57%" fill="#ffffffaa" font-family="sans-serif" font-size="30" text-anchor="middle">Registro fotográfico</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/** PDF mínimo de una página (acta o certificado adjunto). */
function pdf(titulo: string) {
  const texto = titulo.replace(/[()\\]/g, "");
  const contenido = `BT /F1 20 Tf 72 720 Td (${texto}) Tj ET`;
  const objetos = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
    `<< /Length ${contenido.length} >>\nstream\n${contenido}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let salida = "%PDF-1.4\n";
  const posiciones: number[] = [];
  objetos.forEach((o, i) => { posiciones.push(salida.length); salida += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = salida.length;
  salida += `xref\n0 ${objetos.length + 1}\n0000000000 65535 f \n${posiciones.map((p) => `${String(p).padStart(10, "0")} 00000 n \n`).join("")}`;
  salida += `trailer\n<< /Size ${objetos.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return `data:application/pdf;base64,${btoa(salida)}`;
}

let siguienteEvidencia = 1;
const imagen = (nombre: string, subidoPor: string, subidoEn: string, color?: string): EvidenciaSST =>
  ({ id: siguienteEvidencia++, nombre, url: foto(nombre.replace(/\.[^.]+$/, ""), color), tipo: "imagen", subidoPor, subidoEn });
const documento = (nombre: string, subidoPor: string, subidoEn: string): EvidenciaSST =>
  ({ id: siguienteEvidencia++, nombre, url: pdf(nombre.replace(/\.[^.]+$/, "")), tipo: "pdf", subidoPor, subidoEn });

// Ítems que detienen el equipo si no cumplen. Las listas locales (mockData.ts) no
// traen esta marca, así que se definen aquí por sección e ítem.
const CRITICOS = new Set([
  "Frenos · Nivel de líquido", "Frenos · Freno de parqueo", "Frenos · Pastillas", "Frenos · Campana", "Frenos · Bandas", "Frenos · Freno de emergencia",
  "Aire · Frenos", "Cabina · Volante / dirección", "Cabina · Cinturones de seguridad",
  "Balde · Cilindros hidráulicos de levante", "Volco · Cilindro hidráulico de levante", "Sistema hidráulico · Cilindros",
  "Luces · Stop", "Equipo de emergencia · Extintor vigente",
]);

type Falla = { seccion: string; item: string; observacion: string };

/** Arma una inspección con la lista completa del tipo de equipo: lo que no está en `fallas` cumple. */
function inspeccion(
  id: number, fecha: string, equipo: string, operario: string,
  fallas: Falla[] = [],
  extra: { noAplica?: { seccion: string; item: string }[]; estado?: InspeccionSST["estado"]; observacionGeneral?: string; evidencias?: EvidenciaSST[] } = {},
): InspeccionSST {
  const lista = listas.find((l) => l.tipo === tipoDe(equipo));
  const respuestas: RespuestaInspeccionSST[] = (lista?.secciones ?? []).flatMap((s) => s.items.map((i) => {
    const falla = fallas.find((f) => f.seccion === s.titulo && f.item === i.texto);
    const noAplica = extra.noAplica?.some((n) => n.seccion === s.titulo && n.item === i.texto);
    return {
      seccion: s.titulo, item: i.texto, critico: CRITICOS.has(`${s.titulo} · ${i.texto}`),
      resultado: falla ? "No cumple" : noAplica ? "No aplica" : "Cumple",
      observacion: falla?.observacion ?? "",
    } as RespuestaInspeccionSST;
  }));
  const critica = respuestas.some((r) => r.critico && r.resultado === "No cumple");
  return {
    id, fecha, equipo, tipoEquipo: tipoDe(equipo), operario,
    lista: `Lista de ${tipoDe(equipo).toLowerCase()} · versión ${lista?.version ?? 1}`,
    estado: extra.estado ?? "Completada",
    resultado: critica ? "Con falla crítica" : "Sin falla crítica",
    respuestas, observacionGeneral: extra.observacionGeneral ?? "", evidencias: extra.evidencias ?? [],
  };
}

export const inspecciones: InspeccionSST[] = [
  inspeccion(101, "2026-10-06T06:40:00", "CAR-3", "Carlos Rodríguez", [], { observacionGeneral: "Equipo en buen estado." }),
  inspeccion(102, "2026-10-14T06:35:00", "VOL-41", "Jhon Valencia", [{ seccion: "Llantas", item: "Presión", observacion: "Llanta trasera derecha baja." }]),
  inspeccion(103, "2026-10-22T06:50:00", "CAR-5", "Jhon Valencia", [{ seccion: "Frenos", item: "Nivel de líquido", observacion: "Pérdida de líquido de frenos; el pedal se va al fondo." }], {
    observacionGeneral: "No se operó el equipo.",
    evidencias: [imagen("pedal-freno.jpg", "Jhon Valencia", "2026-10-22T06:58:00"), imagen("manometro-frenos.jpg", "Jhon Valencia", "2026-10-22T07:01:00", "#3A3A3A")],
  }),
  inspeccion(104, "2026-11-03T06:30:00", "KAISHAN", "Óscar Mina", [], { noAplica: [{ seccion: "Aire", item: "Filtro aire unidad" }], observacionGeneral: "Filtro de la unidad en cambio programado." }),
  inspeccion(105, "2026-11-12T06:45:00", "VOL-35", "Carlos Rodríguez", [{ seccion: "Carrocería", item: "Limpieza", observacion: "Carrocería con barro." }, { seccion: "Luces", item: "Direccionales", observacion: "Direccional izquierda intermitente." }]),
  inspeccion(106, "2026-11-20T06:20:00", "CAR-5", "Jhon Valencia", [{ seccion: "Frenos", item: "Freno de parqueo", observacion: "No sostiene en pendiente." }], {
    evidencias: [imagen("freno-parqueo.jpg", "Jhon Valencia", "2026-11-20T06:31:00")],
  }),
  inspeccion(107, "2026-11-28T06:40:00", "CAR-7", "Carlos Rodríguez"),
  inspeccion(108, "2026-12-01T07:42:00", "CAR-3", "Carlos Rodríguez", [{ seccion: "Balde", item: "Cilindros hidráulicos de levante", observacion: "Fuga de aceite en el cilindro de levante." }], {
    observacionGeneral: "Se reportó la novedad al jefe de taller.",
    evidencias: [imagen("fuga-cilindro.jpg", "Carlos Rodríguez", "2026-12-01T07:45:00")],
  }),
  inspeccion(109, "2026-12-01T06:15:00", "VOL-41", "Jhon Valencia", [{ seccion: "Luces", item: "Stop", observacion: "Las luces de freno no encienden." }]),
  inspeccion(110, "2026-12-08T06:30:00", "VOL-50", "Jhon Valencia", [], { estado: "En progreso" }),
];

export const novedades: NovedadSST[] = [
  {
    id: 201, fecha: "2026-10-22T07:05:00", equipo: "CAR-5", tipoEquipo: tipoDe("CAR-5"), operario: "Jhon Valencia", tipo: "Falla mecánica",
    descripcion: "Pérdida de presión en el sistema de frenos.", observacion: "Detectado en la inspección.", estado: "Cerrada",
    evidencias: [imagen("linea-freno.jpg", "Jhon Valencia", "2026-10-22T07:08:00")],
  },
  {
    id: 202, fecha: "2026-10-30T15:10:00", equipo: "CAR-7", tipoEquipo: tipoDe("CAR-7"), operario: "Carlos Rodríguez", tipo: "Daño",
    descripcion: "Espejo retrovisor izquierdo roto.", observacion: "Golpe contra la tolva.", estado: "Atendida",
    evidencias: [imagen("espejo-roto.jpg", "Carlos Rodríguez", "2026-10-30T15:12:00"), imagen("vista-lateral.jpg", "Carlos Rodríguez", "2026-10-30T15:13:00", "#3A3A3A")],
  },
  {
    id: 203, fecha: "2026-11-12T07:00:00", equipo: "VOL-35", tipoEquipo: tipoDe("VOL-35"), operario: "Carlos Rodríguez", tipo: "Condición insegura",
    descripcion: "Direccional izquierda intermitente.", observacion: "", estado: "Atendida", evidencias: [],
  },
  {
    id: 204, fecha: "2026-11-18T10:05:00", equipo: "KAISHAN", tipoEquipo: tipoDe("KAISHAN"), operario: "Óscar Mina", tipo: "Observación ambiental",
    descripcion: "Mancha de combustible en el suelo cerca del compresor.", observacion: "", estado: "Cerrada",
    evidencias: [documento("acta-limpieza.pdf", "Laura Martínez", "2026-11-19T09:00:00")],
  },
  {
    id: 205, fecha: "2026-11-29T13:40:00", equipo: "VOL-35", tipoEquipo: tipoDe("VOL-35"), operario: "Carlos Rodríguez", tipo: "Falla mecánica",
    descripcion: "El motor se recalienta después de dos horas de trabajo.", observacion: "Revisar nivel de refrigerante.", estado: "En revisión", evidencias: [],
  },
  {
    id: 206, fecha: "2026-12-01T07:42:00", equipo: "CAR-3", tipoEquipo: tipoDe("CAR-3"), operario: "Carlos Rodríguez", tipo: "Falla mecánica",
    descripcion: "Fuga de aceite hidráulico en el cilindro de levante del balde.", observacion: "Se ve charco debajo del equipo.", estado: "Reportada",
    evidencias: [imagen("charco-aceite.jpg", "Carlos Rodríguez", "2026-12-01T07:48:00")],
  },
  {
    id: 207, fecha: "2026-12-01T06:20:00", equipo: "VOL-41", tipoEquipo: tipoDe("VOL-41"), operario: "Jhon Valencia", tipo: "Condición insegura",
    descripcion: "Las luces de freno no encienden.", observacion: "", estado: "Reportada", evidencias: [],
  },
];

export const incidentes: IncidenteSST[] = [
  {
    id: 301, fecha: "2026-10-09T11:20:00", ocurridoEn: "2026-10-09T10:55:00", equipo: "VOL-42", tipoEquipo: tipoDe("VOL-42"), operario: "Jhon Valencia",
    descripcion: "Roce lateral con talud al retroceder.", severidad: "Leve", estado: "Cerrado",
    evidencias: [imagen("roce-lateral.jpg", "Jhon Valencia", "2026-10-09T11:25:00")],
  },
  {
    id: 302, fecha: "2026-10-27T16:00:00", ocurridoEn: "2026-10-27T15:30:00", equipo: "CAR-2", tipoEquipo: tipoDe("CAR-2"), operario: "Carlos Rodríguez",
    descripcion: "Caída de material desde el balde sobre la vía interna.", severidad: "Media", estado: "Resuelto",
    evidencias: [imagen("material-via.jpg", "Carlos Rodríguez", "2026-10-27T16:04:00"), documento("informe-incidente.pdf", "Laura Martínez", "2026-10-28T08:30:00")],
  },
  {
    id: 303, fecha: "2026-11-07T09:10:00", ocurridoEn: "2026-11-07T08:50:00", equipo: "XAS 750", tipoEquipo: tipoDe("XAS 750"), operario: "Óscar Mina",
    descripcion: "Manguera de aire se desprendió con el equipo encendido.", severidad: "Grave", estado: "Cerrado", evidencias: [],
  },
  {
    id: 304, fecha: "2026-11-21T14:15:00", ocurridoEn: "2026-11-21T13:40:00", equipo: "CAR-5", tipoEquipo: tipoDe("CAR-5"), operario: "Jhon Valencia",
    descripcion: "Equipo se desplazó en pendiente con freno de parqueo aplicado.", severidad: "Grave", estado: "En atención",
    evidencias: [imagen("pendiente-patio.jpg", "Jhon Valencia", "2026-11-21T14:20:00")],
  },
  {
    id: 305, fecha: "2026-12-02T10:30:00", ocurridoEn: "2026-12-02T10:05:00", equipo: "VOL-50", tipoEquipo: tipoDe("VOL-50"), operario: "Jhon Valencia",
    descripcion: "Golpe leve en el guardabarros al estacionar.", severidad: "Leve", estado: "Reportado", evidencias: [],
  },
  {
    id: 306, fecha: "2026-12-05T08:45:00", ocurridoEn: "2026-12-05T08:20:00", equipo: "CAR-3", tipoEquipo: tipoDe("CAR-3"), operario: "Carlos Rodríguez",
    descripcion: "Derrame de aceite hidráulico en zona de cargue.", severidad: "Media", estado: "En revisión",
    evidencias: [imagen("derrame-zona.jpg", "Carlos Rodríguez", "2026-12-05T08:50:00")],
  },
];
