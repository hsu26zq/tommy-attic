import { Hono, type Context } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { HTTPException } from "hono/http-exception";
import { createHash, randomBytes } from "node:crypto";
import type { LocalDb } from "../local/db.js";
import { endAllSessions } from "../local/session.js";
import { requireOwner, type AuthVars } from "../auth.js";
import { env } from "../env.js";
import { sendLoginAlert } from "../alerts.js";

// Trusted devices ("whitelist"). Each approved device holds a random secret
// token in a cookie that JavaScript can't read — like a key card.
const devices = new Hono<{ Variables: AuthVars }>();
devices.use("*", requireOwner);

const COOKIE = "ta_device";
const FIELDS = "id,name,approved,user_agent,created_at,last_seen_at";

const hash = (token: string) => createHash("sha256").update(token).digest("hex");


async function currentDevice(c: Context, db: LocalDb) {
  const token = getCookie(c, COOKIE);
  if (!token) return null;
  const { data } = await db.from("devices").select(FIELDS).eq("token_hash", hash(token)).maybeSingle();
  if (data) {
    await db.from("devices").update({ last_seen_at: new Date().toISOString() }).eq("id", data.id);
  }
  return data;
}

// Is this browser a trusted device?
devices.get("/me", async (c) => {
  const device = await currentDevice(c, c.var.db);
  return c.json({ device });
});

// Registers this browser as a pending device (done automatically after login).
// You trust it from the Devices page on a device that is already trusted.
devices.post("/register", async (c) => {
  const existing = await currentDevice(c, c.var.db);
  if (existing) return c.json({ device: existing });

  const body = await c.req.json().catch(() => ({}));
  const token = randomBytes(32).toString("base64url");
  // The very first device (the one you set up with) is trusted straight away
  const { data: any } = await c.var.db.from("devices").select("id").eq("approved", true).limit(1);
  const first = !any?.length;

  const { data, error } = await c.var.db
    .from("devices")
    .insert({
      name: String(body.name ?? "Unnamed device").slice(0, 80),
      token_hash: hash(token),
      approved: first,
      user_agent: (c.req.header("User-Agent") ?? "").slice(0, 300),
    })
    .select(FIELDS)
    .single();
  if (error) throw new HTTPException(500, { message: error.message });

  setCookie(c, COOKIE, token, {
    httpOnly: true,
    secure: env.secureCookies,
    sameSite: "Lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 400,
  });
  return c.json({ device: data }, 201);
});





// Your devices, for the Devices page (trusted devices only)
async function requireTrusted(c: Context) {
  const me = await currentDevice(c, c.var.db as LocalDb);
  if (!me?.approved) throw new HTTPException(403, { message: "Only a trusted device can do this" });
  return me;
}
devices.get("/", async (c) => {
  await requireTrusted(c);
  const { data } = await c.var.db.from("devices").select(FIELDS).order("last_seen_at", { ascending: false });
  return c.json(data ?? []);
});
devices.post("/:id/trust", async (c) => {
  await requireTrusted(c);
  const { approved } = await c.req.json().catch(() => ({ approved: true }));
  await c.var.db.from("devices").update({ approved: !!approved }).eq("id", c.req.param("id"));
  return c.json({ ok: true });
});
devices.delete("/:id", async (c) => {
  await requireTrusted(c);
  await c.var.db.from("devices").delete().eq("id", c.req.param("id"));
  return c.body(null, 204);
});
// Ends every login on every device (you'll log in again)
devices.post("/logout-everywhere", async (c) => {
  await requireTrusted(c);
  endAllSessions();
  return c.json({ ok: true });
});

// Called right after every login. Every login sends an alert email.
devices.post("/login-event", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const method = String(body.method ?? "unknown");
  const me = await currentDevice(c, c.var.db);
  const trusted = !!me?.approved;
  await sendLoginAlert({
    method,
    trusted,
    device: me?.name ?? null,
    userAgent: c.req.header("User-Agent") ?? "unknown",
    ip: c.req.header("CF-Connecting-IP") ?? c.req.header("X-Forwarded-For") ?? "unknown",
  });
  return c.json({ trusted });
});

export default devices;
