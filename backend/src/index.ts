import { createHash, randomBytes, randomInt } from "node:crypto";
import { createServer } from "node:http";
import express, { type NextFunction, type Request, type Response } from "express";
import nodemailer from "nodemailer";
import { Pool, type PoolClient, type QueryResultRow } from "pg";
import {
  addEventSubscriber,
  closeEventSubscribersForUser,
  getDashboardStats,
  notifyReservationAccepted,
  publishAnnouncement,
} from "./event-stream.js";
import { hashPassword, verifyPassword } from "./security.js";
export const pool = new Pool({
  host: process.env.POSTGRES_HOST ?? "127.0.0.1",
  port: Number(process.env.POSTGRES_PORT ?? 5432),
  database: process.env.POSTGRES_DB ?? "ecommerce",
  user: process.env.POSTGRES_USER ?? "ecommerce",
  password: process.env.POSTGRES_PASSWORD ?? "dev_password_change_me",
  ssl: process.env.POSTGRES_SSLMODE === "disable" || !process.env.POSTGRES_SSLMODE
    ? undefined
    : { rejectUnauthorized: process.env.POSTGRES_SSLMODE === "verify-full" },
});

type User = {
  id: string;
  business_id: string;
  email: string;
  role: string;
  is_confirmed: boolean;
  is_deleted: boolean;
};
type AuthRequest = Request & { account?: User; accessToken?: string };
type Json = Record<string, unknown>;

class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "1mb" }));

const mailer = nodemailer.createTransport({
  host: process.env.SMTP_HOST ?? "localhost",
  port: Number(process.env.SMTP_PORT ?? 1025),
  secure: process.env.SMTP_SECURE === "true",
  ...(process.env.SMTP_USERNAME
    ? { auth: { user: process.env.SMTP_USERNAME, pass: process.env.SMTP_PASSWORD ?? "" } }
    : {}),
});

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const newCode = () => randomInt(0, 1_000_000).toString().padStart(6, "0");
const businessId = () => randomBytes(5).toString("hex").toUpperCase();
function centsTtc(ht: number | string | bigint, vat: number) {
  const gross = (BigInt(ht) * BigInt(10_000 + vat) + 5_000n) / 10_000n;
  if (gross > BigInt(Number.MAX_SAFE_INTEGER)) throw new HttpError(422, "amount exceeds the supported range");
  return Number(gross);
}
function centsNumber(value: number | string | bigint) {
  const amount = Number(value);
  if (!Number.isSafeInteger(amount) || amount < 0) throw new HttpError(500, "stored amount exceeds the supported range");
  return amount;
}
const cleanEmail = (email: unknown) => {
  if (typeof email !== "string") throw new HttpError(400, "invalid email address");
  const normalized = email.trim().toLowerCase();
  if (normalized.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
    throw new HttpError(400, "invalid email address");
  }
  return normalized;
};
const passwordValue = (value: unknown) => {
  if (typeof value !== "string" || Buffer.byteLength(value, "utf8") < 8 || Buffer.byteLength(value, "utf8") > 256) {
    throw new HttpError(400, "password must be between 8 and 256 bytes");
  }
  return value;
};

function body(request: Request): Json {
  if (!request.body || typeof request.body !== "object" || Array.isArray(request.body)) {
    throw new HttpError(400, "invalid request body");
  }
  return request.body as Json;
}
function text(value: unknown, name: string, max = 500) {
  if (typeof value !== "string" || value.trim().length === 0 || value.trim().length > max) {
    throw new HttpError(400, `invalid ${name}`);
  }
  return value.trim();
}
function numberValue(value: unknown, name: string, min = 0, max = Number.MAX_SAFE_INTEGER) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new HttpError(400, `invalid ${name}`);
  }
  return value;
}
function userDto(user: User) {
  return {
    id: user.id,
    business_id: user.business_id,
    email: user.email,
    role: user.role,
    is_confirmed: user.is_confirmed,
  };
}
async function sendCode(email: string, code: string, reset = false) {
  const from = process.env.SMTP_FROM ?? "noreply@localhost";
  await mailer.sendMail({
    from,
    to: email,
    subject: reset ? "Réinitialisation du mot de passe" : "Confirmation de votre compte WTR",
    text: reset
      ? `Votre code de réinitialisation : ${code}. Il expire dans 15 minutes.`
      : `Votre code de confirmation : ${code}. Il expire dans 15 minutes.`,
  });
}
async function createCode(userId: string, purpose: "confirmation" | "password_reset", email: string) {
  const code = newCode();
  await pool.query(
    `UPDATE auth_tokens SET used_at = now()
     WHERE user_id = $1 AND purpose = $2 AND used_at IS NULL`,
    [userId, purpose],
  );
  await pool.query(
    `INSERT INTO auth_tokens (user_id, token_hash, purpose, expires_at)
     VALUES ($1, $2, $3, now() + interval '15 minutes')`,
    [userId, hash(code), purpose],
  );
  await sendCode(email, code, purpose === "password_reset");
}
function bearer(request: AuthRequest) {
  const value = request.get("authorization");
  const match = value?.match(/^Bearer\s+(\S+)$/i);
  if (!match) throw new HttpError(401, "authentication required");
  return match[1]!;
}
async function authenticate(request: AuthRequest, _response: Response, next: NextFunction) {
  try {
    const token = bearer(request);
    const result = await pool.query<User & QueryResultRow>(
      `SELECT u.id, u.business_id, u.email, u.role, u.is_confirmed, u.is_deleted
       FROM auth_tokens t JOIN users u ON u.id = t.user_id
       WHERE t.token_hash = $1 AND t.purpose = 'access' AND t.used_at IS NULL
         AND t.expires_at > now() AND u.is_deleted = false`,
      [hash(token)],
    );
    if (!result.rows[0]) throw new HttpError(401, "invalid or expired access token");
    request.account = result.rows[0];
    request.accessToken = token;
    next();
  } catch (error) {
    next(error);
  }
}
function admin(request: AuthRequest, _response: Response, next: NextFunction) {
  if (request.account?.role !== "admin") return next(new HttpError(403, "administrator access required"));
  next();
}
const authenticated = [authenticate] as const;
const adminOnly = [authenticate, admin] as const;

