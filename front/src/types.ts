// Modelos del front. El backend usa nombres en inglés; la traducción entre
// ambos formatos se hace solo en services/api.ts.

export const LICENCIAS = ["B1", "C1", "C2"] as const;

export type Usuario = {
  id: number;
  nombre: string;
  documento: string;
  usuario: string; // lo genera el backend: inicial del nombre + cédula + inicial del último apellido
  rol: string; // nombre del rol
  activo: boolean;
  licencias: string[]; // licencias de conducción (B1, C1, C2)
};

/** Datos que escribe el administrador; el usuario lo genera el backend. */
export type DatosUsuario = Omit<Usuario, "id" | "usuario">;

/** Respuesta al crear un usuario: si el backend generó la contraseña, la devuelve una sola vez. */
export type UsuarioCreado = Usuario & { claveTemporal?: string };

export const MODULOS = [
  "Inspecciones",
  "Novedades e incidentes",
  "Mantenimientos",
  "Seguimiento SST",
  "Documentos",
  "Reportes y tableros",
  "Usuarios y roles",
  "Catálogos y listas",
] as const;
export type Modulo = (typeof MODULOS)[number];

export const NIVELES = ["Sin acceso", "Solo ver", "Ver y gestionar"] as const;
export type Nivel = (typeof NIVELES)[number];

export type Rol = {
  id: number;
  nombre: string;
  base: boolean; // true para Operario, Jefe de Taller, SST y Administrador
  permisos: Record<Modulo, Nivel>;
};

export type TipoEquipo = {
  id: number;
  nombre: string;
  descripcion: string;
  activo: boolean;
  licencia: string; // licencia que debe tener el operario ("" si no exige)
};

export const ESTADOS_EQUIPO = ["Disponible", "En mantenimiento", "Fuera de servicio"] as const;
export type EstadoEquipo = (typeof ESTADOS_EQUIPO)[number];

export type Equipo = {
  id: string; // es el mismo código: identifica al equipo y no se puede cambiar
  codigo: string;
  placa: string;
  tipo: string; // nombre del tipo de equipo
  marca: string;
  serie: string;
  anio: string;
  horometro: string;
  estado: EstadoEquipo;
  modificado: string; // "usuario · fecha" de la última modificación (lo llena el backend)
};

/** Al registrar un equipo el código no se escribe: el backend lo arma con el tipo y el número (CAR-020). */
export type DatosEquipoNuevo = Omit<Equipo, "id" | "codigo" | "modificado"> & { numero: number };

export type Item = { id?: string; texto: string; critico?: boolean };

/** Ítem del banco de ítems: las listas se arman eligiendo de aquí. */
export type ItemBanco = { id: string; texto: string; categoria: string; critico: boolean };
export type Seccion = { titulo: string; items: Item[] };

export type ListaInspeccion = {
  id: string;
  tipo: string; // tipo de equipo: cada tipo tiene una sola lista
  nombre?: string; // nombre de la lista (ej. "Lista de cargadores")
  version: number; // el backend la sube en cada actualización
  secciones: Seccion[];
};

export type Sesion = {
  token: string;
  nombre: string;
  usuario: string;
  rol: string;
  esAdmin: boolean; // rol Administrador o superusuario
  debeCambiarClave: boolean; // tiene una contraseña temporal
  permisos: Record<Modulo, Nivel>;
};

export type CheckIn = {
  id: number;
  equipo: string;
  codigoEquipo: string;
  horometroInicial: string;
  horometroFinal: string;
  iniciadoEn: string;
  finalizadoEn: string | null;
  listaId: string | null;
  /** Inspección ligada a este uso; `pendiente` indica que todavía no se ha completado. */
  inspeccion: (ResultadoInspeccion & { pendiente: boolean; completa: boolean; respuestas: number; totalItems: number }) | null;
};

export type ListaOperativa = {
  id: string;
  nombre: string;
  version: number;
  secciones: {
    titulo: string;
    items: { id: string; texto: string; critico: boolean }[];
  }[];
};

