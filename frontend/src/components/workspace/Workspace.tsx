"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { isTrustedHere } from "@/lib/supabase";
import { api, type NoteSummary } from "@/lib/api";
import { useSession } from "@/lib/useSession";
import { onNotesChanged } from "@/lib/notesEvents";
import { checkDevice } from "@/lib/devices";
import Sidebar from "./Sidebar";
import Lamp from "./Lamp";
import SearchDialog from "./SearchDialog";
import Shortcuts from "./Shortcuts";
import { PanelIcon } from "./icons";
import { drawerOpen, drawerClose } from "@/lib/sounds";

type Ctx = { notes: NoteSummary[] | null; openSidebar: () => void; hidden: boolean; setHidden: (h: boolean) => void };
const WorkspaceCtx = createContext<Ctx>({ notes: null, openSidebar: () => {}, hidden: false, setHidden: () => {} });
const HIDDEN_KEY = "ta_side_hidden";
const LIST_KEY = "ta_pages";
export const useWorkspace = () => useContext(WorkspaceCtx);

export default function Workspace({ children }: { children: ReactNode }) {
  const { session, ready } = useSession();
  const shown = useRef(false);
  const router = useRouter();
  const [notes, setNotes] = useState<NoteSummary[] | null>(null);
  const [error, setError] = useState("");
  const [sideOpen, setSideOpen] = useState(false);
  const [hidden, setHiddenState] = useState(false);
  // right after hiding, the sidebar must not pop back as a floating panel just because the mouse is still on it
  const [noPeek, setNoPeek] = useState(false);
  useEffect(() => {
    if (!noPeek) return;
    // the floating peek is allowed again once the mouse has moved clearly away from where the sidebar was
    const off = (e: PointerEvent) => {
      if (e.clientX > 280) setNoPeek(false);
    };
    window.addEventListener("pointermove", off);
    return () => window.removeEventListener("pointermove", off);
  }, [noPeek]);
  const setHidden = useCallback((h: boolean) => {
    if (h) setNoPeek(true);
    (h ? drawerClose : drawerOpen)();
    setHiddenState(h);
    try {
      localStorage.setItem(HIDDEN_KEY, h ? "1" : "");
    } catch {}
  }, []);

  // Remember whether the sidebar was hidden; Ctrl/⌘ + \ hides or shows it
  useEffect(() => {
    try {
      setHiddenState(localStorage.getItem(HIDDEN_KEY) === "1");
    } catch {}
  }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "\\") {
        e.preventDefault();
        setHidden(!hidden);
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [hidden, setHidden]);

  useEffect(() => {
    if (ready && !session && !location.pathname.startsWith("/login")) router.replace(`/login?next=${encodeURIComponent(location.pathname)}`);
  }, [ready, session, router]);

  // Show the last page list right away (kept on this device; only for this tab on untrusted ones), then refresh
  useEffect(() => {
    try {
      const saved = (isTrustedHere() ? localStorage : sessionStorage).getItem(LIST_KEY);
      if (saved) setNotes((cur) => cur ?? JSON.parse(saved));
    } catch {}
  }, []);

  const listedAt = useRef<string | null>(null);
  const listRef = useRef<NoteSummary[] | null>(null);
  const load = useCallback(async () => {
    try {
      const store = isTrustedHere() ? localStorage : sessionStorage;
      listedAt.current ??= store.getItem(`${LIST_KEY}:at`);
      listRef.current ??= (() => {
        try {
          return JSON.parse(store.getItem(LIST_KEY) ?? "null");
        } catch {
          return null;
        }
      })();
      // with a list already here, ask only for what changed since (servers that can't, send the full list)
      const have = listRef.current;
      let delta = false;
      let at: string | null = null;
      const rows = await api<(NoteSummary & { deleted_at?: string | null; database_id?: string | null })[]>(have && listedAt.current ? `/notes?since=${encodeURIComponent(listedAt.current)}` : "/notes", {
        onResponse: (r) => {
          delta = r.headers.get("X-List-Delta") === "1";
          at = r.headers.get("X-Listed-At");
        },
      });
      let list: NoteSummary[];
      if (delta && have) {
        const byId = new Map(have.map((n) => [n.id, n]));
        for (const r of rows) {
          if (r.deleted_at || r.database_id) byId.delete(r.id);
          else {
            const { deleted_at, database_id, ...summary } = r;
            void deleted_at;
            void database_id;
            byId.set(r.id, summary);
          }
        }
        list = [...byId.values()].sort((a, b) => a.position - b.position);
        if (!rows.length && list.length === have.length) list = have; // nothing changed: same list, no redraw
      } else list = rows;
      listRef.current = list;
      listedAt.current = at;
      setNotes(list);
      try {
        store.setItem(LIST_KEY, JSON.stringify(list));
        if (at) store.setItem(`${LIST_KEY}:at`, at);
        else store.removeItem(`${LIST_KEY}:at`);
      } catch {}
      // trusted device: keep every page available offline (quietly, in the background)
      setTimeout(() => import("@/lib/offlineCopy").then((m) => m.keepOfflineCopy(list)).catch(() => {}), 3000);
      setError("");
    } catch (e) {
      setError((e as { status?: number }).status === 403 ? "This account isn't the owner." : (e as Error).message);
    }
  }, []);

  useEffect(() => {
    if (!session) return;
    checkDevice();
    load();
    return onNotesChanged(load);
  }, [session, load]);

  // one stable value, so pages and links only redraw when something they use changes
  const ctxValue = useMemo(() => ({ notes, openSidebar: () => { drawerOpen(); setSideOpen(true); }, hidden, setHidden }), [notes, hidden, setHidden]);

  // once the page is showing, keep it on screen while the login refreshes (no blank flash that looks like a reload)
  if (session) shown.current = true;
  if (!ready || (!session && !shown.current)) return null;

  return (
    <WorkspaceCtx.Provider value={ctxValue}>
      <div className={`app ${hidden ? "side-hidden" : ""} ${noPeek ? "no-peek" : ""}`}>
        <div className="side-peek" aria-hidden />
        <Sidebar notes={notes} open={sideOpen} onClose={(silent) => { if (!silent && sideOpen) drawerClose(); setSideOpen(false); }} onHide={() => setHidden(true)} />
        <Lamp />
        <main className="main">
          {error && <div className="banner">{error}</div>}
          {children}
        </main>
      </div>
      <SearchDialog />
        <Shortcuts />
    </WorkspaceCtx.Provider>
  );
}

// The thin bar at the top of each page: sidebar button (when hidden, or on phones), actions on the right.
export function Topbar({ children }: { children?: ReactNode }) {
  const { openSidebar, hidden, setHidden } = useWorkspace();
  return (
    <div className="topbar">
      <button className="icon-btn menu-btn" onClick={openSidebar} aria-label="Show sidebar"><PanelIcon /></button>
      {hidden && <button className="icon-btn show-side" onClick={() => setHidden(false)} title={"Show sidebar (Ctrl+\\)"}><PanelIcon /></button>}
      <div className="top-space" />
      <div className="top-actions">{children}</div>
    </div>
  );
}
