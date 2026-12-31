import { useEffect, useRef, useState } from "react";
import { accessTokenKey, authChangedEvent } from "../../auth";
import AnnouncementsModule from "../announcements";

type DashboardStats = {
  online_accounts: number;
  sales: Record<string, SaleDashboardStats>;
};

type SaleDashboardStats = {
  present_accounts: number;
  message_count: number;
  reservation_count: number;
};

function isDashboardStats(value: unknown): value is DashboardStats {
  if (typeof value !== "object"
      || value === null
      || !("online_accounts" in value)
      || typeof value.online_accounts !== "number"
      || !Number.isSafeInteger(value.online_accounts)
      || value.online_accounts < 0
      || !("sales" in value)
      || typeof value.sales !== "object"
      || value.sales === null
      || Array.isArray(value.sales)) {
    return false;
  }

  return Object.values(value.sales).every((sale) =>
    typeof sale === "object"
      && sale !== null
      && "present_accounts" in sale
      && typeof sale.present_accounts === "number"
      && Number.isSafeInteger(sale.present_accounts)
      && sale.present_accounts >= 0
      && "message_count" in sale
      && typeof sale.message_count === "number"
      && Number.isSafeInteger(sale.message_count)
      && sale.message_count >= 0
      && "reservation_count" in sale
      && typeof sale.reservation_count === "number"
      && Number.isSafeInteger(sale.reservation_count)
      && sale.reservation_count >= 0,
  );
}

async function responseError(response: Response) {
  try {
    const body = (await response.json()) as { error?: string };
    return body.error ?? `Erreur HTTP ${response.status}`;
  } catch {
    return `Erreur HTTP ${response.status}`;
  }
}

function AdminDashboard() {
  const [token, setToken] = useState(() => sessionStorage.getItem(accessTokenKey));
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const eventRevision = useRef(0);

  useEffect(() => {
    const updateToken = () => setToken(sessionStorage.getItem(accessTokenKey));
    const updateStats = (event: Event) => {
      const nextStats = (event as CustomEvent<unknown>).detail;
      if (isDashboardStats(nextStats)) {
        eventRevision.current += 1;
        setStats(nextStats);
      }
    };
    window.addEventListener(authChangedEvent, updateToken);
    window.addEventListener("wtr:admin-dashboard", updateStats);
    return () => {
      window.removeEventListener(authChangedEvent, updateToken);
      window.removeEventListener("wtr:admin-dashboard", updateStats);
    };
  }, []);

  useEffect(() => {
    if (!token) {
      setStats(null);
      setLoading(false);
      setError("");
      return;
    }

    const controller = new AbortController();
    const revisionAtRequest = eventRevision.current;
    async function loadDashboard() {
      setLoading(true);
      setError("");
      try {
        const response = await fetch("/api/admin/dashboard", {
          headers: { Authorization: `Bearer ${token}` },
          signal: controller.signal,
        });
        if (response.status === 401) {
          sessionStorage.removeItem(accessTokenKey);
          window.dispatchEvent(new Event(authChangedEvent));
          return;
        }
        if (response.status === 403) {
          setStats(null);
          setError("L’accès au tableau de bord est réservé aux administrateurs.");
          return;
        }
        if (!response.ok) throw new Error(await responseError(response));
        const result: unknown = await response.json();
        if (!isDashboardStats(result)) throw new Error("Réponse invalide du tableau de bord.");
        if (eventRevision.current === revisionAtRequest) setStats(result);
      } catch (cause) {
        if (controller.signal.aborted) return;
        setError(cause instanceof Error ? cause.message : "Impossible de charger le tableau de bord.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }

    void loadDashboard();
    return () => controller.abort();
  }, [token]);

  return (
    <section className="admin-dashboard">
      <div className="admin-dashboard-heading">
        <div>
          <p className="eyebrow">WTR · Administration</p>
          <h1>Tableau de bord</h1>
          <p>Suivez les comptes connectés au site en temps réel.</p>
        </div>
        {stats && <span className="dashboard-live-status">Mis à jour en direct</span>}
      </div>
      {!token && <p className="dashboard-message">Connectez-vous pour consulter les indicateurs administrateur.</p>}
      {loading && <p className="dashboard-message" role="status">Chargement des indicateurs…</p>}
      {error && <p className="announcement-error" role="alert">{error}</p>}
      {stats && (
        <>
          <article className="dashboard-stat-card" aria-live="polite">
            <p>Comptes uniques connectés</p>
            <strong>{stats.online_accounts}</strong>
            <span>Un compte ouvert dans plusieurs onglets n’est compté qu’une fois.</span>
          </article>
          {Object.entries(stats.sales).map(([saleId, sale]) => (
            <article className="dashboard-stat-card" aria-live="polite" key={saleId}>
              <p>Vente {saleId}</p>
              <strong>{sale.present_accounts}</strong>
              <span>
                Présents · {sale.message_count} messages · {sale.reservation_count} réservations
              </span>
            </article>
          ))}
        </>
      )}
      {stats && Object.keys(stats.sales).length === 0 && (
        <aside className="dashboard-unavailable">
          <h2>Statistiques par vente</h2>
          <p>Aucune activité de vente n’a encore été reçue.</p>
        </aside>
      )}
    </section>
  );
}

export default function AdminModule() {
  return (
    <>
      <AdminDashboard />
      <AnnouncementsModule adminMode />
    </>
  );
}