export type ResultadoInspeccion = {
  id: number;
  resultadoGlobal: string;
  esCritica: boolean;
};

export type TipoRegistroOperativo = "inspection" | "news" | "incident" | "maintenance";

export type EvidenciaAdjunta = {
  id: number;
  tipoRegistro: TipoRegistroOperativo;
  idRegistro: number;
  url: string;
  nombre: string;
};

export type RegistroOperativo = {
  id: number;
  estado: string;
  creadoEn: string;
};

export type TipoNovedad =
  | "mechanical_failure"
  | "unsafe_condition"
  | "damage"
  | "environmental"
  | (string & {});

export type SeveridadIncidente = "leve" | "media" | "grave" | (string & {});

// ---------------------------------------------------------------------------
// Módulo Jefe de Taller (HU-16 a HU-24)
// La capa services/taller.ts traduce el contrato del backend a estos modelos.
// ---------------------------------------------------------------------------

export const ESTADOS_NOVEDAD = ["Reportada", "Evaluada", "Descartada", "Atendida"] as const;
export type EstadoNovedad = (typeof ESTADOS_NOVEDAD)[number];

export const TIPOS_MANTENIMIENTO = ["Preventivo", "Correctivo"] as const;
export type TipoMantenimiento = (typeof TIPOS_MANTENIMIENTO)[number];

export const PRIORIDADES = ["Alta", "Media", "Baja"] as const;
export type Prioridad = (typeof PRIORIDADES)[number];

export const ESTADOS_MANTENIMIENTO = ["Programado", "En ejecución", "Finalizado", "Cancelado"] as const;
export type EstadoMantenimiento = (typeof ESTADOS_MANTENIMIENTO)[number];

/** Archivo adjunto a una novedad o a un mantenimiento. */
export type Evidencia = { id: number; nombre: string; url: string; subidoPor: string; subidoEn: string };

/** Evaluación del jefe de taller sobre una novedad (HU-17). */
export type EvaluacionNovedad = {
  descartada: boolean;
  tipoMantenimiento: TipoMantenimiento | null; // null cuando se descarta
  descripcion: string; // diagnóstico, o la justificación si se descarta
  evaluadoPor: string;
  evaluadoEn: string; // ISO
};

export type NovedadTaller = {
  id: number;
  equipo: string; // código del equipo
  tipoEquipo: string;
  tipo: TipoNovedad;
  tipoNombre?: string;
  descripcion: string;
  observacion: string;
  reportadoPor: string;
  reportadoEn: string; // ISO
  estado: EstadoNovedad;
  /** Texto del ítem crítico de la inspección que originó la novedad (HU-16 CA4), o null. */
  itemCritico: string | null;
  evidencias: Evidencia[];
  evaluacion: EvaluacionNovedad | null;
  /** Mantenimiento que la atiende, si ya se programó. */
  mantenimientoId: number | null;
};

export type FiltrosNovedades = { equipo?: string; estado?: EstadoNovedad | ""; desde?: string; hasta?: string };

/** Usuario activo que puede ser responsable de un mantenimiento (HU-19). */
export type Responsable = { id: number; nombre: string; rol: string };

export type ActividadMantenimiento = { id: number; descripcion: string; fecha: string /* YYYY-MM-DD */ };
export type MaterialMantenimiento = { id: number; descripcion: string; cantidad: number };

export type CambioEstadoMantenimiento = { de: EstadoMantenimiento | null; a: EstadoMantenimiento; fecha: string; usuario: string; motivo: string };
export type ReprogramacionMantenimiento = { fechaAnterior: string; fechaNueva: string; motivo: string; usuario: string; fecha: string };
export type AsignacionMantenimiento = { responsables: string[]; usuario: string; fecha: string };

