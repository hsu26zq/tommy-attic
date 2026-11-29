import { Hono, type Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { randomUUID } from "node:crypto";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticatorTransportFuture,
} from "@simplewebauthn/server";
import { sqlite } from "../local/db.js";
import { createSession, endSession, OWNER, useLoginToken } from "../local/session.js";
import { bearer, requireOwner, type AuthVars } from "../auth.js";

// Passkey (Face ID / Touch ID) login, adding passkeys, and swapping a one-time token for a login.
const login = new Hono<{ Variables: AuthVars }>();

// The site's address decides which passkeys belong to it. PUBLIC_URL wins; otherwise the address the browser used.
function site(c: Context) {
  const origin = process.env.PUBLIC_URL?.replace(/\/$/, "") || c.req.header("Origin") || `http://${c.req.header("Host")}`;
  return { origin, rpID: new URL(origin).hostname };
}

// Challenges wait here for up to 5 minutes
const challenges = new Map<string, { challenge: string; at: number }>();
function keep(challenge: string) {
  const id = randomUUID();
  for (const [k, v] of challenges) if (Date.now() - v.at > 5 * 60 * 1000) challenges.delete(k);
  challenges.set(id, { challenge, at: Date.now() });
  return id;
}
function take(id: string) {
  const v = challenges.get(id);
  challenges.delete(id);
  if (!v || Date.now() - v.at > 5 * 60 * 1000) throw new HTTPException(400, { message: "That took too long. Try again." });
  return v.challenge;
}

type Key = { id: string; public_key: string; counter: number; transports: string | null };
const keys = () => sqlite.prepare("SELECT id, public_key, counter, transports FROM passkeys").all() as Key[];

// Log in, step 1
login.post("/passkey/start", async (c) => {
  const { rpID } = site(c);
  const options = await generateAuthenticationOptions({
    rpID,
    userVerification: "required",
    allowCredentials: keys().map((k) => ({ id: k.id, transports: k.transports ? (JSON.parse(k.transports) as AuthenticatorTransportFuture[]) : undefined })),
  });
  return c.json({ options, challenge_id: keep(options.challenge) });
});

// Log in, step 2
login.post("/passkey/verify", async (c) => {
  const { challengeId, credential } = await c.req.json();
  const expectedChallenge = take(String(challengeId));
  const key = keys().find((k) => k.id === credential?.id);
  if (!key) throw new HTTPException(401, { message: "This passkey isn't known here" });
  const { origin, rpID } = site(c);
  const result = await verifyAuthenticationResponse({
    response: credential,
    expectedChallenge,
    expectedOrigin: origin,
    expectedRPID: rpID,
    requireUserVerification: true,
    credential: { id: key.id, publicKey: Buffer.from(key.public_key, "base64url"), counter: key.counter },
  }).catch((e) => {
    throw new HTTPException(401, { message: (e as Error).message });
  });
  if (!result.verified) throw new HTTPException(401, { message: "Passkey check failed" });
  sqlite.prepare("UPDATE passkeys SET counter = ? WHERE id = ?").run(result.authenticationInfo.newCounter, key.id);
  return c.json({ session: createSession("passkey") });
});

// Add a passkey (you must be logged in: right after a setup link, or from a logged-in device)
login.post("/passkey/register/start", requireOwner, async (c) => {
  const { rpID } = site(c);
  const options = await generateRegistrationOptions({
    rpName: "Notes",
    rpID,
    userName: "me",
    userID: new TextEncoder().encode(OWNER.id),
    attestationType: "none",
    excludeCredentials: keys().map((k) => ({ id: k.id })),
    authenticatorSelection: { residentKey: "preferred", userVerification: "required" },
  });
  return c.json({ options, challenge_id: keep(options.challenge) });
});

login.post("/passkey/register/verify", requireOwner, async (c) => {
  const { challengeId, credential, name } = await c.req.json();
  const expectedChallenge = take(String(challengeId));
  const { origin, rpID } = site(c);
  const result = await verifyRegistrationResponse({
    response: credential,
    expectedChallenge,
    expectedOrigin: origin,
    expectedRPID: rpID,
    requireUserVerification: true,
  }).catch((e) => {
    throw new HTTPException(400, { message: (e as Error).message });
  });
  if (!result.verified || !result.registrationInfo) throw new HTTPException(400, { message: "Couldn't save the passkey" });
  const k = result.registrationInfo.credential;
  sqlite
    .prepare("INSERT OR REPLACE INTO passkeys (id, public_key, counter, transports, name, created_at) VALUES (?, ?, ?, ?, ?, ?)")
    .run(k.id, Buffer.from(k.publicKey).toString("base64url"), k.counter, JSON.stringify(k.transports ?? []), String(name ?? "Passkey").slice(0, 80), new Date().toISOString());
  return c.json({ ok: true });
});

// A one-time token (from the QR sign-in or a setup link) becomes a login
login.post("/exchange", async (c) => {
  const { token } = await c.req.json().catch(() => ({ token: "" }));
  if (typeof token !== "string" || !useLoginToken(token)) throw new HTTPException(401, { message: "This login link isn't valid any more" });
  return c.json({ session: createSession("token") });
});

// Who am I (checks the login is still valid)
login.get("/session", requireOwner, (c) => c.json({ user: OWNER, session: { last_auth_at: c.var.session.last_auth_at } }));

login.post("/logout", (c) => {
  endSession(bearer(c.req.header("Authorization")));
  return c.body(null, 204);
});

export default login;