app.get("/health", (_request, response) => response.type("text/plain").send("ok\n"));
app.get("/", (_request, response) => response.json({ name: "WTR API", status: "ok" }));

app.post("/api/auth/register", async (request, response) => {
  const input = body(request);
  const email = cleanEmail(input.email);
  const password = passwordValue(input.password);
  const result = await pool.query<User & QueryResultRow>(
    `INSERT INTO users (business_id, email, password_hash)
     VALUES ($1, $2, $3)
     RETURNING id, business_id, email, role, is_confirmed, is_deleted`,
    [businessId(), email, await hashPassword(password)],
  );
  const user = result.rows[0]!;
  await createCode(user.id, "confirmation", user.email);
  response.status(201).json(userDto(user));
});

app.post("/api/auth/login", async (request, response) => {
  const input = body(request);
  const email = cleanEmail(input.email);
  if (typeof input.password !== "string" || Buffer.byteLength(input.password, "utf8") > 256) {
    throw new HttpError(401, "invalid email or password");
  }
  const result = await pool.query<User & QueryResultRow & { password_hash: string }>(
    `SELECT id, business_id, email, role, is_confirmed, is_deleted, password_hash
     FROM users WHERE lower(email) = $1 AND is_deleted = false`,
    [email],
  );
  const user = result.rows[0];
  if (!user || !(await verifyPassword(user.password_hash, input.password))) {
    throw new HttpError(401, "invalid email or password");
  }
  if (!user.is_confirmed) throw new HttpError(403, "account is not confirmed");
  const token = randomBytes(32).toString("base64url");
  await pool.query(
    `INSERT INTO auth_tokens (user_id, token_hash, purpose, expires_at)
     VALUES ($1, $2, 'access', now() + interval '24 hours')`,
    [user.id, hash(token)],
  );
  response.json({ user: userDto(user), access_token: token, token_type: "Bearer" });
});

app.post("/api/auth/confirm", async (request, response) => {
  const input = body(request);
  const code = text(input.code, "confirmation code", 6);
  if (!/^\d{6}$/.test(code)) throw new HttpError(400, "invalid or expired confirmation code");
  const email = input.email ? cleanEmail(input.email) : null;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const token = await client.query<{ id: string; user_id: string; email: string; is_confirmed: boolean }>(
      `SELECT t.id, u.id AS user_id, u.email, u.is_confirmed
       FROM auth_tokens t JOIN users u ON u.id = t.user_id
       WHERE t.token_hash = $1 AND t.purpose = 'confirmation'
         AND t.used_at IS NULL AND t.expires_at > now()
       FOR UPDATE OF t, u`,
      [hash(code)],
    );
    const row = token.rows[0];
    if (!row || (email && row.email !== email)) throw new HttpError(400, "invalid or expired confirmation code");
    if (row.is_confirmed) throw new HttpError(409, "account is already confirmed");
    await client.query("UPDATE users SET is_confirmed = true WHERE id = $1", [row.user_id]);
    await client.query("UPDATE auth_tokens SET used_at = now() WHERE id = $1", [row.id]);
    await client.query("COMMIT");
    const result = await client.query<User & QueryResultRow>("SELECT id, business_id, email, role, is_confirmed, is_deleted FROM users WHERE id = $1", [row.user_id]);
    response.json(userDto(result.rows[0]!));
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
});

app.post("/api/auth/resend-confirmation", async (request, response) => {
  const email = cleanEmail(body(request).email);
  const result = await pool.query<User & QueryResultRow>(
    "SELECT id, business_id, email, role, is_confirmed, is_deleted FROM users WHERE lower(email) = $1 AND is_deleted = false",
    [email],
  );
  if (!result.rows[0]) throw new HttpError(401, "invalid email or password");
  if (result.rows[0].is_confirmed) throw new HttpError(409, "account is already confirmed");
  await createCode(result.rows[0].id, "confirmation", email);
  response.status(204).end();
});

app.post("/api/auth/forgot-password", async (request, response) => {
  const email = cleanEmail(body(request).email);
  const result = await pool.query<{ id: string; email: string }>(
    "SELECT id, email FROM users WHERE lower(email) = $1 AND is_deleted = false",
    [email],
  );
  if (result.rows[0]) await createCode(result.rows[0].id, "password_reset", email);
  response.status(204).end();
});

