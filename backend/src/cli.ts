import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { randomBytes, randomUUID, pbkdf2Sync } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import { Pool } from "pg";

const apiBase = (process.env.API_URL ?? "http://127.0.0.1:8080").replace(/\/+$/, "");
const tokenContext = new AsyncLocalStorage<{ token: string }>();
const initialToken = process.env.API_TOKEN ?? "";
function currentToken() {
  return tokenContext.getStore()?.token ?? initialToken;
}
function setToken(token: string) {
  const context = tokenContext.getStore();
  if (context) context.token = token;
}

async function api<T>(path: string, method = "GET", value?: unknown): Promise<T> {
  const response = await fetch(`${apiBase}${path}`, {
    method,
    headers: {
      ...(currentToken() ? { Authorization: `Bearer ${currentToken()}` } : {}),
      ...(value === undefined ? {} : { "Content-Type": "application/json" }),
    },
    ...(value === undefined ? {} : { body: JSON.stringify(value) }),
  });
  if (!response.ok) {
    const result = await response.json().catch(() => ({})) as { error?: string };
    throw new Error(result.error ?? `HTTP ${response.status}`);
  }
  return response.status === 204 ? undefined as T : await response.json() as T;
}

type Product = { id: string; business_id: string; name: string; description: string; price_ttc_cents: string | number; stock: number };
type Cart = { items: Array<{ id: string; product_id: string; name: string; quantity: number; stock: number; subtotal_ttc_cents: string | number }>; total_ttc_cents: string | number };
type Order = { business_id: string; status: string; total_ttc_cents: number; customer_email?: string };

function money(cents: number | string) {
  return `${(Number(cents) / 100).toFixed(2)} €`;
}
function writeLine(output: NodeJS.WritableStream, message = "") {
  output.write(`${message}\n`);
}
function showError(error: unknown, output: NodeJS.WritableStream = stdout) {
  writeLine(output, error instanceof Error ? error.message : String(error));
}

