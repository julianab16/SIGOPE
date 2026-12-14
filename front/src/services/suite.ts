import { solicitarApi, usaDatosDePrueba } from "./api";

// Sin backend (VITE_API_URL vacía) no hay notificaciones ni alertas que consultar:
// se responde vacío en lugar de mostrar un error en cada pantalla.
const sinBackend = <T,>(valor: T) => Promise.resolve(valor);

export type SystemParameters = {
  id: number;
  session_inactivity_minutes: number;
  alert_advance_days: number;
  max_evidence_size_mb: number;
  allowed_evidence_formats: string[];
  updated_at: string;
  updated_by: number | null;
  updated_by_name: string | null;
};

export type SystemParameterHistory = Pick<
  SystemParameters,
  "session_inactivity_minutes" | "alert_advance_days" | "max_evidence_size_mb" | "allowed_evidence_formats"
> & {
  history_id: number;
  history_date: string;
  history_user: string | null;
};

export type NewsTypeCatalog = {
  id: number;
  code: string;
  name: string;
  description: string;
  is_active: boolean;
};

export type SeverityCatalog = {
  id: number;
  code: string;
  name: string;
  level: number;
  color_hex: string;
  is_active: boolean;
};

export type SSTReportType = "news" | "incident";
export type SSTReport = {
  id: number;
  recordType: SSTReportType;
  equipment: string;
  equipmentCode: string;
  equipmentType: string;
  reporter: string;
  reportedAt: string;
  title: string;
  description: string;
  status: string;
  severity?: string;
};

export type SSTObservation = {
  id: number;
  note: string;
  is_closing: boolean;
  created_by: number;
  created_by_name: string;
  created_at: string;
};

export type SSTAction = {
  id: number;
  description: string;
  responsible: number;
  responsible_name: string;
  commitment_date: string;
  completed: boolean;
  created_by: number;
  created_by_name: string;
  created_at: string;
};

export type SSTTracking = {
  id: number;
  record_type: SSTReportType;
  record_id: number;
  equipment: string;
  status: "abierto" | "en_seguimiento" | "cerrado";
  status_display: string;
  closing_observation: string;
  closed_by: number | null;
  closed_by_name: string | null;
  closed_at: string | null;
  created_at: string;
  updated_at: string;
  observations: SSTObservation[];
  actions: SSTAction[];
};

export type SSTEquipmentStatus = {
  identifier: string;
  plate: string;
  equipment_type: number;
  equipment_type_name: string;
  model: string;
  status: string;
  status_display: string;
  has_critical_failure: boolean;
  last_inspection: {
    id: number;
    performed_at: string;
    performed_by: string;
    global_result: string;
    global_result_display: string;
  } | null;
  active_maintenance: {
    id: number;
    maintenance_type: string;
    maintenance_type_display: string;
    status: string;
    status_display: string;
    scheduled_date: string;
    priority: string;
    readonly_url: string;
  } | null;
};

export type AssociatedDocumentVersion = {
  id: number;
  version: number;
  file_url: string;
  original_filename: string;
  file_size: number;
  issue_date: string;
  expiration_date: string | null;
  uploaded_by: number;
  uploaded_by_name: string;
  uploaded_at: string;
};

export type AssociatedDocument = {
  id: number;
  title: string;
  category: string;
  category_display: string;
  equipment: string | null;
  equipment_code: string | null;
  operator: number | null;
  operator_name: string | null;
  issue_date: string;
  expiration_date: string | null;
  is_expired: boolean;
  expires_within_alert_window: boolean;
  current_version: number;
  created_by: number;
  created_by_name: string;
  created_at: string;
  versions: AssociatedDocumentVersion[];
};

export type SuiteNotification = {
  id: number;
  category: "news" | "incident" | "critical_alert" | string;
  category_display: string;
  title: string;
  message: string;
  record_type: string;
  record_id: number;
  target_url: string;
  is_read: boolean;
  read_at: string | null;
  created_at: string;
};

export type CriticalAlert = {
  id: number;
  inspection: number;
  equipment: string;
  equipment_code: string;
  equipment_type_name: string;
  /** Ítems críticos que no cumplieron. El backend envía item_identifier, item_text y notes. */
  failed_items: { item_identifier?: string; item_text?: string; notes?: string; identifier?: string; name?: string; text?: string }[];
  reported_by: number;
  reported_by_name: string;
  triggered_at: string;
  status: string;
  status_display: string;
  is_highlighted: boolean;
  attended_by: number | null;
  attended_by_name: string | null;
  attended_at: string | null;
  attention_source: string;
};

