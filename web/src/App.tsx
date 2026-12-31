import { useEffect, useState } from "react";
import { NavLink, Route, Routes } from "react-router-dom";
import { accessTokenKey, authChangedEvent } from "./auth";
import AdminModule from "./modules/admin";
import AnnouncementsModule from "./modules/announcements";
import AuthModule from "./modules/auth";
import CartModule from "./modules/cart";
import CatalogModule from "./modules/catalog";
import OrdersModule from "./modules/orders";
import PaymentsModule from "./modules/payments";

type Announcement = {
  id: string;
  title: string;
  content: string;
  created_at: string;
};

type AccountAlert = {
  id: string;
  kind: "account_alert";
  type: "reservation_accepted" | "exclusion";
  title: string;
  message: string;
  created_at: string;
};

type AdminDashboardStats = {
  online_accounts: number;
};

const navigation = [
  { to: "/", label: "Accueil", end: true },
  { to: "/catalogue", label: "Catalogue" },
  { to: "/panier", label: "Panier" },
  { to: "/commandes", label: "Commandes" },
  { to: "/paiement", label: "Paiement" },
  { to: "/compte", label: "Compte" },
  { to: "/annonces", label: "Annonces" },
  { to: "/administration", label: "Administration" },
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isAnnouncement(value: unknown): value is Announcement {
  return isRecord(value)
    && typeof value.id === "string"
    && typeof value.title === "string"
    && typeof value.content === "string"
    && typeof value.created_at === "string";
}

function isAccountAlert(value: unknown): value is AccountAlert {
  return isRecord(value)
    && typeof value.id === "string"
    && value.kind === "account_alert"
    && (value.type === "reservation_accepted" || value.type === "exclusion")
    && typeof value.title === "string"
    && typeof value.message === "string"
    && typeof value.created_at === "string";
}

function isAdminDashboardStats(value: unknown): value is AdminDashboardStats {
  return isRecord(value)
    && typeof value.online_accounts === "number"
    && Number.isSafeInteger(value.online_accounts)
    && value.online_accounts >= 0
    && (!("sales" in value) || isRecord(value.sales));
}

async function responseError(response: Response) {
  try {
    const body = (await response.json()) as { error?: string };
    return body.error ?? `Erreur HTTP ${response.status}`;
  } catch {
    return `Erreur HTTP ${response.status}`;
  }
}

async function consumeEvents(
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal,
  onAlert: (alert: AccountAlert) => void,
) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (!signal.aborted) {
      const { value, done } = await reader.read();
      if (done) return;
      buffer += decoder.decode(value, { stream: true });
      let boundary = buffer.indexOf("\n\n");
      while (boundary !== -1) {
        const frame = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const eventName = frame.split(/\r?\n/).find((line) => line.startsWith("event:"))?.slice(6).trim();
        const data = frame
          .split(/\r?\n/)
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).trimStart())
          .join("\n");
        if (data) {
          const event: unknown = JSON.parse(data);
          if ((eventName === "admin.stats" || eventName === "dashboard_stats")
              && isAdminDashboardStats(event)) {
            window.dispatchEvent(new CustomEvent("wtr:admin-dashboard", { detail: event }));
          } else if (eventName === "message" && isAccountAlert(event)) {
            onAlert(event);
          } else if (eventName === "message" && isAnnouncement(event)) {
            window.dispatchEvent(new CustomEvent("wtr:announcement", { detail: event }));
          }
        }
        boundary = buffer.indexOf("\n\n");
      }
    }
  } finally {
    reader.releaseLock();
  }
}

function waitToReconnect(signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const finish = () => {
      window.clearTimeout(timeout);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const timeout = window.setTimeout(finish, 2000);
    signal.addEventListener("abort", finish, { once: true });
  });
}

