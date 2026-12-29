package http

import (
	"net/http"
)

const rootPage = `<!doctype html>
<html lang="fr">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Flux WTR</title>
  <style>
    body { max-width: 48rem; margin: 2rem auto; padding: 0 1rem; font-family: sans-serif; }
    form { display: grid; gap: .75rem; max-width: 24rem; }
    input, button { box-sizing: border-box; padding: .65rem; }
    #events { padding: 1rem; border: 1px solid #ccc; min-height: 8rem; white-space: pre-wrap; }
  </style>
</head>
<body>
  <h1>Flux en temps réel</h1>
  <form id="login">
    <label>E-mail <input name="email" type="email" required></label>
    <label>Mot de passe <input name="password" type="password" minlength="8" required></label>
    <button type="submit">Se connecter</button>
  </form>
  <p id="status" hidden></p>
  <pre id="events" hidden></pre>
  <script>
    (() => {
      const tokenKey = "wtr_access_token";
      const loginForm = document.getElementById("login");
      const status = document.getElementById("status");
      const events = document.getElementById("events");
      let streamController = null;
      let streamReader = null;

      function showStatus(message) {
        status.textContent = message;
        status.hidden = false;
      }

      async function openStream(token) {
        if (streamController) {
          streamController.abort();
        }
        if (streamReader) {
          try { await streamReader.cancel(); } catch (_) {}
        }

        streamController = new AbortController();
        showStatus("Connexion au flux...");
        try {
          const response = await fetch("/api/events", {
            headers: { "Authorization": "Bearer " + token },
            signal: streamController.signal
          });
          if (!response.ok || !response.body) {
            throw new Error("Flux inaccessible");
          }

          loginForm.hidden = true;
          events.hidden = false;
          events.textContent = "";
          showStatus("Flux connecté");

          streamReader = response.body.getReader();
          const decoder = new TextDecoder();
          let buffer = "";
          while (true) {
            const { value, done } = await streamReader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            let boundary;
            while ((boundary = buffer.indexOf("\n\n")) !== -1) {
              const frame = buffer.slice(0, boundary);
              buffer = buffer.slice(boundary + 2);
              const data = frame.split("\n")
                .filter(line => line.startsWith("data: "))
                .map(line => line.slice(6))
                .join("\n");
              if (data) events.textContent += data + "\n";
            }
          }
          if (!streamController.signal.aborted) showStatus("Flux fermé");
        } catch (error) {
          if (streamController && !streamController.signal.aborted) {
            showStatus(error.message === "Flux inaccessible" ? error.message : "Connexion au flux perdue");
            loginForm.hidden = false;
            sessionStorage.removeItem(tokenKey);
          }
        } finally {
          streamReader = null;
        }
      }

      loginForm.addEventListener("submit", async event => {
        event.preventDefault();
        showStatus("Connexion...");
        const form = new FormData(loginForm);
        try {
          const response = await fetch("/api/auth/login", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              email: form.get("email"),
              password: form.get("password")
            })
          });
          const body = await response.json();
          if (!response.ok) throw new Error(body.error || "Connexion refusée");
          sessionStorage.setItem(tokenKey, body.access_token);
          await openStream(body.access_token);
        } catch (error) {
          showStatus(error.message);
        }
      });

      window.addEventListener("pagehide", () => {
        if (streamController) {
          streamController.abort();
          streamController = null;
        }
      }, { once: true });

      const savedToken = sessionStorage.getItem(tokenKey);
      if (savedToken) openStream(savedToken);
    })();
  </script>
</body>
</html>`

func serveRootPage(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write([]byte(rootPage))
}
