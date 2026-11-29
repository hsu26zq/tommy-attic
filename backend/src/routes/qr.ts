import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { createHash, randomBytes } from "node:crypto";
import { requireOwner, type AuthVars } from "../auth.js";
import { db } from "../local/db.js";
import { makeLoginToken, useSetupCode } from "../local/session.js";

// QR login (like WhatsApp Web):
//  1. The computer asks for a login and shows a QR code.
//  2. Your logged-in iPhone scans it, confirms with Face ID, and approves.
//  3. The computer picks up a one-time login token and is logged in.
// No Bluetooth needed. The QR expires after 2 minutes and works once.

const qr = new Hono<{ Variables: AuthVars }>();
const hash = (s: string) => createHash("sha256").update(s).digest("hex");

const admin = () => db;

// Step 1 — computer: start a request
qr.post("/start", async (c) => {
  const db = admin();
  const pollSecret = randomBytes(24).toString("base64url");
  // Clean up old requests while we're here
  await db.from("login_requests").delete().lt("expires_at", new Date(Date.now() - 10 * 60 * 1000).toISOString());
  const { data, error } = await db
    .from("login_requests")
    .insert({
      poll_hash: hash(pollSecret),
      user_agent: (c.req.header("User-Agent") ?? "").slice(0, 300),
      ip: c.req.header("CF-Connecting-IP") ?? c.req.header("X-Forwarded-For")?.split(",")[0] ?? null,
    })
    .select("id,expires_at")
    .single();
  if (error || !data) throw new HTTPException(500, { message: error?.message ?? "Couldn't start sign-in" });
  return c.json({ id: data.id, pollSecret, expiresAt: data.expires_at });
});

// Step 3 — computer: check if the phone approved; hands over the token exactly once
qr.post("/poll", async (c) => {
  const { id, pollSecret } = await c.req.json().catch(() => ({}));
  if (!id || !pollSecret) throw new HTTPException(400, { message: "Missing id" });
  const db = admin();
  const { data } = await db.from("login_requests").select("*").eq("id", id).maybeSingle();
  if (!data || data.poll_hash !== hash(String(pollSecret))) throw new HTTPException(404, { message: "Unknown request" });
  if (data.status === "used") return c.json({ status: "used" });
  if (data.status === "pending") {
    return c.json({ status: new Date(data.expires_at) < new Date() ? "expired" : "pending" });
  }
  // approved → hand over once
  const { data: claimed } = await db
    .from("login_requests")
    .update({ status: "used", token_hash: null })
    .eq("id", id)
    .eq("status", "approved")
    .select("id")
    .maybeSingle();
  if (!claimed) return c.json({ status: "used" });
  return c.json({ status: "approved", tokenHash: data.token_hash });
});

// Step 2 — phone (must be you, logged in): see who's asking
qr.get("/:id", requireOwner, async (c) => {
  const db = admin();
  const { data } = await db
    .from("login_requests")
    .select("id,status,user_agent,ip,created_at,expires_at")
    .eq("id", c.req.param("id"))
    .maybeSingle();
  if (!data) throw new HTTPException(404, { message: "This QR code isn't valid" });
  return c.json(data);
});

// Step 2 — phone: approve. Requires a fresh Face ID / passkey check from the last 3 minutes.
qr.post("/:id/approve", requireOwner, async (c) => {
  // the phone must have just confirmed with Face ID (a passkey login in the last 3 minutes)
  if (Date.now() - Date.parse(c.var.session.last_auth_at) > 180_000) {
    throw new HTTPException(401, { message: "Confirm with Face ID first" });
  }

  const db = admin();
  const { data: req } = await db.from("login_requests").select("*").eq("id", c.req.param("id")).maybeSingle();
  if (!req) throw new HTTPException(404, { message: "This QR code isn't valid" });
  if (req.status !== "pending") throw new HTTPException(409, { message: "This QR code was already used" });
  if (new Date(req.expires_at) < new Date()) throw new HTTPException(410, { message: "This QR code expired. Refresh it on the computer." });

  // A one-time login for the computer (it picks it up when it next checks)
  const { error: upErr } = await db
    .from("login_requests")
    .update({ status: "approved", token_hash: makeLoginToken() })
    .eq("id", req.id)
    .eq("status", "pending");
  if (upErr) throw new HTTPException(500, { message: upErr.message });
  return c.json({ ok: true });
});

// New passkey: a one-time setup link logs you in once so this phone can save a passkey.
qr.post("/setup", async (c) => {
  const { code } = await c.req.json().catch(() => ({ code: "" }));
  if (typeof code !== "string" || code.length < 20) throw new HTTPException(400, { message: "This setup link isn't valid" });
  const r = useSetupCode(code);
  if (r === "expired") throw new HTTPException(410, { message: "This setup link expired" });
  if (r !== "ok") throw new HTTPException(403, { message: "This setup link isn't valid or was already used" });
  return c.json({ tokenHash: makeLoginToken() });
});

export default qr;