async function runClient(
  readline = createInterface({ input: stdin, output: stdout }),
  output: NodeJS.WritableStream = stdout,
  revokeOnExit = true,
) {
  const ask = async (prompt: string) => (await readline.question(prompt)).trim();
  try {
    if (currentToken()) {
      await api("/api/users/me");
      writeLine(output, "Session API active.");
    } else {
      writeLine(output, "\nBoutique WTR");
      writeLine(output, "1. Se connecter  2. Créer un compte  3. Confirmer un compte");
      writeLine(output, "4. Quitter  5. Mot de passe oublié  6. Renvoyer le code");
      const choice = await ask("> ");
      if (choice === "4") return;
      if (choice === "2") {
        const email = await ask("E-mail : ");
        const password = await ask("Mot de passe (8-256 caractères) : ");
        await api("/api/auth/register", "POST", { email, password });
        writeLine(output, "Compte créé. Saisissez le code reçu par e-mail à l’étape de confirmation.");
        const code = await ask("Code : ");
        await api("/api/auth/confirm", "POST", { email, code });
      } else if (choice === "3") {
        const email = await ask("E-mail : ");
        const code = await ask("Code : ");
        await api("/api/auth/confirm", "POST", { email, code });
      } else if (choice === "5") {
        const email = await ask("E-mail : ");
        await api("/api/auth/forgot-password", "POST", { email });
        const code = await ask("Code reçu : ");
        const new_password = await ask("Nouveau mot de passe : ");
        await api("/api/auth/reset-password", "POST", { email, code, new_password });
      } else if (choice === "6") {
        const email = await ask("E-mail : ");
        await api("/api/auth/resend-confirmation", "POST", { email });
        const code = await ask("Code reçu : ");
        await api("/api/auth/confirm", "POST", { email, code });
      }
      const email = await ask("E-mail : ");
      const password = await ask("Mot de passe : ");
      const session = await api<{ access_token: string }>("/api/auth/login", "POST", { email, password });
      setToken(session.access_token);
    }

    for (;;) {
      writeLine(output, "\n1. Catalogue  2. Rechercher  3. Panier  4. Ajouter au panier");
      writeLine(output, "5. Commandes  6. Détail d’une commande  7. Annonces  8. Déconnexion  9. Quitter");
      const choice = await ask("> ");
      try {
        if (choice === "1" || choice === "2") {
          const search = choice === "2" ? `?name=${encodeURIComponent(await ask("Recherche : "))}` : "";
          const result = await api<{ items: Product[] }>(`/api/products${search}`);
          for (const item of result.items) writeLine(output, `${item.business_id} · ${item.name} · ${money(item.price_ttc_cents)} · stock ${item.stock}`);
        } else if (choice === "3") {
          const cart = await api<Cart>("/api/cart");
          for (const item of cart.items) writeLine(output, `${item.id} · ${item.name} × ${item.quantity} · ${money(item.subtotal_ttc_cents)}`);
          writeLine(output, `Total : ${money(cart.total_ttc_cents)}`);
          if (cart.items.length > 0) {
            const action = (await ask("Modifier [m], supprimer [d], payer [p], continuer [Entrée] : ")).toLowerCase();
            if (action === "m") {
              const id = await ask("ID de ligne : ");
              const quantity = Number(await ask("Nouvelle quantité : "));
              await api(`/api/cart/items/${encodeURIComponent(id)}`, "PATCH", { quantity });
              continue;
            } else if (action === "d") {
              const id = await ask("ID de ligne : ");
              await api(`/api/cart/items/${encodeURIComponent(id)}`, "DELETE");
              continue;
            } else if (action !== "p") {
              continue;
            }
          }
          if (cart.items.length > 0 && (await ask("Confirmer le paiement ? (o/N) : ")).toLowerCase() === "o") {
            const preview = await api<{ version: string }>("/api/payments/preview");
            const card_number = await ask("Numéro de carte de test : ");
            const expiry = await ask("Expiration (MM/AA) : ");
            const cvc = await ask("CVC : ");
            const order = await api<Order>("/api/payments", "POST", { version: preview.version, card_number, expiry, cvc });
            writeLine(output, `Commande ${order.business_id} créée (${money(order.total_ttc_cents)}).`);
          }
        } else if (choice === "4") {
          const product_id = await ask("Code/ID produit : ");
          const quantity = Number(await ask("Quantité : "));
          await api("/api/cart/items", "POST", { product_id, quantity });
          writeLine(output, "Produit ajouté au panier.");
        } else if (choice === "5") {
          const orders = await api<Order[]>("/api/orders");
          for (const order of orders) writeLine(output, `${order.business_id} · ${order.status} · ${money(order.total_ttc_cents)}`);
        } else if (choice === "6") {
          const code = await ask("Code commande : ");
          writeLine(output, JSON.stringify(await api(`/api/orders/${encodeURIComponent(code)}`), null, 2));
        } else if (choice === "7") {
          const announcements = await api<{ items: Array<{ title: string; content: string }> }>("/api/announcements");
          for (const item of announcements.items) writeLine(output, `\n${item.title}\n${item.content}`);
        } else if (choice === "8") {
          await api("/api/auth/logout", "POST");
          setToken("");
          writeLine(output, "Déconnecté.");
          return;
        } else if (choice === "9") {
          return;
        }
      } catch (error) {
        showError(error, output);
      }
    }
  } finally {
    if (revokeOnExit && currentToken()) {
      try {
        await api("/api/auth/logout", "POST");
      } catch (error) {
        showError(error, output);
      }
      setToken("");
    }
    readline.close();
  }
}