app.post("/api/auth/reset-password", async (request, response) => {
  const input = body(request);
  const email = cleanEmail(input.email);
  const code = text(input.code, "reset code", 6);
  const password = passwordValue(input.new_password ?? input.password);
  if (!/^\d{6}$/.test(code)) throw new HttpError(400, "invalid or expired password reset code");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const token = await client.query<{ id: string; user_id: string; email: string }>(
      `SELECT t.id, u.id AS user_id, u.email
       FROM auth_tokens t JOIN users u ON u.id = t.user_id
       WHERE t.token_hash = $1 AND t.purpose = 'password_reset'
         AND t.used_at IS NULL AND t.expires_at > now()
       FOR UPDATE OF t, u`,
      [hash(code)],
    );
    const row = token.rows[0];
    if (!row || row.email !== email) throw new HttpError(400, "invalid or expired password reset code");
    await client.query("UPDATE users SET password_hash = $1 WHERE id = $2", [await hashPassword(password), row.user_id]);
    await client.query("UPDATE auth_tokens SET used_at = now() WHERE user_id = $1 AND purpose IN ('access', 'password_reset') AND used_at IS NULL", [row.user_id]);
    await client.query("COMMIT");
    const result = await client.query<User & QueryResultRow>("SELECT id, business_id, email, role, is_confirmed, is_deleted FROM users WHERE id = $1", [row.user_id]);
    response.json(userDto(result.rows[0]!));
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
});

app.post("/api/auth/logout", ...authenticated, async (request: AuthRequest, response) => {
  await pool.query("UPDATE auth_tokens SET used_at = now() WHERE token_hash = $1 AND purpose = 'access' AND used_at IS NULL", [hash(request.accessToken!)]);
  response.status(204).end();
});
app.get("/api/users/me", ...authenticated, (request: AuthRequest, response) => response.json(userDto(request.account!)));

