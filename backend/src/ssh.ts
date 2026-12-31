import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runAdminSession, runClientSession } from "./cli.js";
import { Server, utils, type ServerChannel } from "ssh2";

const role = process.argv[2];
if (role !== "client" && role !== "admin") {
  throw new Error("Usage : npm run ssh:client | npm run ssh:admin");
}

const addressName = role === "admin" ? "SSH_ADMIN_ADDR" : "SSH_ADDR";
const address = process.env[addressName] ?? (role === "admin" ? "127.0.0.1:2223" : "127.0.0.1:2222");
const projectRoot = fileURLToPath(new URL("../../", import.meta.url));
const hostKeyPath = resolve(projectRoot, process.env.SSH_HOST_KEY ?? ".ssh/host_ed25519");
const hostKey = readFileSync(hostKeyPath);
const apiBase = process.env.API_URL ?? "http://127.0.0.1:8080";
const authorizedKey = role === "admin"
  ? readFileSync(resolve(projectRoot, process.env.SSH_ADMIN_PUBLIC_KEY ?? ".ssh/admin.pub"), "utf8").trim()
  : "";
const authorized = role === "admin" ? utils.parseKey(authorizedKey) : null;
if (authorized instanceof Error) throw new Error("SSH_ADMIN_PUBLIC_KEY is invalid");

const server = new Server({ hostKeys: [hostKey], ident: "WTR-SSH" }, (client) => {
  let token = "";
  let authenticated = false;
  let used = false;
  let logoutRequest: Promise<void> | undefined;
  const logout = () => {
    if (role !== "client" || !token) return Promise.resolve();
    logoutRequest ??= fetch(`${apiBase.replace(/\/+$/, "")}/api/auth/logout`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    }).then((response) => {
      if (!response.ok) throw new Error(`SSH logout failed with HTTP ${response.status}`);
    });
    return logoutRequest;
  };
  client.on("authentication", (context) => {
    if (role === "admin") {
      const presented = context.method === "publickey" ? utils.parseKey(context.key.data) : new Error("public key required");
      if (context.username !== "admin" || presented instanceof Error || !authorized?.equals(presented)) {
        context.reject(["publickey"]);
        return;
      }
      authenticated = true;
      context.accept();
      return;
    }
    if (context.method !== "password" || !context.username || !context.password) {
      context.reject(["password"]);
      return;
    }
    void fetch(`${apiBase.replace(/\/+$/, "")}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: context.username, password: context.password }),
    }).then(async (response) => {
      if (!response.ok) {
        context.reject(["password"]);
        return;
      }
      const result = await response.json() as { access_token?: string };
      if (!result.access_token) {
        context.reject(["password"]);
        return;
      }
      token = result.access_token;
      authenticated = true;
      context.accept();
    }).catch((error: unknown) => {
      console.error("SSH authentication request failed:", error);
      context.reject(["password"]);
    });
  });
  client.on("ready", () => {
    client.on("session", (accept) => {
      const session = accept();
      let hasPty = false;
      session.on("pty", (acceptPty) => {
        hasPty = true;
        acceptPty();
      });
      client.on("close", () => void logout().catch((error: unknown) => console.error("SSH logout failed:", error)));
      session.on("shell", (acceptShell, rejectShell) => {
        if (!authenticated || !hasPty || used) {
          rejectShell();
          return;
        }
        used = true;
        const channel = acceptShell();
        void runChannel(channel, token).catch((error: unknown) => {
          console.error("SSH terminal failed:", error);
          channel.end("La session terminal s’est interrompue.\r\n");
        }).finally(() => {
          void logout().catch((error: unknown) => console.error("SSH logout failed:", error));
          channel.end();
        });
      });
      session.on("exec", (_accept, reject) => reject());
    });
  });
});

async function runChannel(channel: ServerChannel, token: string) {
  if (role === "admin") await runAdminSession(channel, channel);
  else await runClientSession(channel, channel, token);
}

server.on("error", (error: Error) => {
  console.error("SSH server error:", error);
  process.exitCode = 1;
});
server.listen(address, () => console.log(`SSH ${role} terminal listening on ${address}`));