async function runAdmin(
  readline = createInterface({ input: stdin, output: stdout }),
  output: NodeJS.WritableStream = stdout,
) {
  const ask = async (prompt: string) => (await readline.question(prompt)).trim();
  try {
    if (!currentToken()) {
      const email = await ask("Administrateur e-mail : ");
      const password = await ask("Mot de passe : ");
      const session = await api<{ access_token: string }>("/api/auth/login", "POST", { email, password });
      setToken(session.access_token);
    }
    const profile = await api<{ role: string }>("/api/users/me");
    if (profile.role !== "admin") throw new Error("Accès réservé aux administrateurs.");
    for (;;) {
      writeLine(output, "\nAdministration WTR");
      writeLine(output, "1. Utilisateurs  2. Annonces  3. Publier une annonce  4. Commandes");
      writeLine(output, "5. Changer statut commande  6. Créer commande  7. Créer produit");
      writeLine(output, "8. Créer utilisateur  9. Modifier utilisateur  10. Confirmer utilisateur");
      writeLine(output, "11. Supprimer utilisateur  12. Déconnexion  13. Quitter");
      const choice = await ask("> ");
      try {
        if (choice === "1") {
          const users = await api<Array<{ id: string; email: string; role: string; is_confirmed: boolean }>>("/api/admin/users");
          for (const user of users) writeLine(output, `${user.id} · ${user.email} · ${user.role} · ${user.is_confirmed ? "confirmé" : "à confirmer"}`);
        } else if (choice === "2") {
          const result = await api<{ items: Array<{ title: string; content: string }> }>("/api/announcements");
          for (const item of result.items) writeLine(output, `\n${item.title}\n${item.content}`);
        } else if (choice === "3") {
          const title = await ask("Titre : ");
          const content = await ask("Contenu : ");
          await api("/api/admin/announcements", "POST", { title, content });
          writeLine(output, "Annonce publiée.");
        } else if (choice === "4") {
          const orders = await api<Order[]>("/api/admin/orders");
          for (const order of orders) writeLine(output, `${order.business_id} · ${order.customer_email} · ${order.status} · ${money(order.total_ttc_cents)}`);
        } else if (choice === "5") {
          const code = await ask("Code commande : ");
          const status = await ask("Nouveau statut (paid/shipped/delivered/cancelled) : ");
          const reason = status === "cancelled" ? await ask("Motif : ") : "";
          await api(`/api/admin/orders/${encodeURIComponent(code)}/status`, "PATCH", { status, reason });
          writeLine(output, "Statut modifié.");
        } else if (choice === "6") {
          const customer_email = await ask("E-mail du client : ");
          const code = await ask("Code produit : ");
          const quantity = Number(await ask("Quantité : "));
          const order = await api<Order>("/api/admin/orders", "POST", {
            customer_email,
            items: [{ product_code: code, quantity }],
          });
          writeLine(output, `Commande ${order.business_id} créée.`);
        } else if (choice === "7") {
          const categories = await api<{ items: Array<{ id: string; name: string }> }>("/api/categories");
          for (const category of categories.items) writeLine(output, `${category.id} · ${category.name}`);
          const category_id = await ask("ID catégorie : ");
          const name = await ask("Nom du produit : ");
          const description = await ask("Description : ");
          const price_ht_cents = Number(await ask("Prix HT en centimes : "));
          const vat_rate_basis_points = Number(await ask("TVA en points de base : "));
          const stock = Number(await ask("Stock : "));
          const product = await api<Product>("/api/admin/products", "POST", {
            category_id, name, description, price_ht_cents, vat_rate_basis_points, stock,
          });
          writeLine(output, `Produit ${product.business_id} créé.`);
        } else if (choice === "8") {
          const email = await ask("E-mail : ");
          const password = await ask("Mot de passe initial : ");
          const role = await ask("Rôle (customer/admin) : ");
          const is_confirmed = (await ask("Compte déjà confirmé ? (o/N) : ")).toLowerCase() === "o";
          const user = await api<{ id: string; email: string }>("/api/admin/users", "POST", { email, password, role, is_confirmed });
          writeLine(output, `Utilisateur ${user.email} créé (${user.id}).`);
        } else if (choice === "9") {
          const id = await ask("ID utilisateur : ");
          const user = await api<{ email: string; role: string; is_confirmed: boolean }>(`/api/admin/users/${encodeURIComponent(id)}`);
          const email = (await ask(`E-mail [${user.email}] : `)) || user.email;
          const role = (await ask(`Rôle [${user.role}] : `)) || user.role;
          const confirmedInput = await ask(`Confirmé (${user.is_confirmed ? "o" : "n"}) : `);
          const is_confirmed = confirmedInput ? confirmedInput.toLowerCase() === "o" : user.is_confirmed;
          await api(`/api/admin/users/${encodeURIComponent(id)}`, "PATCH", { email, role, is_confirmed });
          writeLine(output, "Utilisateur modifié.");
        } else if (choice === "10") {
          const id = await ask("ID utilisateur : ");
          await api(`/api/admin/users/${encodeURIComponent(id)}/confirm`, "POST");
          writeLine(output, "Compte confirmé.");
        } else if (choice === "11") {
          const id = await ask("ID utilisateur : ");
          if ((await ask("Désactiver ce compte ? (o/N) : ")).toLowerCase() === "o") {
            await api(`/api/admin/users/${encodeURIComponent(id)}`, "DELETE");
            writeLine(output, "Compte désactivé.");
          }
        } else if (choice === "12") {
          await api("/api/auth/logout", "POST");
          setToken("");
          return;
        } else if (choice === "13") {
          return;
        }
      } catch (error) {
        showError(error, output);
      }
    }
  } finally {
    if (currentToken()) {
      try {
        await api("/api/auth/logout", "POST");
      } catch (error) {
        showError(error, output);
      }
      setToken("");
    }
    readline.close();
  }
}

