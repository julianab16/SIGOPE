import { useEffect, useState } from "react";
import { Icon } from "./ui";
import { suiteApi, type SuiteNotification } from "../services/suite";
import { textoError } from "./ui";

export default function NotificationBell() {
  const [unread, setUnread] = useState(0);
  const [notifications, setNotifications] = useState<SuiteNotification[]>([]);
  const [open, setOpen] = useState(false);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const refreshCount = async () => {
    try {
      const result = await suiteApi.notifications.unreadCount();
      setUnread(result.unread_count);
      setError("");
    } catch (e) {
      setError(textoError(e));
    }
  };

  useEffect(() => {
    void refreshCount();
    const timer = window.setInterval(() => { void refreshCount(); }, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const toggle = async () => {
    const next = !open;
    setOpen(next);
    if (!next) return;
    setLoading(true);
    setError("");
    try {
      setNotifications((await suiteApi.notifications.list(unreadOnly)).slice(0, 10));
      await refreshCount();
    } catch (e) {
      setError(textoError(e));
    } finally {
      setLoading(false);
    }
  };

  const toggleUnreadFilter = async () => {
    const filter = !unreadOnly;
    setUnreadOnly(filter);
    setLoading(true);
    setError("");
    try {
      setNotifications((await suiteApi.notifications.list(filter)).slice(0, 10));
    } catch (e) {
      setError(textoError(e));
    } finally {
      setLoading(false);
    }
  };

  const openNotification = async (notification: SuiteNotification) => {
    setError("");
    try {
      if (!notification.is_read) await suiteApi.notifications.markRead(notification.id);
      setNotifications((items) => items.map((item) => item.id === notification.id ? { ...item, is_read: true } : item));
      await refreshCount();
      setOpen(false);
      if (notification.category === "critical_alert") {
        location.hash = "alertas";
      } else {
        const type = notification.record_type === "news" ? "news" : "incident";
        location.hash = `sst?tab=${encodeURIComponent("Reportes")}&record_type=${type}&record_id=${notification.record_id}`;
      }
    } catch (e) {
      setError(textoError(e));
    }
  };

  const markAllRead = async () => {
    setError("");
    try {
      await suiteApi.notifications.markAllRead();
      setNotifications((items) => items.map((item) => ({ ...item, is_read: true })));
      setUnread(0);
    } catch (e) {
      setError(textoError(e));
    }
  };

  return <div className="relative">
    <button type="button" aria-label={`Notificaciones${unread ? `: ${unread} sin leer` : ""}`} aria-expanded={open} onClick={() => void toggle()} className="relative grid size-10 place-items-center rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50">
      <Icon name="bell" size={19} />
      {unread > 0 && <span className="absolute -right-1 -top-1 grid min-h-5 min-w-5 place-items-center rounded-full bg-red-600 px-1 text-[10px] font-black text-white">{unread > 99 ? "99+" : unread}</span>}
    </button>
    {open && <div className="absolute right-0 top-12 z-50 w-[min(90vw,390px)] overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
      <div className="flex items-center justify-between border-b border-slate-100 p-4"><div><p className="font-black">Notificaciones</p><p className="text-xs text-slate-500">{unread} sin leer</p></div><div className="flex items-center gap-2"><button type="button" onClick={() => void toggleUnreadFilter()} className="text-xs font-black text-slate-500">{unreadOnly ? "Ver todas" : "Sin leer"}</button><button type="button" disabled={!unread} onClick={() => void markAllRead()} className="text-xs font-black text-[#8A6500] disabled:text-slate-300">Marcar todas</button><button type="button" aria-label="Cerrar notificaciones" onClick={() => setOpen(false)} className="grid size-8 place-items-center rounded-lg text-slate-500 hover:bg-slate-100"><Icon name="x" size={17} /></button></div></div>
      {error && <p role="alert" className="m-3 rounded-lg bg-red-50 p-3 text-xs font-bold text-red-700">{error}</p>}
      {loading ? <p className="p-5 text-center text-sm text-slate-500">Cargando...</p> : notifications.length === 0
        ? <p className="p-5 text-center text-sm text-slate-500">No hay notificaciones.</p>
        : <ul className="max-h-[420px] divide-y divide-slate-100 overflow-y-auto">{notifications.map((item) => <li key={item.id}>
          <button type="button" onClick={() => void openNotification(item)} className={`w-full px-4 py-3 text-left hover:bg-slate-50 ${item.is_read ? "opacity-70" : "bg-amber-50/60"}`}>
            <span className="flex items-start gap-2"><span className={`mt-1 size-2 shrink-0 rounded-full ${item.is_read ? "bg-slate-300" : "bg-[#F5B800]"}`} /><span className="min-w-0 flex-1"><span className="block text-sm font-black text-slate-800">{item.title}</span><span className="mt-1 block text-xs text-slate-600">{item.message}</span><span className="mt-2 block text-[11px] text-slate-400">{new Date(item.created_at).toLocaleString("es-CO")}</span></span></span>
          </button>
        </li>)}</ul>}
    </div>}
  </div>;
}