app.get("/api/events", ...authenticated, (request: AuthRequest, response) => {
  response.status(200).set({
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  response.write("event: ready\ndata: {}\n\n");
  addEventSubscriber(response, request.account!.id, request.account!.role === "admin");
  const keepalive = setInterval(() => {
    if (!response.destroyed) response.write(": keepalive\n\n");
  }, 20_000);
  response.on("close", () => {
    clearInterval(keepalive);
  });
});

app.get("/api/categories", async (_request, response) => {
  const result = await pool.query("SELECT id, name, description FROM categories ORDER BY name");
  response.json({ items: result.rows });
});
app.get("/api/products", async (request, response) => {
  const allowed = new Set(["name", "description", "category_id", "min_price_ht_cents", "max_price_ht_cents", "min_price_ttc_cents", "max_price_ttc_cents"]);
  if (Object.keys(request.query).some((key) => !allowed.has(key) || Array.isArray(request.query[key]))) throw new HttpError(400, "invalid product filter");
  const params: unknown[] = [];
  const filters: string[] = ["p.is_active = true"];
  const add = (value: unknown) => { params.push(value); return `$${params.length}`; };
  for (const key of ["name", "description"] as const) {
    const value = request.query[key];
    if (typeof value === "string" && value) filters.push(`p.${key} ILIKE ${add(`%${value}%`)}`);
  }
  if (typeof request.query.category_id === "string") filters.push(`p.category_id = ${add(request.query.category_id)}`);
  const htMin = request.query.min_price_ht_cents;
  const htMax = request.query.max_price_ht_cents;
  const ttcMin = request.query.min_price_ttc_cents;
  const ttcMax = request.query.max_price_ttc_cents;
  const boundValues = [htMin, htMax, ttcMin, ttcMax];
  const bounds = boundValues.map((value) => typeof value === "string" && /^\d+$/.test(value) ? BigInt(value) : null);
  if (bounds.some((value, index) => boundValues[index] !== undefined && value === null)) {
    throw new HttpError(400, "invalid product filter");
  }
  if ((bounds[0] !== null && bounds[1] !== null && bounds[0]! > bounds[1]!)
      || (bounds[2] !== null && bounds[3] !== null && bounds[2]! > bounds[3]!)) {
    throw new HttpError(400, "invalid product filter");
  }
  for (const [value, operator, expression] of [
    [htMin, ">=", "p.price_ht_cents"], [htMax, "<=", "p.price_ht_cents"],
    [ttcMin, ">=", "round(p.price_ht_cents::numeric * (10000 + p.vat_rate_basis_points) / 10000)"],
    [ttcMax, "<=", "round(p.price_ht_cents::numeric * (10000 + p.vat_rate_basis_points) / 10000)"],
  ] as const) {
    if (typeof value === "string") {
      if (!/^\d+$/.test(value)) throw new HttpError(400, "invalid product filter");
      filters.push(`${expression} ${operator} ${add(value)}`);
    }
  }
  const result = await pool.query(
    `SELECT p.id, p.business_id, p.category_id, p.name, p.description, p.price_ht_cents,
       p.vat_rate_basis_points, round(p.price_ht_cents::numeric * (10000 + p.vat_rate_basis_points) / 10000)::bigint AS price_ttc_cents,
       p.stock, p.is_active
     FROM products p WHERE ${filters.join(" AND ")} ORDER BY p.name`,
    params,
  );
  response.json({ items: result.rows.map((product) => ({
    ...product,
    price_ht_cents: centsNumber(product.price_ht_cents),
    price_ttc_cents: centsNumber(product.price_ttc_cents),
  })) });
});
app.get("/api/products/:id", async (request, response) => {
  const result = await pool.query(
    `SELECT p.id, p.business_id, p.category_id, p.name, p.description, p.price_ht_cents,
       p.vat_rate_basis_points, round(p.price_ht_cents::numeric * (10000 + p.vat_rate_basis_points) / 10000)::bigint AS price_ttc_cents,
       p.stock, p.is_active
     FROM products p WHERE (p.id::text = $1 OR p.business_id = $1) AND p.is_active = true`,
    [request.params.id],
  );
  if (!result.rows[0]) throw new HttpError(404, "product not found");
  const product = result.rows[0];
  response.json({
    ...product,
    price_ht_cents: centsNumber(product.price_ht_cents),
    price_ttc_cents: centsNumber(product.price_ttc_cents),
  });
});
app.post("/api/admin/products", ...adminOnly, async (request: AuthRequest, response) => {
  const input = body(request);
  const result = await pool.query(
    `INSERT INTO products (business_id, category_id, name, description, price_ht_cents, vat_rate_basis_points, stock)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING id, business_id, category_id, name, description, price_ht_cents, vat_rate_basis_points, stock, is_active`,
    [
      businessId(), text(input.category_id, "category_id", 64), text(input.name, "name", 200),
      typeof input.description === "string" ? input.description : "",
      numberValue(input.price_ht_cents, "price_ht_cents"), numberValue(input.vat_rate_basis_points, "vat_rate_basis_points"),
      numberValue(input.stock, "stock"),
    ],
  );
  const product = result.rows[0]!;
  response.status(201).json({
    ...product,
    price_ht_cents: centsNumber(product.price_ht_cents),
    price_ttc_cents: centsTtc(product.price_ht_cents, product.vat_rate_basis_points),
  });
});

async function getCart(userId: string, connection: Pool | PoolClient = pool) {
  const cart = await connection.query<{ id: string; business_id: string; updated_at: Date }>(
    `INSERT INTO carts (business_id, user_id) VALUES ($1, $2)
     ON CONFLICT (user_id) DO UPDATE SET updated_at = carts.updated_at
     RETURNING id, business_id, updated_at`,
    [businessId(), userId],
  );
  const row = cart.rows[0]!;
  const items = await connection.query(
    `SELECT ci.id, p.id AS product_id, p.business_id AS product_business_id, p.name, ci.quantity,
       p.price_ht_cents AS unit_price_ht_cents, p.vat_rate_basis_points, p.stock, p.is_active,
       round(p.price_ht_cents::numeric * (10000 + p.vat_rate_basis_points) / 10000)::bigint AS unit_price_ttc_cents,
       round(p.price_ht_cents::numeric * (10000 + p.vat_rate_basis_points) / 10000)::bigint * ci.quantity AS subtotal_ttc_cents
     FROM cart_items ci JOIN products p ON p.id = ci.product_id
     WHERE ci.cart_id = $1 ORDER BY p.name`,
    [row.id],
  );
  const mappedItems = items.rows.map((item) => ({
    ...item,
    unit_price_ht_cents: centsNumber(item.unit_price_ht_cents),
    unit_price_ttc_cents: centsNumber(item.unit_price_ttc_cents),
    subtotal_ttc_cents: centsNumber(item.subtotal_ttc_cents),
  }));
  const total = mappedItems.reduce((sum, item) => sum + item.subtotal_ttc_cents, 0);
  if (!Number.isSafeInteger(total)) throw new HttpError(409, "cart total exceeds the supported range");
  const version = hash(`${row.id}:${row.updated_at.toISOString()}:${items.rows.map((item) => `${item.id}:${item.quantity}`).join(",")}`);
  return { row, items: mappedItems, total, version };
}
app.get("/api/cart", ...authenticated, async (request: AuthRequest, response) => {
  const cart = await getCart(request.account!.id);
  response.json({ id: cart.row.id, business_id: cart.row.business_id, items: cart.items, total_ttc_cents: cart.total });
});
app.post("/api/cart/items", ...authenticated, async (request: AuthRequest, response) => {
  const input = body(request);
  const productId = text(input.product_id, "product_id", 64);
  const quantity = numberValue(input.quantity, "quantity", 1, 1000);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const product = await client.query<{ id: string; stock: number; is_active: boolean }>(
      "SELECT id, stock, is_active FROM products WHERE (id::text = $1 OR business_id = $1) FOR UPDATE",
      [productId],
    );
    if (!product.rows[0]) throw new HttpError(404, "product not found");
    if (!product.rows[0].is_active) throw new HttpError(409, "product is unavailable");
    const cart = await getCart(request.account!.id, client);
    const current = await client.query<{ quantity: number }>("SELECT quantity FROM cart_items WHERE cart_id = $1 AND product_id = $2", [cart.row.id, product.rows[0].id]);
    if ((current.rows[0]?.quantity ?? 0) + quantity > product.rows[0].stock) throw new HttpError(409, "requested quantity exceeds available stock");
    await client.query(
      `INSERT INTO cart_items (business_id, cart_id, product_id, quantity) VALUES ($1, $2, $3, $4)
       ON CONFLICT (cart_id, product_id) DO UPDATE SET quantity = cart_items.quantity + EXCLUDED.quantity`,
      [businessId(), cart.row.id, product.rows[0].id, quantity],
    );
    await client.query("UPDATE carts SET updated_at = now() WHERE id = $1", [cart.row.id]);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
  const cart = await getCart(request.account!.id);
  response.json({ id: cart.row.id, business_id: cart.row.business_id, items: cart.items, total_ttc_cents: cart.total });
});
app.patch("/api/cart/items/:id", ...authenticated, async (request: AuthRequest, response) => {
  const quantity = numberValue(body(request).quantity, "quantity", 1, 1000);
  const cart = await getCart(request.account!.id);
  const result = await pool.query(
    `UPDATE cart_items ci SET quantity = $1 FROM products p
     WHERE ci.id::text = $2 AND ci.cart_id = $3 AND p.id = ci.product_id AND p.is_active AND p.stock >= $1
     RETURNING ci.id`,
    [quantity, request.params.id, cart.row.id],
  );
  if (!result.rowCount) throw new HttpError(409, "cart item not found or quantity exceeds available stock");
  await pool.query("UPDATE carts SET updated_at = now() WHERE id = $1", [cart.row.id]);
  const updated = await getCart(request.account!.id);
  response.json({ id: updated.row.id, business_id: updated.row.business_id, items: updated.items, total_ttc_cents: updated.total });
});
app.delete("/api/cart/items/:id", ...authenticated, async (request: AuthRequest, response) => {
  const cart = await getCart(request.account!.id);
  const result = await pool.query("DELETE FROM cart_items WHERE id::text = $1 AND cart_id = $2", [request.params.id, cart.row.id]);
  if (!result.rowCount) throw new HttpError(404, "cart item not found");
  await pool.query("UPDATE carts SET updated_at = now() WHERE id = $1", [cart.row.id]);
  response.status(204).end();
});

function orderSummary(row: QueryResultRow) {
  return {
    business_id: row.business_id,
    ...(row.customer_email ? { customer_email: row.customer_email } : {}),
    status: row.status,
    total_ttc_cents: centsNumber(row.total_ttc_cents),
    created_at: row.created_at,
    ...(row.cancellation_reason ? { cancellation_reason: row.cancellation_reason } : {}),
  };
}
async function orderDetails(order: QueryResultRow) {
  const [items, history] = await Promise.all([
    pool.query(
      `SELECT product_name_snapshot AS name, quantity, unit_price_ht_cents, vat_rate_basis_points, unit_price_ttc_cents
       FROM order_items WHERE order_id = $1 ORDER BY id`,
      [order.id],
    ),
    pool.query(
      "SELECT new_status AS status, reason, changed_at FROM order_status_history WHERE order_id = $1 ORDER BY changed_at",
      [order.id],
    ),
  ]);
  return {
    ...orderSummary(order),
    items: items.rows.map((item) => ({
      ...item,
      unit_price_ht_cents: centsNumber(item.unit_price_ht_cents),
      unit_price_ttc_cents: centsNumber(item.unit_price_ttc_cents),
    })),
    history: history.rows,
  };
}
app.get("/api/orders", ...authenticated, async (request: AuthRequest, response) => {
  const result = await pool.query(
    `SELECT o.*, u.email AS customer_email FROM orders o JOIN users u ON u.id = o.user_id
     WHERE o.user_id = $1 ORDER BY o.created_at DESC`,
    [request.account!.id],
  );
  response.json(result.rows.map(orderSummary));
});
app.get("/api/orders/:code", ...authenticated, async (request: AuthRequest, response) => {
  const result = await pool.query(
    `SELECT o.*, u.email AS customer_email FROM orders o JOIN users u ON u.id = o.user_id
     WHERE o.business_id = $1 AND o.user_id = $2`,
    [request.params.code, request.account!.id],
  );
  if (!result.rows[0]) throw new HttpError(404, "order not found");
  response.json(await orderDetails(result.rows[0]));
});
app.get("/api/payments/preview", ...authenticated, async (request: AuthRequest, response) => {
  const cart = await getCart(request.account!.id);
  if (!cart.items.length) throw new HttpError(409, "cart is empty");
  if (cart.items.some((item) => !item.is_active || item.quantity > item.stock)) throw new HttpError(409, "cart contains unavailable products");
  response.json({
    cart_business_id: cart.row.business_id,
    items: cart.items.map((item) => ({
      name: item.name, quantity: item.quantity, unit_price_ht_cents: Number(item.unit_price_ht_cents),
      vat_rate_basis_points: item.vat_rate_basis_points, unit_price_ttc_cents: Number(item.unit_price_ttc_cents),
    })),
    total_ttc_cents: cart.total,
    version: cart.version,
  });
});
function validCard(number: unknown, expiry: unknown, cvc: unknown) {
  if (typeof number !== "string" || typeof expiry !== "string" || typeof cvc !== "string") return false;
  const digits = number.replace(/[ -]/g, "");
  if (!/^\d{13,19}$/.test(digits) || !/^\d{3,4}$/.test(cvc)) return false;
  let sum = 0;
  for (let index = 0; index < digits.length; index += 1) {
    let digit = Number(digits[digits.length - index - 1]);
    if (index % 2 === 1) { digit *= 2; if (digit > 9) digit -= 9; }
    sum += digit;
  }
  const match = expiry.match(/^(0[1-9]|1[0-2])\/(\d{2}|\d{4})$/);
  if (!match) return false;
  const month = Number(match[1]);
  const year = Number(match[2]) + (match[2]!.length === 2 ? 2000 : 0);
  const now = new Date();
  return sum % 10 === 0 && (year > now.getUTCFullYear() || (year === now.getUTCFullYear() && month >= now.getUTCMonth() + 1));
}
app.post("/api/payments", ...authenticated, async (request: AuthRequest, response) => {
  const input = body(request);
  if (!validCard(input.card_number, input.expiry, input.cvc)) throw new HttpError(422, "invalid payment card");
  const version = text(input.version, "cart version", 128);
  const client = await pool.connect();
  let orderRow: QueryResultRow;
  try {
    await client.query("BEGIN");
    const cart = await getCart(request.account!.id, client);
    if (version !== cart.version) throw new HttpError(409, "cart changed; review your cart and retry");
    if (!cart.items.length) throw new HttpError(409, "cart is empty");
    const order = await client.query(
      `INSERT INTO orders (business_id, user_id, status, total_ttc_cents)
       VALUES ($1, $2, 'paid', $3) RETURNING *`,
      [businessId(), request.account!.id, cart.total],
    );
    orderRow = order.rows[0]!;
    for (const item of cart.items) {
      const stock = await client.query(
        "UPDATE products SET stock = stock - $1 WHERE id = $2 AND is_active AND stock >= $1",
        [item.quantity, item.product_id],
      );
      if (!stock.rowCount) throw new HttpError(409, "product stock changed; review your cart and retry");
      await client.query(
        `INSERT INTO order_items (order_id, product_id, product_name_snapshot, quantity, unit_price_ht_cents, vat_rate_basis_points, unit_price_ttc_cents)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [orderRow.id, item.product_id, item.name, item.quantity, item.unit_price_ht_cents, item.vat_rate_basis_points, item.unit_price_ttc_cents],
      );
    }
    await client.query("INSERT INTO order_status_history (order_id, new_status) VALUES ($1, 'paid')", [orderRow.id]);
    await client.query(
      "INSERT INTO payments (order_id, status, method, amount_cents, simulated_reference) VALUES ($1, 'succeeded', 'card', $2, $3)",
      [orderRow.id, cart.total, `SIM-${businessId()}`],
    );
    await client.query("DELETE FROM cart_items WHERE cart_id = $1", [cart.row.id]);
    await client.query("UPDATE carts SET updated_at = now() WHERE id = $1", [cart.row.id]);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
  notifyReservationAccepted(request.account!.id, orderRow!.business_id);
  response.status(201).json(orderSummary({ ...orderRow!, customer_email: request.account!.email }));
});

app.get("/api/announcements", ...authenticated, async (_request, response) => {
  const result = await pool.query(
    "SELECT id, title, content, created_at FROM announcements ORDER BY created_at DESC, id DESC LIMIT 20",
  );
  response.json({ items: result.rows });
});
app.post("/api/admin/announcements", ...adminOnly, async (request: AuthRequest, response) => {
  const input = body(request);
  const title = text(input.title, "title", 120);
  const content = text(input.content, "content", 5000);
  const result = await pool.query(
    "INSERT INTO announcements (author_id, title, content) VALUES ($1, $2, $3) RETURNING id, title, content, created_at",
    [request.account!.id, title, content],
  );
  publishAnnouncement(result.rows[0]);
  response.status(201).json(result.rows[0]);
});

app.get("/api/admin/dashboard", ...adminOnly, (_request, response) => {
  response.json(getDashboardStats());
});

app.get("/api/admin/users", ...adminOnly, async (request, response) => {
  const role = typeof request.query.role === "string" ? request.query.role : null;
  const result = await pool.query<User & QueryResultRow>(
    `SELECT id, business_id, email, role, is_confirmed, is_deleted FROM users
     WHERE is_deleted = false AND ($1::text IS NULL OR role = $1) ORDER BY email`,
    [role],
  );
  response.json(result.rows.map(userDto));
});
app.get("/api/admin/users/:id", ...adminOnly, async (request, response) => {
  const result = await pool.query<User & QueryResultRow>(
    "SELECT id, business_id, email, role, is_confirmed, is_deleted FROM users WHERE id::text = $1 AND is_deleted = false",
    [request.params.id],
  );
  if (!result.rows[0]) throw new HttpError(404, "user not found");
  response.json(userDto(result.rows[0]));
});
app.post("/api/admin/users", ...adminOnly, async (request: AuthRequest, response) => {
  const input = body(request);
  const email = cleanEmail(input.email);
  const password = passwordValue(input.password);
  const role = input.role === undefined ? "customer" : text(input.role, "role", 32);
  if (!["admin", "customer"].includes(role)) throw new HttpError(400, "invalid role");
  const result = await pool.query<User & QueryResultRow>(
    `INSERT INTO users (business_id, email, password_hash, role, is_confirmed)
     VALUES ($1, $2, $3, $4, $5) RETURNING id, business_id, email, role, is_confirmed, is_deleted`,
    [businessId(), email, await hashPassword(password), role, input.is_confirmed === true],
  );
  response.status(201).json(userDto(result.rows[0]!));
});
app.patch("/api/admin/users/:id", ...adminOnly, async (request: AuthRequest, response) => {
  const input = body(request);
  if (input.email === undefined && input.role === undefined && input.is_confirmed === undefined) throw new HttpError(400, "empty update");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE");
    const current = await client.query<User & QueryResultRow>(
      "SELECT id, business_id, email, role, is_confirmed, is_deleted FROM users WHERE id::text = $1 AND is_deleted = false FOR UPDATE",
      [request.params.id],
    );
    const account = current.rows[0];
    if (!account) throw new HttpError(404, "user not found");
    const email = input.email === undefined ? account.email : cleanEmail(input.email);
    const role = input.role === undefined ? account.role : text(input.role, "role", 32);
    if (!["admin", "customer"].includes(role)) throw new HttpError(400, "invalid role");
    const confirmed = input.is_confirmed === undefined ? account.is_confirmed : input.is_confirmed;
    if (typeof confirmed !== "boolean") throw new HttpError(400, "invalid confirmation state");
    if (account.id === request.account!.id && (role !== "admin" || !confirmed)) throw new HttpError(409, "cannot remove your own administrator access");
    if (account.role === "admin" && account.is_confirmed && (role !== "admin" || !confirmed)) {
      const admins = await client.query<{ count: string }>("SELECT count(*) FROM users WHERE role = 'admin' AND is_confirmed AND is_deleted = false");
      if (Number(admins.rows[0]!.count) <= 1) throw new HttpError(409, "cannot remove the last confirmed administrator");
    }
    const result = await client.query<User & QueryResultRow>(
      `UPDATE users SET email = $1, role = $2, is_confirmed = $3
       WHERE id = $4 RETURNING id, business_id, email, role, is_confirmed, is_deleted`,
      [email, role, confirmed, account.id],
    );
    await client.query("UPDATE auth_tokens SET used_at = now() WHERE user_id = $1 AND used_at IS NULL", [account.id]);
    await client.query(
      `INSERT INTO admin_actions (admin_user_id, action_type, target_type, target_business_id, details)
       VALUES ($1, 'update_user', 'user', $2, $3)`,
      [request.account!.id, account.business_id, JSON.stringify({ email, role, is_confirmed: confirmed })],
    );
    await client.query("COMMIT");
    closeEventSubscribersForUser(account.id);
    response.json(userDto(result.rows[0]!));
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
});
app.post("/api/admin/users/:id/confirm", ...adminOnly, async (request: AuthRequest, response) => {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query<User & QueryResultRow>(
      "UPDATE users SET is_confirmed = true WHERE id::text = $1 AND is_deleted = false RETURNING id, business_id, email, role, is_confirmed, is_deleted",
      [request.params.id],
    );
    const account = result.rows[0];
    if (!account) throw new HttpError(404, "user not found");
    await client.query("UPDATE auth_tokens SET used_at = now() WHERE user_id = $1 AND used_at IS NULL", [account.id]);
    await client.query("COMMIT");
    closeEventSubscribersForUser(account.id);
    response.json(userDto(account));
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
});
app.delete("/api/admin/users/:id", ...adminOnly, async (request: AuthRequest, response) => {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE");
    const result = await client.query<User & QueryResultRow>(
      "SELECT id, business_id, role, is_confirmed FROM users WHERE id::text = $1 AND is_deleted = false FOR UPDATE",
      [request.params.id],
    );
    const account = result.rows[0];
    if (!account) throw new HttpError(404, "user not found");
    if (account.id === request.account!.id) throw new HttpError(409, "cannot delete the active administrator");
    if (account.role === "admin" && account.is_confirmed) {
      const admins = await client.query<{ count: string }>("SELECT count(*) FROM users WHERE role = 'admin' AND is_confirmed AND is_deleted = false");
      if (Number(admins.rows[0]!.count) <= 1) throw new HttpError(409, "cannot delete the last confirmed administrator");
    }
    await client.query(
      `UPDATE users SET email = 'deleted+' || id::text || '@invalid.example', password_hash = '',
       role = 'customer', is_confirmed = false, is_deleted = true WHERE id = $1`,
      [account.id],
    );
    await client.query("DELETE FROM auth_tokens WHERE user_id = $1", [account.id]);
    await client.query("DELETE FROM carts WHERE user_id = $1", [account.id]);
    await client.query(
      "INSERT INTO admin_actions (admin_user_id, action_type, target_type, target_business_id) VALUES ($1, 'delete_user', 'user', $2)",
      [request.account!.id, account.business_id],
    );
    await client.query("COMMIT");
    closeEventSubscribersForUser(account.id);
    response.status(204).end();
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
});

app.get("/api/admin/orders", ...adminOnly, async (_request, response) => {
  const result = await pool.query(
    `SELECT o.*, u.email AS customer_email FROM orders o JOIN users u ON u.id = o.user_id
     ORDER BY o.created_at DESC`,
  );
  response.json(result.rows.map(orderSummary));
});
app.get("/api/admin/orders/options", ...adminOnly, async (request, response) => {
  const [customers, products] = await Promise.all([
    request.query.products_only === "true"
      ? Promise.resolve({ rows: [] as QueryResultRow[] })
      : pool.query("SELECT email FROM users WHERE role = 'customer' AND is_deleted = false ORDER BY email"),
    pool.query(
      `SELECT business_id, name, stock, round(price_ht_cents::numeric * (10000 + vat_rate_basis_points) / 10000)::bigint AS unit_price_ttc_cents
       FROM products WHERE is_active AND stock > 0 ORDER BY name`,
    ),
  ]);
  response.json({
    customers: customers.rows.map((row) => row.email),
    products: products.rows.map((product) => ({ ...product, unit_price_ttc_cents: centsNumber(product.unit_price_ttc_cents) })),
  });
});
app.get("/api/admin/orders/:code", ...adminOnly, async (request, response) => {
  const result = await pool.query(
    `SELECT o.*, u.email AS customer_email FROM orders o JOIN users u ON u.id = o.user_id WHERE o.business_id = $1`,
    [request.params.code],
  );
  if (!result.rows[0]) throw new HttpError(404, "order not found");
  response.json(await orderDetails(result.rows[0]));
});
app.post("/api/admin/orders", ...adminOnly, async (request: AuthRequest, response) => {
  const input = body(request);
  const email = cleanEmail(input.customer_email);
  if (!Array.isArray(input.items) || input.items.length === 0) throw new HttpError(422, "order requires at least one item");
  const userResult = await pool.query<{ id: string; email: string }>(
    "SELECT id, email FROM users WHERE lower(email) = $1 AND role = 'customer' AND is_deleted = false",
    [email],
  );
  if (!userResult.rows[0]) throw new HttpError(404, "customer not found");
  const client = await pool.connect();
  let order: QueryResultRow;
  try {
    await client.query("BEGIN");
    const rawSelections: Array<{ code: string; quantity: number }> = input.items.map((item: unknown) => {
      if (!item || typeof item !== "object") throw new HttpError(400, "invalid order item");
      const value = item as Json;
      return { code: text(value.product_code, "product code", 64), quantity: numberValue(value.quantity, "quantity", 1, 1000) };
    });
    const selectedQuantities = new Map<string, number>();
    for (const selection of rawSelections) {
      const quantity = (selectedQuantities.get(selection.code) ?? 0) + selection.quantity;
      if (quantity > 1000) throw new HttpError(422, "product quantity exceeds the supported range");
      selectedQuantities.set(selection.code, quantity);
    }
    const selections = [...selectedQuantities].map(([code, quantity]) => ({ code, quantity }));
    const products: QueryResultRow[] = [];
    let total = 0;
    for (const selection of selections) {
      const found = await client.query(
        `SELECT id, business_id, name, price_ht_cents, vat_rate_basis_points, stock
         FROM products WHERE business_id = $1 AND is_active FOR UPDATE`,
        [selection.code],
      );
      const product = found.rows[0];
      if (!product) throw new HttpError(422, "product selection is invalid");
      if (product.stock < selection.quantity) throw new HttpError(409, "product stock is insufficient");
      products.push({ ...product, quantity: selection.quantity });
      total += centsTtc(product.price_ht_cents, product.vat_rate_basis_points) * selection.quantity;
      if (!Number.isSafeInteger(total)) throw new HttpError(422, "order amount exceeds the supported range");
    }
    const inserted = await client.query(
      "INSERT INTO orders (business_id, user_id, created_by_admin_id, status, total_ttc_cents) VALUES ($1, $2, $3, 'pending', $4) RETURNING *",
      [businessId(), userResult.rows[0].id, request.account!.id, total],
    );
    order = inserted.rows[0]!;
    for (const item of products) {
      const unitTtc = centsTtc(Number(item.price_ht_cents), item.vat_rate_basis_points);
      await client.query("UPDATE products SET stock = stock - $1 WHERE id = $2", [item.quantity, item.id]);
      await client.query(
        `INSERT INTO order_items (order_id, product_id, product_name_snapshot, quantity, unit_price_ht_cents, vat_rate_basis_points, unit_price_ttc_cents)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [order.id, item.id, item.name, item.quantity, item.price_ht_cents, item.vat_rate_basis_points, unitTtc],
      );
    }
    await client.query("INSERT INTO order_status_history (order_id, changed_by_user_id, new_status) VALUES ($1, $2, 'pending')", [order.id, request.account!.id]);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
  response.status(201).json(orderSummary({ ...order!, customer_email: email }));
});
app.patch("/api/admin/orders/:code/status", ...adminOnly, async (request: AuthRequest, response) => {
  const input = body(request);
  const code = text(request.params.code, "order code", 64);
  const status = text(input.status, "status", 32);
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (!["paid", "shipped", "delivered", "cancelled"].includes(status)) throw new HttpError(409, "invalid status transition");
  if ((status === "cancelled" && (reason.length < 1 || reason.length > 500)) || (status !== "cancelled" && reason)) {
    throw new HttpError(422, "indicate a 1 to 500 character reason only when cancelling");
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const selected = await client.query("SELECT id, user_id, status FROM orders WHERE business_id = $1 FOR UPDATE", [code]);
    const order = selected.rows[0];
    if (!order) throw new HttpError(404, "order not found");
    const allowed: Record<string, string[]> = { pending: ["paid", "cancelled"], paid: ["shipping", "cancelled"], shipping: ["delivered", "cancelled"] };
    if (!(allowed[order.status] ?? []).includes(status)) throw new HttpError(409, "invalid status transition");
    if (status === "cancelled" && order.status !== "cancelled") {
      const items = await client.query<{ product_id: string; quantity: number }>(
        "SELECT product_id, quantity FROM order_items WHERE order_id = $1",
        [order.id],
      );
      for (const item of items.rows) {
        await client.query("UPDATE products SET stock = stock + $1 WHERE id = $2", [item.quantity, item.product_id]);
      }
    }
    await client.query(
      "UPDATE orders SET status = $1, cancellation_reason = $2 WHERE id = $3",
      [status, status === "cancelled" ? reason : null, order.id],
    );
    await client.query(
      "INSERT INTO order_status_history (order_id, changed_by_user_id, old_status, new_status, reason) VALUES ($1, $2, $3, $4, $5)",
      [order.id, request.account!.id, order.status, status, status === "cancelled" ? reason : null],
    );
    await client.query("COMMIT");
    if (status === "paid") notifyReservationAccepted(order.user_id, code);
    response.status(204).end();
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
});

app.use((_request, response) => response.status(404).json({ error: "not found" }));
app.use((error: unknown, _request: Request, response: Response, _next: NextFunction) => {
  if (response.headersSent) {
    response.end();
    return;
  }
  if (error instanceof HttpError) {
    response.status(error.status).json({ error: error.message });
    return;
  }
  const dbError = error as { code?: string; constraint?: string; message?: string; status?: number; type?: string };
  if (dbError.type === "entity.parse.failed" || dbError.status === 400) {
    response.status(400).json({ error: "invalid request body" });
    return;
  }
  if (dbError.code === "23505") {
    response.status(409).json({ error: dbError.constraint === "users_email_lower_unique" ? "email already exists" : "record already exists" });
    return;
  }
  if (dbError.code === "23503") {
    response.status(404).json({ error: "related record not found" });
    return;
  }
  if (dbError.code?.startsWith("22") || dbError.code?.startsWith("23")) {
    response.status(400).json({ error: "invalid request data" });
    return;
  }
  console.error("Unhandled API error:", error);
  response.status(500).json({ error: "internal server error" });
});

const port = Number(process.env.HTTP_PORT ?? 8080);
const server = createServer(app);
server.requestTimeout = 30_000;
server.headersTimeout = 10_000;
server.listen(port, "0.0.0.0", () => console.log(`HTTP server listening on :${port}`));

async function shutdown() {
  server.close((error) => {
    if (error) {
      console.error("HTTP server shutdown failed:", error);
      process.exitCode = 1;
    }
  });
  await pool.end();
}
process.on("SIGINT", () => { void shutdown(); });
process.on("SIGTERM", () => { void shutdown(); });