export type ActiveResponsible = { id: number; name: string; role: string };

export type MaintenanceStatistics = {
  generated_at: string;
  filters: { date_from: string | null; date_to: string | null; equipment: string | null };
  total: number;
  by_period: { period: string; total: number }[];
  by_type: { type: string; total: number }[];
  by_status: { status: string; total: number }[];
  most_maintenances: { equipment__identifier: string; total: number }[];
  most_failures: { equipment__identifier: string; total: number }[];
  average_duration: { seconds: number | null; hours: number | null; completed_count: number; basis: string };
};

type NewsApi = {
  id: number;
  equipment: string;
  equipment_code: string;
  equipment_type: string;
  reporter_name: string;
  performed_at: string;
  tipo: string;
  description: string;
  estado: string;
};

type IncidentApi = {
  id: number;
  equipment: string;
  equipment_code: string;
  equipment_type: string;
  reporter_name: string;
  performed_at: string;
  occurred_at: string;
  description: string;
  estado: string;
  severidad: string;
};

function queryString(params: Record<string, string | number | boolean | undefined>) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") search.set(key, String(value));
  }
  const result = search.toString();
  return result ? `?${result}` : "";
}

function toSSTNews(report: NewsApi): SSTReport {
  return {
    id: report.id,
    recordType: "news",
    equipment: report.equipment,
    equipmentCode: report.equipment_code,
    equipmentType: report.equipment_type,
    reporter: report.reporter_name,
    reportedAt: report.performed_at,
    title: report.tipo,
    description: report.description,
    status: report.estado,
  };
}

function toSSTIncident(report: IncidentApi): SSTReport {
  return {
    id: report.id,
    recordType: "incident",
    equipment: report.equipment,
    equipmentCode: report.equipment_code,
    equipmentType: report.equipment_type,
    reporter: report.reporter_name,
    reportedAt: report.occurred_at || report.performed_at,
    title: "Incidente",
    description: report.description,
    status: report.estado,
    severity: report.severidad,
  };
}

function multipart(fields: Record<string, string | number | File | null | undefined>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined && value !== null && value !== "") data.append(key, value instanceof File ? value : String(value));
  }
  return data;
}

