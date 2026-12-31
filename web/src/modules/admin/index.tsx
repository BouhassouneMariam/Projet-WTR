import { useEffect, useState } from "react";
import { accessTokenKey, authChangedEvent } from "../../auth";
import AnnouncementsModule from "../announcements";

type DashboardStats = {
  online_accounts: number;
};

function isDashboardStats(value: unknown): value is DashboardStats {
  return typeof value === "object"
    && value !== null
    && "online_accounts" in value
    && typeof value.online_accounts === "number"
    && Number.isSafeInteger(value.online_accounts)
    && value.online_accounts >= 0;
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

  useEffect(() => {
    const updateToken = () => setToken(sessionStorage.getItem(accessTokenKey));
    const updateStats = (event: Event) => {
      const nextStats = (event as CustomEvent<unknown>).detail;
      if (isDashboardStats(nextStats)) setStats(nextStats);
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
        setStats(result);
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
        <article className="dashboard-stat-card" aria-live="polite">
          <p>Comptes uniques connectés</p>
          <strong>{stats.online_accounts}</strong>
          <span>Un compte ouvert dans plusieurs onglets n’est compté qu’une fois.</span>
        </article>
      )}
      <aside className="dashboard-unavailable">
        <h2>Statistiques par salon</h2>
        <p>
          Indisponibles : cette version ne fournit pas encore de salons ni
          d’événements de présence, messages ou réservations par salon.
        </p>
      </aside>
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
