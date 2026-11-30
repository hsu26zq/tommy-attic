"use client";
import { supabase } from "./supabase";

// Calls the backend (Render) through this site's /api path, with the login token attached.
// onResponse: look at the reply's headers (e.g. whether a page list is only the changes)
export async function api<T = unknown>(path: string, opts: RequestInit & { onResponse?: (r: Response) => void } = {}): Promise<T> {
  const { onResponse, ...init } = opts;
  const call = (t?: string) =>
    fetch(`/api${path}`, {
      ...init,
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        ...(t ? { Authorization: `Bearer ${t}` } : {}),
        ...(init.headers ?? {}),
      },
    });
  const { data } = await supabase().auth.getSession();
  let token = data.session?.access_token;
  let res = await call(token);
  // A phone coming back to the tab can send an old login token once: refresh it and try again before giving up
  if (res.status === 401 && token) {
    const { data: fresh } = await supabase().auth.refreshSession().catch(() => ({ data: { session: null } }));
    if (fresh.session?.access_token) {
      token = fresh.session.access_token;
      res = await call(token);
    }
  }
  onResponse?.(res);
  if (res.status === 204) return undefined as T;
  // The login was ended elsewhere (signed out everywhere, or it expired): go back to the login screen
  // (at most once every 15 seconds, so a stubborn login can never bounce back and forth)
  if (res.status === 401 && token && typeof window !== "undefined" && !location.pathname.startsWith("/login") && Date.now() - Number(sessionStorage.getItem("ta_401") ?? 0) > 15_000) {
    sessionStorage.setItem("ta_401", String(Date.now()));
    await supabase().auth.signOut({ scope: "local" }).catch(() => {});
    location.replace(`/login?next=${encodeURIComponent(location.pathname)}`);
    return new Promise<T>(() => {}); // the page is leaving
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(body.error ?? `Request failed (${res.status})`) as Error & { status: number; body: unknown };
    err.status = res.status;
    err.body = body;
    throw err;
  }
  return body as T;
}

export type NoteSummary = {
  id: string;
  title: string;
  icon: string | null;
  parent_id: string | null;
  position: number;
  pinned: boolean;
  updated_at: string;
};

export type Note = NoteSummary & {
  content: unknown[];
  markdown: string;
  created_at: string;
  database_id: string | null;
  properties: Record<string, unknown>;
  ydoc: string | null;
};

export type ColumnType = "text" | "number" | "tags" | "select" | "status" | "url" | "checkbox" | "date";
export type OptionColor = "gray" | "brown" | "orange" | "yellow" | "green" | "blue" | "purple" | "pink" | "red";
export type ColumnOption = { name: string; color: OptionColor };
export type Column = { id: string; name: string; type: ColumnType; width?: number; options?: ColumnOption[] };
export type DbView = { layout?: "table" | "board" | "calendar" | "gallery"; groupBy?: string; dateBy?: string; filters?: { col: string; value: string }[]; sort?: { col: string; dir: 1 | -1 } };
export type Database = { id: string; note_id: string; columns: Column[]; view: DbView };
export type Row = { id: string; title: string; icon: string | null; properties: Record<string, unknown>; position: number };

export type Device = {
  id: string;
  name: string;
  approved: boolean;
  user_agent: string | null;
  created_at: string;
  last_seen_at: string;
};