function EventNotifications() {
  const [token, setToken] = useState(() => sessionStorage.getItem(accessTokenKey));
  const [alert, setAlert] = useState<AccountAlert | null>(null);
  const [streamError, setStreamError] = useState("");

  useEffect(() => {
    const updateToken = () => setToken(sessionStorage.getItem(accessTokenKey));
    window.addEventListener(authChangedEvent, updateToken);
    return () => window.removeEventListener(authChangedEvent, updateToken);
  }, []);

  useEffect(() => {
    if (!token) {
      setAlert(null);
      setStreamError("");
      return;
    }
    const controller = new AbortController();
    const onAlert = (nextAlert: AccountAlert) => {
      const seenKey = `wtr_seen_alert_${nextAlert.id}`;
      if (sessionStorage.getItem(seenKey) !== null) return;
      sessionStorage.setItem(seenKey, "1");
      setAlert(nextAlert);
    };

    async function connect() {
      while (!controller.signal.aborted) {
        try {
          const response = await fetch("/api/events", {
            headers: { Authorization: `Bearer ${token}` },
            signal: controller.signal,
          });
          if (!response.ok || !response.body) {
            if (response.status === 401) {
              sessionStorage.removeItem(accessTokenKey);
              window.dispatchEvent(new Event(authChangedEvent));
              return;
            }
            throw new Error(await responseError(response));
          }
          setStreamError("");
          await consumeEvents(response.body, controller.signal, onAlert);
          if (!controller.signal.aborted) throw new Error("Le flux d’alertes a été fermé.");
        } catch (cause) {
          if (controller.signal.aborted) return;
          setStreamError(cause instanceof Error ? cause.message : "Connexion au flux d’alertes impossible.");
          await waitToReconnect(controller.signal);
        }
      }
    }

    void connect();
    return () => controller.abort();
  }, [token]);

  useEffect(() => {
    if (!alert) return;
    const timeout = window.setTimeout(() => setAlert(null), 8000);
    return () => window.clearTimeout(timeout);
  }, [alert]);

  return (
    <>
      {streamError && (
        <p className="event-stream-error" role="status">
          Les alertes en temps réel sont temporairement indisponibles : {streamError}
        </p>
      )}
      {alert && (
        <aside className="account-alert" role="alert" aria-live="assertive">
          <div>
            <strong>{alert.title}</strong>
            <p>{alert.message}</p>
          </div>
          <button type="button" aria-label="Fermer l’alerte" onClick={() => setAlert(null)}>
            ×
          </button>
        </aside>
      )}
    </>
  );
}

function HomePage() {
  return (
    <section className="welcome">
      <p className="eyebrow">WTR · Boutique en ligne</p>
      <h1>Bienvenue dans votre boutique.</h1>
      <p>
        La navigation est prête. Choisissez un espace pour découvrir les modules
        actuellement en cours d’intégration.
      </p>
      <NavLink className="primary-link" to="/catalogue">
        Explorer le catalogue
      </NavLink>
    </section>
  );
}

function NotFoundPage() {
  return (
    <section className="welcome">
      <p className="eyebrow">Erreur 404</p>
      <h1>Cette page n’existe pas.</h1>
      <NavLink className="primary-link" to="/">
        Retour à l’accueil
      </NavLink>
    </section>
  );
}

export default function App() {
  return (
    <div className="app-shell">
      <header className="site-header">
        <NavLink className="brand" to="/" aria-label="WTR, accueil">
          <span className="brand-mark">W</span>
          <span>WTR</span>
        </NavLink>
        <nav aria-label="Navigation principale">
          {navigation.map(({ to, label, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) => (isActive ? "nav-link active" : "nav-link")}
            >
              {label}
            </NavLink>
          ))}
        </nav>
      </header>
      <EventNotifications />
      <main>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/catalogue" element={<CatalogModule />} />
          <Route path="/panier" element={<CartModule />} />
          <Route path="/commandes" element={<OrdersModule />} />
          <Route path="/paiement" element={<PaymentsModule />} />
          <Route path="/compte" element={<AuthModule />} />
          <Route path="/annonces" element={<AnnouncementsModule />} />
          <Route path="/administration" element={<AdminModule />} />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </main>
      <footer>WTR · Projet e-commerce</footer>
    </div>
  );
}
