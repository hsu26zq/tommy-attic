// Logins for the self-hosted app: you are the only account.
// A login is a random token; only its hash is stored. Passkeys (Face ID / Touch ID) are the way in,
// plus one-time setup links (to add a passkey) and the QR sign-in, which hand over one-time login tokens.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { DATA_DIR, sqlite } from "./db.js";

sqlite.exec(`
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL, last_used_at TEXT NOT NULL,
  last_auth_at TEXT NOT NULL, expires_at TEXT NOT NULL, method TEXT
);
CREATE TABLE IF NOT EXISTS passkeys (
  id TEXT PRIMARY KEY, public_key TEXT NOT NULL, counter INTEGER NOT NULL DEFAULT 0, transports TEXT, name TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS login_tokens (
  token_hash TEXT PRIMARY KEY, expires_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (
  id INTEGER PRIMARY KEY CHECK (id = 1), setup_code_hash TEXT, setup_expires_at TEXT, secret TEXT NOT NULL
);
`);

export const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const iso = (ms = Date.now()) => new Date(ms).toISOString();

// A secret for signing file links, made once and kept in the database
if (!sqlite.prepare("SELECT 1 FROM settings WHERE id = 1").get()) {
  sqlite.prepare("INSERT INTO settings (id, secret) VALUES (1, ?)").run(randomBytes(32).toString("hex"));
}
export const SECRET = (sqlite.prepare("SELECT secret FROM settings WHERE id = 1").get() as { secret: string }).secret;

export const OWNER = { id: "owner", email: "owner@self-hosted" };
const SESSION_DAYS = 400;

export type Session = { id: string; last_auth_at: string; expires_at: string };

export function createSession(method: string) {
  const token = randomBytes(32).toString("base64url");
  const id = randomUUID();
  const expires = iso(Date.now() + SESSION_DAYS * 864e5);
  sqlite
    .prepare("INSERT INTO sessions (id, token_hash, created_at, last_used_at, last_auth_at, expires_at, method) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(id, hash(token), iso(), iso(), iso(), expires, method);
  return { access_token: token, expires_at: Math.floor(Date.parse(expires) / 1000), user: OWNER };
}

export function sessionFor(token: string): Session | null {
  if (!token) return null;
  const s = sqlite.prepare("SELECT id, last_auth_at, expires_at FROM sessions WHERE token_hash = ?").get(hash(token)) as Session | undefined;
  if (!s || Date.parse(s.expires_at) < Date.now()) return null;
  sqlite.prepare("UPDATE sessions SET last_used_at = ? WHERE id = ?").run(iso(), s.id);
  return s;
}

export function endSession(token: string) {
  sqlite.prepare("DELETE FROM sessions WHERE token_hash = ?").run(hash(token));
}
export function endAllSessions() {
  sqlite.exec("DELETE FROM sessions");
}

// One-time login tokens (QR sign-in, setup links): valid 5 minutes, work once
export function makeLoginToken() {
  const t = randomBytes(32).toString("base64url");
  sqlite.prepare("DELETE FROM login_tokens WHERE expires_at < ?").run(iso());
  sqlite.prepare("INSERT INTO login_tokens (token_hash, expires_at) VALUES (?, ?)").run(hash(t), iso(Date.now() + 5 * 60 * 1000));
  return t;
}
export function useLoginToken(t: string): boolean {
  const r = sqlite.prepare("DELETE FROM login_tokens WHERE token_hash = ? AND expires_at > ?").run(hash(t), iso());
  return Number(r.changes) === 1;
}

// Setup link: lets a phone log in once to save a passkey. Made on first start (no passkeys yet)
// or any time with:  docker exec tommy-attic node dist/cli.js setup-link
export function makeSetupCode(minutes = 30) {
  const code = randomBytes(24).toString("base64url");
  sqlite.prepare("UPDATE settings SET setup_code_hash = ?, setup_expires_at = ? WHERE id = 1").run(hash(code), iso(Date.now() + minutes * 60 * 1000));
  return code;
}
export function useSetupCode(code: string): "ok" | "invalid" | "expired" {
  const s = sqlite.prepare("SELECT setup_code_hash, setup_expires_at FROM settings WHERE id = 1").get() as { setup_code_hash: string | null; setup_expires_at: string | null };
  if (!s.setup_code_hash || s.setup_code_hash !== hash(code)) return "invalid";
  if (!s.setup_expires_at || Date.parse(s.setup_expires_at) < Date.now()) return "expired";
  const r = sqlite.prepare("UPDATE settings SET setup_code_hash = NULL, setup_expires_at = NULL WHERE id = 1 AND setup_code_hash = ?").run(hash(code));
  return Number(r.changes) === 1 ? "ok" : "invalid";
}

export const hasPasskey = () => !!sqlite.prepare("SELECT 1 FROM passkeys LIMIT 1").get();

// First start: nobody can log in yet, so print a setup link (also saved to DATA_DIR/setup-link.txt)
export function announceSetupIfNeeded() {
  if (hasPasskey()) return;
  const code = makeSetupCode(24 * 60);
  const base = (process.env.PUBLIC_URL ?? "http://localhost:8080").replace(/\/$/, "");
  const link = `${base}/setup?code=${code}`;
  writeFileSync(join(DATA_DIR, "setup-link.txt"), link + "\n");
  console.log("\n  First start: open this link on your phone to set up Face ID (works once, for 24 hours):\n  " + link + "\n");
}
