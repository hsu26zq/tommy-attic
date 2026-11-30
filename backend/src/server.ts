import { getRequestListener } from "@hono/node-server";
import { Hono } from "hono";
import { compress } from "hono/compress";
import { HTTPException } from "hono/http-exception";
import { logger } from "hono/logger";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { WebSocketServer } from "ws";
import { ensureDirs } from "./store/paths.js";
import { startKeys, unlockWithRecovery, type KeyState } from "./store/keys.js";
import { lockedPage } from "./lockedPage.js";

// One program: the website, the API (/api/*) and live sync (WebSocket) on one port (design §4).
// On a new machine the storage starts locked until the recovery key is entered.
import { readSettings } from "./store/settings.js";
const PORT = Number(process.env.PORT ?? readSettings().port ?? 8787);
const HOST = process.env.HOST ?? "0.0.0.0";
export const APP_PORT = PORT;
const FRONTEND = resolve(process.env.TA_FRONTEND ?? join(process.cwd(), "..", "frontend"));

type Handler = (req: IncomingMessage, res: ServerResponse) => void;
let api: Handler | null = null;
let web: Handler | null = null;
let mcp: ((req: IncomingMessage, res: ServerResponse) => Promise<unknown>) | null = null;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let sync: { handleConnection: (ws: any, req: Request) => unknown } | null = null;

async function bootApp() {
  // imported only now: opening the database needs the unlocked keys
  const { collabConfig } = await import("./collab.js");
  const { Hocuspocus } = await import("@hocuspocus/server");
  const routes = {
    notes: (await import("./routes/notes.js")).default,
    devices: (await import("./routes/devices.js")).default,
    qr: (await import("./routes/qr.js")).default,
    databases: (await import("./routes/databases.js")).default,
    meta: (await import("./routes/meta.js")).default,
    login: (await import("./routes/login.js")).default,
    files: (await import("./routes/files.js")).default,
    keys: (await import("./routes/keys.js")).default,
    exportAll: (await import("./routes/export.js")).default,
    system: (await import("./routes/system.js")).default,
  };
  const { announceSetupIfNeeded } = await import("./local/session.js");
  const { startJobs } = await import("./jobs.js");

  const app = new Hono().basePath("/api");
  if (process.env.TA_LOG_REQUESTS) app.use("*", logger());
  app.get("/health", (c) => c.json({ ok: true, locked: false }));
  // page lists can be big (100k pages ≈ 20 MB): send them gzipped
  app.use("/notes/*", compress());
  app.use("/notes", compress());
  app.use("/databases/*", compress());
  app.route("/notes", routes.notes);
  app.route("/devices", routes.devices);
  app.route("/auth/qr", routes.qr);
  app.route("/databases", routes.databases);
  app.route("/meta", routes.meta);
  app.route("/login", routes.login);
  app.route("/files", routes.files);
  app.route("/keys", routes.keys);
  app.route("/export", routes.exportAll);
  app.route("/system", routes.system);
  app.onError((err, c) => {
    if (err instanceof HTTPException) return c.json({ error: err.message }, err.status);
    console.error(err);
    return c.json({ error: "Server error" }, 500);
  });
  api = getRequestListener(app.fetch) as Handler;
  sync = new Hocuspocus(collabConfig);
  const { setLiveSync } = await import("./store/ai.js");
  setLiveSync(sync as never);
  mcp = (await import("./mcp.js")).handleMcp;
  startJobs();
  announceSetupIfNeeded(`http://localhost:${PORT}`);
}

async function bootWeb() {
  // Packaged app / Docker: the standalone website runs as a child process
  if (process.env.TA_WEB_SERVER) {
    const { startWebChild } = await import("./web.js");
    web = await startWebChild(process.env.TA_WEB_SERVER, PORT + 1);
    return;
  }
  // Development: load the built website into this process
  if (!existsSync(join(FRONTEND, ".next"))) {
    console.warn(`[web] no built website at ${FRONTEND}; only the API is served`);
    return;
  }
  const nextPath = join(FRONTEND, "node_modules", "next", "dist", "server", "next.js");
  const mod = await import(pathToFileURL(nextPath).href);
  const createNext = mod.default?.default ?? mod.default;
  const nextApp = createNext({ dev: false, dir: FRONTEND, quiet: true });
  await nextApp.prepare();
  web = nextApp.getRequestHandler();
}

