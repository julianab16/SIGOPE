// Datos precargados del módulo Jefe de Taller. Los usa services/taller.ts
// mientras el módulo no esté conectado al backend. Los equipos y usuarios salen
// de mockData.ts para que todo el front muestre la misma información.
import type { Equipo, Evidencia, Mantenimiento, NovedadTaller, Responsable } from "../types";
import { equipos as equiposBase, usuarios } from "./mockData";

/** Imagen SVG que ocupa el lugar de las fotos de las evidencias precargadas. */
function imagenEvidencia(texto: string) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400"><rect width="100%" height="100%" fill="#2B2B2B"/><rect x="24" y="24" width="592" height="352" rx="18" fill="none" stroke="#F5B800" stroke-width="4" stroke-dasharray="14 10"/><text x="50%" y="48%" fill="#F5B800" font-family="sans-serif" font-size="28" font-weight="700" text-anchor="middle">${texto}</text><text x="50%" y="58%" fill="#ffffff99" font-family="sans-serif" font-size="18" text-anchor="middle">Registro fotográfico</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
const evidencia = (id: number, nombre: string, subidoPor: string, subidoEn: string): Evidencia => ({ id, nombre, url: imagenEvidencia(nombre.replace(/\.[^.]+$/, "")), subidoPor, subidoEn });

const tipoDe = (codigo: string) => equiposBase.find((e) => e.codigo === codigo)?.tipo ?? "";

/** Responsables posibles: usuarios activos del sistema más dos mecánicos. */
export const responsables: (Responsable & { activo: boolean })[] = [
  ...usuarios.filter((u) => u.rol !== "Administrador").map((u) => ({ id: u.id, nombre: u.nombre, rol: u.rol, activo: u.activo })),
  { id: 101, nombre: "Fabián Ortiz", rol: "Mecánico", activo: true },
  { id: 102, nombre: "Luis Caicedo", rol: "Mecánico", activo: true },
  { id: 103, nombre: "Ricardo Lozano", rol: "Electricista", activo: true },
];
const r = (id: number) => { const x = responsables.find((y) => y.id === id)!; return { id: x.id, nombre: x.nombre, rol: x.rol }; };

export const novedades: NovedadTaller[] = [
  {
    id: 1, equipo: "CAR-3", tipoEquipo: tipoDe("CAR-3"), tipo: "mechanical_failure",
    descripcion: "Fuga de aceite hidráulico en el cilindro de levante del balde.", observacion: "Se ve charco debajo del equipo al terminar la jornada.",
    reportadoPor: "Carlos Rodríguez", reportadoEn: "2026-12-01T07:42:00", estado: "Reportada", itemCritico: "Hidráulico · Cilindros",
    evidencias: [evidencia(1, "fuga-cilindro.jpg", "Carlos Rodríguez", "2026-12-01T07:45:00")], evaluacion: null, mantenimientoId: null,
  },
  {
    id: 2, equipo: "VOL-41", tipoEquipo: tipoDe("VOL-41"), tipo: "unsafe_condition",
    descripcion: "Las luces de freno no encienden.", observacion: "",
    reportadoPor: "Jhon Valencia", reportadoEn: "2026-12-01T06:15:00", estado: "Reportada", itemCritico: "Luces · Stop",
    evidencias: [], evaluacion: null, mantenimientoId: null,
  },
  {
    id: 3, equipo: "CAR-7", tipoEquipo: tipoDe("CAR-7"), tipo: "damage",
    descripcion: "Espejo retrovisor izquierdo roto.", observacion: "Golpe contra la tolva.",
    reportadoPor: "Carlos Rodríguez", reportadoEn: "2026-11-30T15:10:00", estado: "Reportada", itemCritico: null,
    evidencias: [evidencia(2, "espejo-roto.jpg", "Carlos Rodríguez", "2026-11-30T15:12:00"), evidencia(3, "vista-lateral.jpg", "Carlos Rodríguez", "2026-11-30T15:13:00")], evaluacion: null, mantenimientoId: null,
  },
  {
    id: 4, equipo: "VOL-50", tipoEquipo: tipoDe("VOL-50"), tipo: "mechanical_failure",
    descripcion: "Ruido metálico en la caja de cambios al pasar a tercera.", observacion: "",
    reportadoPor: "Jhon Valencia", reportadoEn: "2026-11-28T09:30:00", estado: "Evaluada", itemCritico: null,
    evidencias: [], mantenimientoId: 2,
    evaluacion: { descartada: false, tipoMantenimiento: "Correctivo", descripcion: "Posible desgaste del sincronizador. Requiere desmontar la caja.", evaluadoPor: "Andrés Mosquera", evaluadoEn: "2026-11-28T11:00:00" },
  },
  {
    id: 5, equipo: "KAISHAN", tipoEquipo: tipoDe("KAISHAN"), tipo: "environmental",
    descripcion: "Mancha de combustible en el suelo cerca del compresor.", observacion: "",
    reportadoPor: "Carlos Rodríguez", reportadoEn: "2026-11-27T10:05:00", estado: "Descartada", itemCritico: null,
    evidencias: [], mantenimientoId: null,
    evaluacion: { descartada: true, tipoMantenimiento: null, descripcion: "La mancha proviene del tanque de abastecimiento, no del equipo. Se informó a SST.", evaluadoPor: "Andrés Mosquera", evaluadoEn: "2026-11-27T14:20:00" },
  },
  {
    id: 6, equipo: "CAR-5", tipoEquipo: tipoDe("CAR-5"), tipo: "mechanical_failure",
    descripcion: "Pérdida de presión en el sistema de frenos.", observacion: "",
    reportadoPor: "Jhon Valencia", reportadoEn: "2026-11-20T08:00:00", estado: "Atendida", itemCritico: "Frenos · Presión",
    evidencias: [evidencia(4, "manometro.jpg", "Jhon Valencia", "2026-11-20T08:05:00")], mantenimientoId: 4,
    evaluacion: { descartada: false, tipoMantenimiento: "Correctivo", descripcion: "Fuga en la línea trasera de frenos.", evaluadoPor: "Andrés Mosquera", evaluadoEn: "2026-11-20T09:00:00" },
  },
  {
    id: 7, equipo: "VOL-35", tipoEquipo: tipoDe("VOL-35"), tipo: "mechanical_failure",
    descripcion: "El motor se recalienta después de dos horas de trabajo.", observacion: "Revisar nivel de refrigerante.",
    reportadoPor: "Carlos Rodríguez", reportadoEn: "2026-11-29T13:40:00", estado: "Evaluada", itemCritico: "Motor · Nivel de agua / refrigerante",
    evidencias: [], mantenimientoId: 1,
    evaluacion: { descartada: false, tipoMantenimiento: "Correctivo", descripcion: "Revisar radiador y termostato.", evaluadoPor: "Andrés Mosquera", evaluadoEn: "2026-11-29T16:00:00" },
  },
];

