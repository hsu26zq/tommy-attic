"use client";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

// Where the login session is kept depends on whether this device is trusted:
//  - trusted device  → localStorage   (stays logged in)
//  - anything else   → sessionStorage (gone when the browser closes)
// Unknown devices start in the safe mode automatically. There's no checkbox to misclick.
const TRUST_FLAG = "ta_trusted";

export function isTrustedHere(): boolean {
  try {
    return localStorage.getItem(TRUST_FLAG) === "1";
  } catch {
    return false;
  }
}

const smartStorage = {
  getItem: (key: string) => {
    try {
      return (isTrustedHere() ? localStorage : sessionStorage).getItem(key);
    } catch {
      return null;
    }
  },
  setItem: (key: string, value: string) => {
    try {
      (isTrustedHere() ? localStorage : sessionStorage).setItem(key, value);
    } catch {}
  },
  removeItem: (key: string) => {
    try {
      localStorage.removeItem(key);
      sessionStorage.removeItem(key);
    } catch {}
  },
};

// Self-hosted build (NEXT_PUBLIC_MODE=local): the app's own server does login and files.
// The few client calls the app makes are answered by a small local client with the same shape,
// so pages and components don't need two versions.
export const LOCAL = process.env.NEXT_PUBLIC_MODE === "local";

let client: SupabaseClient | null = null;

export function supabase(): SupabaseClient {
  if (LOCAL) return localClient() as unknown as SupabaseClient;
  if (!client) {
    client = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_KEY!, {
      auth: {
        storage: smartStorage,
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        experimental: { passkey: true },
      },
    });
  }
  return client;
}

type LocalSession = { access_token: string; user: { id: string; email: string } };
const SESSION_KEY = "sb-local-auth-token"; // "sb-" so trust changes move it like before
let local: ReturnType<typeof makeLocal> | null = null;
const localClient = () => (local ??= makeLocal());

function makeLocal() {
  const listeners = new Set<(event: string, s: LocalSession | null) => void>();
  const read = (): LocalSession | null => {
    try {
      const v = smartStorage.getItem(SESSION_KEY);
      return v ? (JSON.parse(v) as LocalSession) : null;
    } catch {
      return null;
    }
  };
  const save = (token: string | null, event: string) => {
    const s = token ? { access_token: token, user: { id: "owner", email: "owner@self-hosted" } } : null;
    if (s) smartStorage.setItem(SESSION_KEY, JSON.stringify(s));
    else smartStorage.removeItem(SESSION_KEY);
    listeners.forEach((l) => l(event, s));
    return s;
  };
  const call = async <T,>(path: string, body?: unknown, token?: string): Promise<T> => {
    const res = await fetch(`/api${path}`, {
      method: body === undefined ? "GET" : "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j.error ?? `Request failed (${res.status})`);
    return j as T;
  };
  const wrap = async <T,>(f: () => Promise<T>) => {
    try {
      return { data: await f(), error: null };
    } catch (e) {
      return { data: null, error: e as Error };
    }
  };
  const passkey = {
    startAuthentication: () => wrap(() => call<{ options: unknown; challenge_id: string }>("/login/passkey/start", {})),
    verifyAuthentication: ({ challengeId, credential }: { challengeId: string; credential: unknown }) =>
      wrap(async () => {
        const { session } = await call<{ session: { access_token: string } }>("/login/passkey/verify", { challengeId, credential });
        return save(session.access_token, "SIGNED_IN");
      }),
  };
  return {
    auth: {
      passkey,
      getSession: async () => ({ data: { session: read() }, error: null }),
      refreshSession: async () => {
        const s = read();
        if (!s) return { data: { session: null }, error: null };
        try {
          await call("/login/session", undefined, s.access_token);
          return { data: { session: s }, error: null };
        } catch {
          return { data: { session: null }, error: null };
        }
      },
      onAuthStateChange: (cb: (event: string, s: LocalSession | null) => void) => {
        listeners.add(cb);
        return { data: { subscription: { unsubscribe: () => listeners.delete(cb) } } };
      },
      signOut: async () => {
        const s = read();
        if (s) await call("/login/logout", {}, s.access_token).catch(() => {});
        save(null, "SIGNED_OUT");
        return { error: null };
      },
      // one-time token from the QR sign-in or a setup link
      verifyOtp: ({ token_hash }: { token_hash: string }) =>
        wrap(async () => {
          const { session } = await call<{ session: { access_token: string } }>("/login/exchange", { token: token_hash });
          return save(session.access_token, "SIGNED_IN");
        }),
      registerPasskey: () =>
        wrap(async () => {
          const token = read()?.access_token;
          const { startRegistration } = await import("@simplewebauthn/browser");
          const start = await call<{ options: unknown; challenge_id: string }>("/login/passkey/register/start", {}, token);
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const credential = await startRegistration({ optionsJSON: start.options as any });
          const name = /iPhone/.test(navigator.userAgent) ? "iPhone" : /Android/.test(navigator.userAgent) ? "Android" : "This device";
          return call("/login/passkey/register/verify", { challengeId: start.challenge_id, credential, name }, token);
        }),
    },
  };
}

// Move the current session between storages when trust changes.
export function setTrustedHere(trusted: boolean) {
  try {
    const moving: [string, string][] = [];
    const from = trusted ? sessionStorage : localStorage;
    for (let i = 0; i < from.length; i++) {
      const k = from.key(i)!;
      if (k.startsWith("sb-")) moving.push([k, from.getItem(k)!]);
    }
    if (trusted) localStorage.setItem(TRUST_FLAG, "1");
    else {
      localStorage.removeItem(TRUST_FLAG);
      localStorage.removeItem("ta_pages"); // the saved page list stays only on trusted devices
    }
    const to = trusted ? localStorage : sessionStorage;
    for (const [k, v] of moving) {
      to.setItem(k, v);
      from.removeItem(k);
    }
  } catch {}
}