// Open the app in the browser on start (packaged builds); the very first start goes to the setup page
function openBrowser(url: string) {
  if (!process.env.TA_OPEN_BROWSER) return;
  const cmd = process.platform === "win32" ? "cmd" : process.platform === "darwin" ? "open" : "xdg-open";
  const args = process.platform === "win32" ? ["/c", "start", "", url] : [url];
  import("node:child_process").then(({ spawn }) => spawn(cmd, args, { detached: true, stdio: "ignore", windowsHide: true }).unref()).catch(() => {});
}

const lockedApi = new Hono().basePath("/api");
lockedApi.get("/health", (c) => c.json({ ok: true, locked: true }));
lockedApi.post("/unlock", async (c) => {
  const { key } = await c.req.json().catch(() => ({ key: "" }));
  if (!unlockWithRecovery(String(key ?? ""))) return c.json({ error: "That recovery key doesn't open this data" }, 401);
  await bootApp();
  return c.json({ ok: true });
});
const lockedHandler = getRequestListener(lockedApi.fetch) as Handler;

export async function main() {
  ensureDirs();
  const state: KeyState = startKeys();
  if (state === "missing-keys") {
    console.error("\n  This data folder has notes but no keys.json. Restore keys.json from a backup to open it.\n");
    process.exit(2);
  }
  if (state === "unlocked") await bootApp();
  else console.log("\n  Your notes are locked on this machine. Open the app and enter your recovery key.\n");
  await bootWeb();

  const server = createServer((req, res) => {
    const url = req.url ?? "/";
    if (mcp && (url === "/api/mcp" || url.startsWith("/api/mcp?"))) return void mcp(req, res);
    if (url.startsWith("/api/")) return (api ?? lockedHandler)(req, res);
    if (!api) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
      return res.end(lockedPage);
    }
    if (web) return web(req, res);
    res.writeHead(404).end("Website not built");
  });
  const wss = new WebSocketServer({ noServer: true, maxPayload: 50 * 1024 * 1024 });
  server.on("upgrade", (req, socket, head) => {
    if (!sync || !(req.url ?? "").startsWith("/sync")) return socket.destroy();
    wss.handleUpgrade(req, socket, head, (ws) => {
      const r = new Request(`http://localhost${req.url}`, { headers: req.headers as Record<string, string> });
      // the sync engine only manages the connection; every message, close and pong has to be handed to it
      const conn = sync!.handleConnection(ws, r) as unknown as {
        handleMessage: (data: Uint8Array) => void;
        handleClose: (e: { code: number; reason: string }) => void;
        touch: () => void;
      };
      ws.on("message", (data: Buffer | ArrayBuffer | Buffer[]) => {
        const buf = Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data as ArrayBuffer);
        conn.handleMessage(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength));
      });
      ws.on("close", (code: number, reason: Buffer) => conn.handleClose({ code, reason: reason.toString() }));
      ws.on("pong", () => conn.touch());
      // keep idle connections alive (and let the engine notice dead ones)
      const ping = setInterval(() => ws.readyState === ws.OPEN && ws.ping(), 15_000);
      ws.on("close", () => clearInterval(ping));
    });
  });
  (await import("./tunnel.js")).startTunnel();
  server.listen(PORT, HOST, async () => {
    console.log(`\n  Tommy Attic is running: http://localhost:${PORT}\n  Keep this window open while you use it.\n`);
    let target = `http://localhost:${PORT}/edit`;
    if (api) {
      const { setupLinkIfNeeded } = await import("./local/session.js");
      target = setupLinkIfNeeded() ?? target;
    }
    openBrowser(target);
  });
  const stop = () => server.close(() => process.exit(0));
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}