const base = (m: Partial<Mantenimiento> & Pick<Mantenimiento, "id" | "equipo" | "tipo" | "fechaProgramada" | "prioridad" | "estado" | "creadoEn">): Mantenimiento => ({
  tipoEquipo: tipoDe(m.equipo), descripcion: "", novedadId: null, responsables: [], creadoPor: "Andrés Mosquera",
  actividades: [], materiales: [], detalles: "", evidencias: [], historialEstados: [{ de: null, a: "Programado", fecha: m.creadoEn, usuario: "Andrés Mosquera", motivo: "" }],
  reprogramaciones: [], asignaciones: [], motivoCancelacion: "", observacionesFinales: "", finalizadoEn: null, finalizadoPor: null, equipoFueraDeServicio: false,
  ...m,
});

export const mantenimientos: Mantenimiento[] = [
  base({
    id: 1, equipo: "VOL-35", tipo: "Correctivo", fechaProgramada: "2026-12-02", prioridad: "Alta", estado: "En ejecución", creadoEn: "2026-11-29T16:05:00",
    descripcion: "Revisión del sistema de refrigeración por recalentamiento.", novedadId: 7,
    responsables: [r(101), r(103)],
    asignaciones: [{ responsables: ["Fabián Ortiz"], usuario: "Andrés Mosquera", fecha: "2026-11-29T16:10:00" }, { responsables: ["Fabián Ortiz", "Ricardo Lozano"], usuario: "Andrés Mosquera", fecha: "2026-12-01T08:00:00" }],
    historialEstados: [
      { de: null, a: "Programado", fecha: "2026-11-29T16:05:00", usuario: "Andrés Mosquera", motivo: "" },
      { de: "Programado", a: "En ejecución", fecha: "2026-12-02T07:10:00", usuario: "Andrés Mosquera", motivo: "" },
    ],
    actividades: [{ id: 1, descripcion: "Drenaje y lavado del radiador.", fecha: "2026-12-02" }],
    materiales: [{ id: 1, descripcion: "Refrigerante 50/50 (galones)", cantidad: 3 }],
    detalles: "Se encontró sedimento en el radiador. Pendiente probar el termostato.",
  }),
  base({
    id: 2, equipo: "VOL-50", tipo: "Correctivo", fechaProgramada: "2026-12-04", prioridad: "Alta", estado: "Programado", creadoEn: "2026-11-28T11:10:00",
    descripcion: "Desmontaje y revisión de la caja de cambios.", novedadId: 4, responsables: [r(102)],
    asignaciones: [{ responsables: ["Luis Caicedo"], usuario: "Andrés Mosquera", fecha: "2026-11-28T11:12:00" }],
    reprogramaciones: [{ fechaAnterior: "2026-12-01", fechaNueva: "2026-12-04", motivo: "Esperando el kit de sincronizadores.", usuario: "Andrés Mosquera", fecha: "2026-11-30T10:00:00" }],
  }),
  base({ id: 3, equipo: "CAR-1", tipo: "Preventivo", fechaProgramada: "2026-12-05", prioridad: "Media", estado: "Programado", creadoEn: "2026-11-25T09:00:00", descripcion: "Cambio de aceite y filtros (servicio de 250 h)." }),
  base({
    id: 4, equipo: "CAR-5", tipo: "Correctivo", fechaProgramada: "2026-11-20", prioridad: "Alta", estado: "Finalizado", creadoEn: "2026-11-20T09:05:00",
    descripcion: "Reparación de fuga en la línea trasera de frenos.", novedadId: 6, responsables: [r(101)],
    asignaciones: [{ responsables: ["Fabián Ortiz"], usuario: "Andrés Mosquera", fecha: "2026-11-20T09:06:00" }],
    historialEstados: [
      { de: null, a: "Programado", fecha: "2026-11-20T09:05:00", usuario: "Andrés Mosquera", motivo: "" },
      { de: "Programado", a: "En ejecución", fecha: "2026-11-20T10:00:00", usuario: "Andrés Mosquera", motivo: "" },
      { de: "En ejecución", a: "Finalizado", fecha: "2026-11-21T16:30:00", usuario: "Andrés Mosquera", motivo: "Frenos probados en patio." },
    ],
    actividades: [{ id: 2, descripcion: "Cambio de manguera de freno trasera.", fecha: "2026-11-20" }, { id: 3, descripcion: "Purga del sistema y prueba de frenado.", fecha: "2026-11-21" }],
    materiales: [{ id: 2, descripcion: "Manguera de freno 3/8\"", cantidad: 1 }, { id: 3, descripcion: "Líquido de frenos DOT 4 (litros)", cantidad: 1.5 }],
    detalles: "La manguera estaba cristalizada por el calor del exosto. Se reubicó con abrazadera.",
    evidencias: [evidencia(5, "manguera-nueva.jpg", "Fabián Ortiz", "2026-11-21T15:00:00")],
    observacionesFinales: "Frenos probados en patio.", finalizadoEn: "2026-11-21T16:30:00", finalizadoPor: "Andrés Mosquera",
  }),
  base({
    id: 5, equipo: "CAR-5", tipo: "Preventivo", fechaProgramada: "2026-10-15", prioridad: "Media", estado: "Finalizado", creadoEn: "2026-10-10T08:00:00",
    descripcion: "Servicio de 500 h.", responsables: [r(102)],
    historialEstados: [
      { de: null, a: "Programado", fecha: "2026-10-10T08:00:00", usuario: "Andrés Mosquera", motivo: "" },
      { de: "Programado", a: "En ejecución", fecha: "2026-10-15T07:00:00", usuario: "Andrés Mosquera", motivo: "" },
      { de: "En ejecución", a: "Finalizado", fecha: "2026-10-15T15:00:00", usuario: "Andrés Mosquera", motivo: "" },
    ],
    actividades: [{ id: 4, descripcion: "Cambio de aceite de motor y filtros.", fecha: "2026-10-15" }],
    materiales: [{ id: 4, descripcion: "Aceite 15W-40 (galones)", cantidad: 5 }, { id: 5, descripcion: "Filtro de aceite", cantidad: 1 }],
    finalizadoEn: "2026-10-15T15:00:00", finalizadoPor: "Andrés Mosquera",
  }),
  base({
    id: 6, equipo: "XAS 750", tipo: "Preventivo", fechaProgramada: "2026-11-25", prioridad: "Baja", estado: "Cancelado", creadoEn: "2026-11-18T08:00:00",
    descripcion: "Revisión general del compresor.", motivoCancelacion: "El equipo se envió al proveedor por garantía.",
    historialEstados: [
      { de: null, a: "Programado", fecha: "2026-11-18T08:00:00", usuario: "Andrés Mosquera", motivo: "" },
      { de: "Programado", a: "Cancelado", fecha: "2026-11-24T09:00:00", usuario: "Andrés Mosquera", motivo: "El equipo se envió al proveedor por garantía." },
    ],
  }),
  base({ id: 7, equipo: "VOL-42", tipo: "Preventivo", fechaProgramada: "2026-12-09", prioridad: "Baja", estado: "Programado", creadoEn: "2026-11-30T08:00:00", descripcion: "Engrase general y revisión de llantas." }),
];

/** Equipos con el estado que les deja el taller (VOL-35 está en mantenimiento). */
export const equipos: Equipo[] = equiposBase.map((e) => (e.codigo === "VOL-35" ? { ...e, estado: "En mantenimiento" } : { ...e }));