async function initAdmin() {
  const readline = createInterface({ input: stdin, output: stdout });
  try {
    const email = (await readline.question("Adresse e-mail du premier administrateur : ")).trim().toLowerCase();
    if (email.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new Error("adresse e-mail invalide");
    }
    const password = await readline.question("Mot de passe (8 à 256 octets) : ");
    const confirmation = await readline.question("Confirmer le mot de passe : ");
    if (password !== confirmation) throw new Error("les mots de passe ne correspondent pas");
    if (Buffer.byteLength(password, "utf8") < 8 || Buffer.byteLength(password, "utf8") > 256) {
      throw new Error("le mot de passe doit contenir entre 8 et 256 octets");
    }
    const database = new Pool({
      host: process.env.POSTGRES_HOST ?? "127.0.0.1",
      port: Number(process.env.POSTGRES_PORT ?? 5432),
      database: process.env.POSTGRES_DB ?? "ecommerce",
      user: process.env.POSTGRES_USER ?? "ecommerce",
      password: process.env.POSTGRES_PASSWORD ?? "dev_password_change_me",
    });
    try {
      const id = randomUUID();
      const business = `USR-${randomBytes(5).toString("hex").toUpperCase()}`;
      const salt = randomBytes(16);
      const key = pbkdf2Sync(password, salt, 600_000, 32, "sha256");
      const encoded = `pbkdf2_sha256$600000$${salt.toString("base64").replace(/=+$/, "")}$${key.toString("base64").replace(/=+$/, "")}`;
      await database.query(
        "INSERT INTO users (id, business_id, email, password_hash, role, is_confirmed) VALUES ($1, $2, $3, $4, 'admin', true)",
        [id, business, email, encoded],
      );
      writeLine(stdout, "Compte administrateur créé.");
    } finally {
      await database.end();
    }
  } finally {
    readline.close();
  }
}

export async function runClientSession(input: NodeJS.ReadableStream, output: NodeJS.WritableStream, token?: string) {
  return tokenContext.run({ token: token ?? "" }, async () => {
    const readline = createInterface({ input, output });
    try {
      await runClient(readline, output, false);
    } finally {
      readline.close();
    }
  });
}

export async function runAdminSession(input: NodeJS.ReadableStream, output: NodeJS.WritableStream) {
  return tokenContext.run({ token: "" }, async () => {
    const readline = createInterface({ input, output });
    try {
      await runAdmin(readline, output);
    } finally {
      readline.close();
    }
  });
}

const command = process.argv[2];
if (command === "client") void tokenContext.run({ token: initialToken }, () => runClient()).catch((error: unknown) => { showError(error); process.exitCode = 1; });
else if (command === "admin") void tokenContext.run({ token: initialToken }, () => runAdmin()).catch((error: unknown) => { showError(error); process.exitCode = 1; });
else if (command === "init-admin") void initAdmin();
else {
  console.error("Usage : npm run client | admin | init-admin");
  process.exitCode = 1;
}