export type Mantenimiento = {
  id: number;
  equipo: string; // código del equipo
  tipoEquipo: string;
  tipo: TipoMantenimiento;
  fechaProgramada: string; // YYYY-MM-DD
  prioridad: Prioridad;
  estado: EstadoMantenimiento;
  descripcion: string;
  novedadId: number | null;
  responsables: Responsable[];
  creadoPor: string;
  creadoEn: string; // ISO
  actividades: ActividadMantenimiento[];
  materiales: MaterialMantenimiento[];
  /** Detalles escritos del trabajo realizado (HU-22). */
  detalles: string;
  evidencias: Evidencia[];
  historialEstados: CambioEstadoMantenimiento[];
  reprogramaciones: ReprogramacionMantenimiento[];
  asignaciones: AsignacionMantenimiento[];
  motivoCancelacion: string;
  observacionesFinales: string;
  finalizadoEn: string | null;
  finalizadoPor: string | null;
  equipoFueraDeServicio: boolean;
};

export type DatosMantenimiento = {
  equipo: string;
  tipo: TipoMantenimiento;
  fechaProgramada: string;
  prioridad: Prioridad;
  descripcion: string;
  novedadId: number | null;
};

export type FiltrosMantenimientos = { equipo?: string; estado?: EstadoMantenimiento | ""; prioridad?: Prioridad | ""; tipo?: TipoMantenimiento | "" };
export type FiltrosHistorial = { desde?: string; hasta?: string; tipo?: TipoMantenimiento | "" };

// ---------------------------------------------------------------------------
// Consultas, evidencias, estadísticas y reportes SST (HU-25, HU-26, HU-35, HU-37)
// y estadísticas de mantenimiento (HU-36). Por ahora se alimentan con datos
// locales (services/sstDatos.ts); los estados siguen los del backend.
// ---------------------------------------------------------------------------

export type TipoRegistroSST = "Inspección" | "Novedad" | "Incidente";

/** Archivo adjunto a un registro (HU-26): quién y cuándo lo adjuntó. */
export type EvidenciaSST = { id: number; nombre: string; url: string; tipo: "imagen" | "pdf"; subidoPor: string; subidoEn: string };

export type RespuestaInspeccionSST = { seccion: string; item: string; critico: boolean; resultado: "Cumple" | "No cumple" | "No aplica"; observacion: string };

export type InspeccionSST = {
  id: number;
  fecha: string; // ISO
  equipo: string;
  tipoEquipo: string;
  operario: string;
  lista: string;
  estado: "En progreso" | "Completada";
  resultado: "Con falla crítica" | "Sin falla crítica";
  respuestas: RespuestaInspeccionSST[];
  observacionGeneral: string;
  evidencias: EvidenciaSST[];
};

export type NovedadSST = {
  id: number;
  fecha: string; // ISO
  equipo: string;
  tipoEquipo: string;
  operario: string;
  tipo: string; // nombre del tipo de novedad
  descripcion: string;
  observacion: string;
  estado: "Reportada" | "En revisión" | "Atendida" | "Cerrada";
  evidencias: EvidenciaSST[];
};

export type SeveridadSST = "Leve" | "Media" | "Grave";

export type IncidenteSST = {
  id: number;
  fecha: string; // ISO, cuando se reportó
  ocurridoEn: string; // ISO
  equipo: string;
  tipoEquipo: string;
  operario: string;
  descripcion: string;
  severidad: SeveridadSST;
  estado: "Reportado" | "En revisión" | "En atención" | "Resuelto" | "Cerrado";
  evidencias: EvidenciaSST[];
};

export type FiltrosRegistrosSST = {
  desde?: string;
  hasta?: string;
  equipo?: string;
  operario?: string;
  estado?: string;
  severidad?: SeveridadSST | "";
  tipoNovedad?: string;
  soloCriticas?: boolean;
};

/** Fila de los reportes exportables (HU-37); mismas columnas del reporte del backend. */
export type FilaReporteSST = {
  tipoRegistro: TipoRegistroSST;
  id: number;
  fecha: string;
  equipo: string;
  categoria: string;
  estado: string;
  severidad: string;
  descripcion: string;
  reportadoPor: string;
};

/** Conteo agrupado para tablas y gráficas de estadísticas. */
export type ConteoSST = { etiqueta: string; total: number };
