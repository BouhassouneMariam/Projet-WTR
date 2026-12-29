import { useEffect, useState } from "react";
import type { FormEvent } from "react";

type Account = {
  role: string;
};

type Announcement = {
  id: string;
  title: string;
  content: string;
  created_at: string;
};

const tokenKey = "wtr_access_token";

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
  onAnnouncement: (item: Announcement) => void,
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
        const lines = frame.split(/\r?\n/);
        const eventName = lines.find((line) => line.startsWith("event:"))?.slice(6).trim();
        const data = lines
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).trimStart())
          .join("\n");
        if (eventName === "message" && data) {
          const item = JSON.parse(data) as Announcement;
          if (item.id) onAnnouncement(item);
        }
        boundary = buffer.indexOf("\n\n");
      }
    }
  } finally {
    reader.releaseLock();
  }
}

type AnnouncementsModuleProps = {
  adminMode?: boolean;
};

export default function AnnouncementsModule({ adminMode = false }: AnnouncementsModuleProps) {
  const [token, setToken] = useState(() => sessionStorage.getItem(tokenKey));
  const [account, setAccount] = useState<Account | null>(null);
  const [items, setItems] = useState<Announcement[]>([]);
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (!token) {
      setAccount(null);
      setItems([]);
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    let active = true;
    const headers = { Authorization: `Bearer ${token}` };
    const addAnnouncement = (item: Announcement) => {
      setItems((current) =>
        [item, ...current.filter((existing) => existing.id !== item.id)]
          .sort((left, right) => Date.parse(right.created_at) - Date.parse(left.created_at))
          .slice(0, 20),
      );
    };

    async function openFeed() {
      setLoading(true);
      setError("");
      setStatus("Connexion au fil d’annonces…");
      try {
        const profileResponse = await fetch("/api/users/me", {
          headers,
          signal: controller.signal,
        });
        if (!profileResponse.ok) {
          if (profileResponse.status === 401) {
            sessionStorage.removeItem(tokenKey);
            setToken(null);
          }
          throw new Error(await responseError(profileResponse));
        }
        const profile = (await profileResponse.json()) as Account;
        if (active) setAccount(profile);

        const streamResponse = await fetch("/api/events", {
          headers,
          signal: controller.signal,
        });
        if (!streamResponse.ok || !streamResponse.body) {
          throw new Error(await responseError(streamResponse));
        }
        if (active) setStatus("Fil en direct");
        void consumeEvents(streamResponse.body, controller.signal, addAnnouncement)
          .then(() => {
            if (active && !controller.signal.aborted) {
              setStatus("Connexion au fil en direct interrompue.");
              setError("Le flux d’annonces a été fermé.");
            }
          })
          .catch((cause: unknown) => {
            if (active && !controller.signal.aborted) {
              setStatus("Connexion au fil en direct interrompue.");
              setError(cause instanceof Error ? cause.message : "Erreur de lecture du flux.");
            }
          });

        const announcementsResponse = await fetch("/api/announcements", {
          headers,
          signal: controller.signal,
        });
        if (!announcementsResponse.ok) {
          throw new Error(await responseError(announcementsResponse));
        }
        const result = (await announcementsResponse.json()) as { items: Announcement[] };
        if (active) {
          setItems((current) => {
            const byID = new Map(result.items.map((item) => [item.id, item]));
            for (const item of current) byID.set(item.id, item);
            return [...byID.values()]
              .sort((left, right) => Date.parse(right.created_at) - Date.parse(left.created_at))
              .slice(0, 20);
          });
          setLoading(false);
        }
      } catch (cause) {
        if (!active || controller.signal.aborted) return;
        setLoading(false);
        setError(cause instanceof Error ? cause.message : "Impossible de charger les annonces.");
        setStatus("Fil indisponible");
        controller.abort();
      }
    }

    void openFeed();
    return () => {
      active = false;
      controller.abort();
    };
  }, [token]);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setStatus("Connexion…");
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      if (!response.ok) throw new Error(await responseError(response));
      const result = (await response.json()) as { access_token: string };
      sessionStorage.setItem(tokenKey, result.access_token);
      setToken(result.access_token);
      setPassword("");
    } catch (cause) {
      setStatus("");
      setError(cause instanceof Error ? cause.message : "Connexion impossible.");
    }
  }

  async function publishAnnouncement(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token) return;
    setSending(true);
    setError("");
    try {
      const response = await fetch("/api/admin/announcements", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ title, content }),
      });
      if (!response.ok) throw new Error(await responseError(response));
      const item = (await response.json()) as Announcement;
      setItems((current) =>
        [item, ...current.filter((existing) => existing.id !== item.id)]
          .sort((left, right) => Date.parse(right.created_at) - Date.parse(left.created_at))
          .slice(0, 20),
      );
      setTitle("");
      setContent("");
      setStatus("Annonce publiée et diffusée.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Publication impossible.");
      if (cause instanceof Error && cause.message.includes("reload announcements")) {
        setStatus("L’annonce a été enregistrée. Actualisez le fil pour la retrouver.");
      }
    } finally {
      setSending(false);
    }
  }

  async function signOut() {
    let logoutError = "";
    if (token) {
      try {
        const response = await fetch("/api/auth/logout", {
          method: "POST",
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!response.ok) logoutError = await responseError(response);
      } catch (cause) {
        logoutError = cause instanceof Error ? cause.message : "Déconnexion impossible.";
      }
    }
    sessionStorage.removeItem(tokenKey);
    setToken(null);
    setStatus("");
    setError(logoutError);
  }

  return (
    <section className="announcements-page">
      <div className="announcements-heading">
        <div>
          <p className="eyebrow">WTR · Actualités</p>
          <h1>{adminMode ? "Gestion des annonces" : "Fil d’annonces"}</h1>
          <p>
            {adminMode
              ? "Publiez les informations destinées aux utilisateurs de la boutique."
              : "Les dernières informations de la boutique, mises à jour en direct."}
          </p>
        </div>
        {token && (
          <button className="secondary-button" type="button" onClick={signOut}>
            Se déconnecter
          </button>
        )}
      </div>

      {!token ? (
        <form className="announcement-login" onSubmit={signIn}>
          <h2>{adminMode ? "Connectez-vous pour gérer les annonces" : "Connectez-vous pour accéder au fil"}</h2>
          <label>
            Adresse e-mail
            <input
              autoComplete="email"
              required
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </label>
          <label>
            Mot de passe
            <input
              autoComplete="current-password"
              required
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </label>
          <button className="primary-button" type="submit">Se connecter</button>
        </form>
      ) : (
        <>
          <p className="announcement-status" role="status">
            {loading ? "Chargement des dernières annonces…" : status}
          </p>
          {adminMode && account?.role === "admin" && (
            <form className="announcement-composer" onSubmit={publishAnnouncement}>
              <h2>Publier une annonce</h2>
              <label>
                Titre
                <input
                  maxLength={120}
                  required
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                />
              </label>
              <label>
                Message
                <textarea
                  maxLength={5000}
                  required
                  rows={4}
                  value={content}
                  onChange={(event) => setContent(event.target.value)}
                />
              </label>
              <button className="primary-button" disabled={sending} type="submit">
                {sending ? "Publication…" : "Publier et diffuser"}
              </button>
            </form>
          )}
          {adminMode && account && account.role !== "admin" && (
            <p className="announcement-error" role="alert">L’accès à la gestion des annonces est réservé aux administrateurs.</p>
          )}
          <div className="announcement-feed" aria-live="polite">
            {items.length === 0 && !loading ? (
              <p className="announcement-empty">Aucune annonce pour le moment.</p>
            ) : (
              items.map((item) => (
                <article className="announcement-card" key={item.id}>
                  <time dateTime={item.created_at}>
                    {new Intl.DateTimeFormat("fr-FR", {
                      dateStyle: "medium",
                      timeStyle: "short",
                    }).format(new Date(item.created_at))}
                  </time>
                  <h2>{item.title}</h2>
                  <p>{item.content}</p>
                </article>
              ))
            )}
          </div>
        </>
      )}
      {error && <p className="announcement-error" role="alert">{error}</p>}
    </section>
  );
}