export const suiteApi = {
  parameters: {
    get: () => solicitarApi<SystemParameters>("GET", "/suite/parameters/"),
    update: (data: Partial<Pick<SystemParameters, "session_inactivity_minutes" | "alert_advance_days" | "max_evidence_size_mb" | "allowed_evidence_formats">>) =>
      solicitarApi<SystemParameters>("PATCH", "/suite/parameters/", data),
    history: () => solicitarApi<SystemParameterHistory[]>("GET", "/suite/parameters/history/"),
  },
  catalogs: {
    newsTypes: {
      async list(activeOnly = false) {
        const rows = await solicitarApi<NewsTypeCatalog[]>("GET", "/suite/catalogs/news-types/");
        return activeOnly ? rows.filter((row) => row.is_active) : rows;
      },
      create: (data: Pick<NewsTypeCatalog, "name" | "description"> & Partial<Pick<NewsTypeCatalog, "code" | "is_active">>) =>
        solicitarApi<NewsTypeCatalog>("POST", "/suite/catalogs/news-types/", data),
      update: (id: number, data: Partial<Pick<NewsTypeCatalog, "name" | "description" | "is_active">>) =>
        solicitarApi<NewsTypeCatalog>("PATCH", `/suite/catalogs/news-types/${id}/`, data),
      delete: (id: number) => solicitarApi<void>("DELETE", `/suite/catalogs/news-types/${id}/`),
    },
    severities: {
      async list(activeOnly = false) {
        const rows = await solicitarApi<SeverityCatalog[]>("GET", "/suite/catalogs/severities/");
        return activeOnly ? rows.filter((row) => row.is_active) : rows;
      },
      create: (data: Pick<SeverityCatalog, "name" | "level" | "color_hex"> & Partial<Pick<SeverityCatalog, "code" | "is_active">>) =>
        solicitarApi<SeverityCatalog>("POST", "/suite/catalogs/severities/", data),
      update: (id: number, data: Partial<Pick<SeverityCatalog, "name" | "level" | "color_hex" | "is_active">>) =>
        solicitarApi<SeverityCatalog>("PATCH", `/suite/catalogs/severities/${id}/`, data),
      delete: (id: number) => solicitarApi<void>("DELETE", `/suite/catalogs/severities/${id}/`),
    },
  },
  sst: {
    async reports(): Promise<SSTReport[]> {
      const news = await solicitarApi<NewsApi[]>("GET", "/news/");
      const incidents = await solicitarApi<IncidentApi[]>("GET", "/incidents/");
      return [...news.map(toSSTNews), ...incidents.map(toSSTIncident)]
        .sort((a, b) => b.reportedAt.localeCompare(a.reportedAt));
    },
    tracking: (type: SSTReportType, id: number) =>
      solicitarApi<SSTTracking>("GET", `/suite/sst/reports/${type}/${id}/tracking/`),
    addObservation: (type: SSTReportType, id: number, note: string) =>
      solicitarApi<SSTObservation>("POST", `/suite/sst/reports/${type}/${id}/tracking/observations/`, { note }),
    addAction: (type: SSTReportType, id: number, data: { description: string; responsible: number; commitment_date: string }) =>
      solicitarApi<SSTAction>("POST", `/suite/sst/reports/${type}/${id}/tracking/actions/`, data),
    updateStatus: (type: SSTReportType, id: number, status: SSTTracking["status"], closing_observation?: string) =>
      solicitarApi<SSTTracking>("POST", `/suite/sst/reports/${type}/${id}/tracking/status/`, { status, closing_observation }),
    equipmentStatus: (filters: { tipo?: number; estado?: string } = {}) =>
      solicitarApi<SSTEquipmentStatus[]>("GET", `/suite/sst/equipments-status/${queryString(filters)}`),
    responsibles: async () => {
      const users = await solicitarApi<ActiveResponsible[]>("GET", "/maintenance/responsibles/?role=jefe_taller");
      return users.filter(({ role }) => {
        const roleCode = role.trim().toLowerCase();
        return roleCode === "jefe_taller" || roleCode === "jefe de taller";
      });
    },
  },
  documents: {
    list: (filters: { category?: string; equipment?: string; operator?: number; search?: string } = {}) =>
      solicitarApi<AssociatedDocument[]>("GET", `/suite/documents/${queryString(filters)}`),
    get: (id: number) => solicitarApi<AssociatedDocument>("GET", `/suite/documents/${id}/`),
    expiring: (filters: { category?: string; equipment?: string; operator?: number; search?: string } = {}) =>
      solicitarApi<AssociatedDocument[]>("GET", `/suite/documents/expiring/${queryString(filters)}`),
    create: (data: {
      title: string;
      category: string;
      equipment?: string;
      operator?: number;
      issue_date: string;
      expiration_date?: string;
      file: File;
    }) => solicitarApi<AssociatedDocument>("POST", "/suite/documents/", multipart(data)),
    replace: (id: number, data: { issue_date: string; expiration_date?: string; file: File }) =>
      solicitarApi<AssociatedDocument>("POST", `/suite/documents/${id}/replace/`, multipart(data)),
  },
  notifications: {
    list: (unreadOnly = false) => usaDatosDePrueba ? sinBackend<SuiteNotification[]>([]) : solicitarApi<SuiteNotification[]>("GET", `/suite/notifications/${queryString({ unread: unreadOnly ? true : undefined })}`),
    unreadCount: () => usaDatosDePrueba ? sinBackend({ unread_count: 0 }) : solicitarApi<{ unread_count: number }>("GET", "/suite/notifications/unread-count/"),
    markRead: (id: number) => solicitarApi<SuiteNotification>("POST", `/suite/notifications/${id}/mark-read/`),
    markAllRead: () => solicitarApi<{ marked_read: number }>("POST", "/suite/notifications/mark-all-read/"),
  },
  criticalAlerts: {
    list: (status?: string) => usaDatosDePrueba ? sinBackend<CriticalAlert[]>([]) : solicitarApi<CriticalAlert[]>("GET", `/suite/critical-alerts/${queryString({ status })}`),
    active: () => usaDatosDePrueba ? sinBackend<CriticalAlert[]>([]) : solicitarApi<CriticalAlert[]>("GET", "/suite/critical-alerts/active/"),
  },
  statistics: {
    maintenance: (filters: { fecha_desde?: string; fecha_hasta?: string; equipo?: string } = {}) =>
      solicitarApi<MaintenanceStatistics>("GET", `/suite/statistics/maintenance/${queryString(filters)}`),
  },
};
