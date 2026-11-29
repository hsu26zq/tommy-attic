"use client";
import { LOCAL } from "@/lib/supabase";
import { pageFlip, trashToss, trashOpen } from "@/lib/sounds";
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { api, type NoteSummary } from "@/lib/api";
import { notesChanged, openSearch } from "@/lib/notesEvents";
import { copyText, downloadMarkdown, toast } from "@/lib/exportNote";
import MoveDialog from "./MoveDialog";
import { cancelPrefetch, forgetNote, prefetchNote } from "@/lib/noteCache";
import { PageGlyph, PanelIcon } from "./icons";

const EXPANDED_KEY = "ta_expanded";
type Zone = "before" | "inside" | "after";

function loadExpanded(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(EXPANDED_KEY) ?? "[]"));
  } catch {
    return new Set();
  }
}

// Pages inside a page slide open and closed (they stay drawn only while open or closing)
function Kids({ open, children }: { open: boolean; children: () => React.ReactNode }) {
  const [shown, setShown] = useState(open);
  const [expanded, setExpanded] = useState(open);
  useEffect(() => {
    if (open) {
      setShown(true);
      const r = requestAnimationFrame(() => requestAnimationFrame(() => setExpanded(true)));
      return () => cancelAnimationFrame(r);
    }
    setExpanded(false);
    const t = setTimeout(() => setShown(false), 200);
    return () => clearTimeout(t);
  }, [open]);
  if (!shown) return null;
  return (
    <div className={`tree-kids ${expanded ? "open" : ""}`}>
      <div className="tree-kids-inner">{children()}</div>
    </div>
  );
}

export default function Sidebar({ notes, open, onClose, onHide }: { notes: NoteSummary[] | null; open: boolean; onClose: (silent?: boolean) => void; onHide: () => void }) {
  const router = useRouter();
  const path = usePathname();
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [moving, setMoving] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [drop, setDrop] = useState<{ id: string; zone: Zone } | null>(null);
  const [overTrash, setOverTrash] = useState(false);
  const press = useRef<ReturnType<typeof setTimeout> | null>(null);
  // several pages picked at once: Ctrl/⌘-click, Shift-click, or a box dragged from a blank spot
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const anchor = useRef<string | null>(null);
  const [box, setBox] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const treeRef = useRef<HTMLDivElement>(null);
  const skipClick = useRef(false);

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    window.addEventListener("click", close);
    window.addEventListener("scroll", close, true);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [menu]);

  useEffect(() => setExpanded(loadExpanded()), []);
  useEffect(() => onClose(true), [path]); // eslint-disable-line react-hooks/exhaustive-deps

  const byId = useMemo(() => new Map((notes ?? []).map((n) => [n.id, n])), [notes]);
  const children = useMemo(() => {
    const map = new Map<string | null, NoteSummary[]>();
    for (const n of notes ?? []) {
      const k = n.parent_id ?? null;
      map.set(k, [...(map.get(k) ?? []), n]);
    }
    for (const list of map.values()) list.sort((a, b) => a.position - b.position);
    return map;
  }, [notes]);
  const pinned = useMemo(() => (notes ?? []).filter((n) => n.pinned), [notes]);

  // Keep the open page's parents expanded
  useEffect(() => {
    const id = path.startsWith("/edit/") ? path.split("/")[2] : null;
    if (!id || !notes) return;
    let cur = byId.get(id)?.parent_id;
    const add: string[] = [];
    while (cur) {
      add.push(cur);
      cur = byId.get(cur)?.parent_id;
    }
    if (add.length) setExpanded((s) => new Set([...s, ...add]));
  }, [path, notes, byId]);

  function saveExpanded(next: Set<string>) {
    try {
      localStorage.setItem(EXPANDED_KEY, JSON.stringify([...next]));
    } catch {}
  }

  function toggle(id: string) {
    setExpanded((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      saveExpanded(next);
      return next;
    });
  }

  function expand(id: string) {
    setExpanded((s) => {
      const next = new Set([...s, id]);
      saveExpanded(next);
      return next;
    });
  }

  async function create(parent_id: string | null, position?: number) {
    pageFlip();
    const note = await api<NoteSummary>("/notes", { method: "POST", body: JSON.stringify({ parent_id, position }) });
    if (parent_id) expand(parent_id);
    notesChanged();
    router.push(`/edit/${note.id}`);
  }

  // "+" on a page makes a new page right below it, at the same level
  function addBelow(n: NoteSummary) {
    const sibs = children.get(n.parent_id ?? null) ?? [];
    const next = sibs[sibs.findIndex((s) => s.id === n.id) + 1];
    create(n.parent_id ?? null, next ? (n.position + next.position) / 2 : n.position + 1);
  }

  const patch = async (id: string, body: Record<string, unknown>) => {
    await api(`/notes/${id}`, { method: "PATCH", body: JSON.stringify(body) });
    forgetNote(id);
    notesChanged();
  };

  async function trash(id: string) {
    trashToss();
    await api(`/notes/${id}`, { method: "DELETE" });
    forgetNote(id);
    notesChanged();
    const wasOpen = path.startsWith(`/edit/${id}`);
    if (wasOpen) router.replace("/edit");
    toast("Moved to trash", {
      label: "Undo",
      run: async () => {
        await api(`/notes/${id}/restore`, { method: "POST" });
        notesChanged();
        if (wasOpen) router.push(`/edit/${id}`);
      },
    });
  }

  async function duplicate(id: string) {
    const copy = await api<NoteSummary>(`/notes/${id}/duplicate`, { method: "POST" });
    notesChanged();
    router.push(`/edit/${copy.id}`);
  }

  // ---------- several pages at once ----------
  // pages in the order they appear in the tree (only the ones you can see)
  function visibleOrder(): string[] {
    const out: string[] = [];
    const walk = (parent: string | null) => {
      for (const n of children.get(parent) ?? []) {
        out.push(n.id);
        if (expanded.has(n.id)) walk(n.id);
      }
    };
    walk(null);
    return out;
  }

  // Ctrl/⌘-click adds or removes a page; Shift-click takes every page between the last pick and this one
  function pick(e: React.MouseEvent, id: string): boolean {
    if (e.metaKey || e.ctrlKey) {
      e.preventDefault();
      setSelected((s) => {
        const next = new Set(s);
        // the open page counts as picked when you start a selection from it
        if (!next.size && path === `/edit/${id}`) return next.add(id), next;
        if (!next.size) {
          const open = path.startsWith("/edit/") ? path.split("/")[2] : null;
          if (open && byId.has(open)) next.add(open);
        }
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
      anchor.current = id;
      return true;
    }
    if (e.shiftKey) {
      e.preventDefault();
      const order = visibleOrder();
      const from = anchor.current ?? (path.startsWith("/edit/") ? path.split("/")[2] : id);
      const a = order.indexOf(from);
      const b = order.indexOf(id);
      if (a >= 0 && b >= 0) setSelected(new Set(order.slice(Math.min(a, b), Math.max(a, b) + 1)));
      else setSelected(new Set([id]));
      return true;
    }
    if (selected.size) setSelected(new Set());
    anchor.current = id;
    return false;
  }

  // Box select: press on a blank spot (beside a page's name, or below the list) and drag
  function boxStart(e: React.PointerEvent) {
    if (e.button !== 0 || e.pointerType !== "mouse") return;
    const t = e.target as HTMLElement;
    if (t.closest("button, input, .tree-title, .tree-slot")) return; // names, icons and buttons keep their own jobs
    const tree = treeRef.current;
    if (!tree) return;
    e.preventDefault(); // no page drag, no text selection
    const origin = tree.getBoundingClientRect();
    const sx = e.clientX - origin.left + tree.scrollLeft;
    const sy = e.clientY - origin.top + tree.scrollTop;
    const keep = e.ctrlKey || e.metaKey ? new Set(selected) : new Set<string>();
    let moved = false;
    const move = (ev: PointerEvent) => {
      const x = ev.clientX - origin.left + tree.scrollLeft;
      const y = ev.clientY - origin.top + tree.scrollTop;
      if (!moved && Math.hypot(x - sx, y - sy) < 4) return;
      moved = true;
      const b = { x: Math.min(sx, x), y: Math.min(sy, y), w: Math.abs(x - sx), h: Math.abs(y - sy) };
      setBox(b);
      const next = new Set(keep);
      tree.querySelectorAll<HTMLElement>(".tree-item[data-id][data-tree]").forEach((el) => {
        const r = el.getBoundingClientRect();
        const top = r.top - origin.top + tree.scrollTop;
        const left = r.left - origin.left + tree.scrollLeft;
        if (top < b.y + b.h && top + r.height > b.y && left < b.x + b.w && left + r.width > b.x) next.add(el.dataset.id!);
      });
      setSelected(next);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setBox(null);
      if (moved) skipClick.current = true; // the click that ends a box doesn't open a page
      else if (!t.closest(".tree-item")) setSelected(new Set()); // a plain click on empty space clears
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }

  // Esc clears; Delete / Backspace sends the picked pages to Trash
  useEffect(() => {
    if (!selected.size) return;
    const key = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement)?.closest?.("input, textarea, [contenteditable=true]");
      if (e.key === "Escape") setSelected(new Set());
      else if ((e.key === "Delete" || e.key === "Backspace") && !typing) {
        e.preventDefault();
        trashMany([...selected]);
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  // the pages a gesture acts on: all picked pages if this one is picked, else just this one;
  // a page whose parent is also picked moves along with its parent
  function group(id: string): string[] {
    if (!selected.has(id)) return [id];
    const ids = [...selected].filter((x) => byId.has(x));
    return ids.filter((x) => !ids.some((p) => p !== x && isInside(x, p)));
  }

  async function trashMany(ids: string[]) {
    if (ids.length === 1) return trash(ids[0]);
    const top = ids.filter((x) => !ids.some((p) => p !== x && isInside(x, p)));
    trashToss();
    await Promise.all(top.map((id) => api(`/notes/${id}`, { method: "DELETE" })));
    top.forEach(forgetNote);
    setSelected(new Set());
    notesChanged();
    const open = path.startsWith("/edit/") ? path.split("/")[2] : null;
    const wasOpen = open && ids.some((id) => isInside(open, id));
    if (wasOpen) router.replace("/edit");
    toast(`Moved ${top.length} pages to trash`, {
      label: "Undo",
      run: async () => {
        await Promise.all(top.map((id) => api(`/notes/${id}/restore`, { method: "POST" })));
        notesChanged();
      },
    });
  }

  // ---------- drag pages to reorder, or drop onto a page to put it inside ----------
  function isInside(id: string, ancestor: string) {
    let cur: string | null | undefined = id;
    while (cur) {
      if (cur === ancestor) return true;
      cur = byId.get(cur)?.parent_id;
    }
    return false;
  }

  const dragging = dragId ? group(dragId) : [];
  function onDragOver(e: React.DragEvent, target: NoteSummary) {
    if (!dragId || dragging.some((d) => d === target.id || isInside(target.id, d))) return;
    e.preventDefault();
    e.stopPropagation();
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const y = (e.clientY - r.top) / r.height;
    const zone: Zone = y < 0.28 ? "before" : y > 0.72 ? "after" : "inside";
    if (drop?.id !== target.id || drop.zone !== zone) setDrop({ id: target.id, zone });
  }

  async function onDrop(e: React.DragEvent) {
    e.preventDefault();
    e.stopPropagation();
    const d = drop;
    const ids = dragging;
    setDrop(null);
    setDragId(null);
    if (!d || !ids.length) return;
    const target = byId.get(d.id);
    if (!target) return;
    // keep the moved pages in the order they had in the tree
    const order = visibleOrder();
    const moving = [...ids].sort((a, b) => order.indexOf(a) - order.indexOf(b));
    const place = async (parent: string | null, from: number, to: number | null) => {
      const step = to === null ? 1 : (to - from) / (moving.length + 1);
      for (let i = 0; i < moving.length; i++) await patch(moving[i], { parent_id: parent, position: from + step * (i + 1) });
    };
    if (moving.length > 1) setSelected(new Set());
    if (d.zone === "inside") {
      const kids = (children.get(target.id) ?? []).filter((n) => !moving.includes(n.id));
      expand(target.id);
      return place(target.id, kids.at(-1)?.position ?? 0, null);
    }
    const siblings = (children.get(target.parent_id ?? null) ?? []).filter((n) => !moving.includes(n.id));
    const i = siblings.findIndex((n) => n.id === target.id);
    if (d.zone === "before") {
      const prev = siblings[i - 1];
      return place(target.parent_id ?? null, prev ? prev.position : target.position - 1, target.position);
    }
    const next = siblings[i + 1];
    return place(target.parent_id ?? null, target.position, next ? next.position : null);
  }

  // Right-click (or long-press on a phone) a page for its actions
  const menuProps = (id: string) => ({
    onContextMenu: (e: React.MouseEvent) => {
      e.preventDefault();
      setMenu({ id, x: e.clientX, y: e.clientY });
    },
    onTouchStart: (e: React.TouchEvent) => {
      const t = e.touches[0];
      press.current = setTimeout(() => setMenu({ id, x: t.clientX, y: t.clientY }), 500);
    },
    onTouchEnd: () => press.current && clearTimeout(press.current),
    onTouchMove: () => press.current && clearTimeout(press.current),
  });

  function row(n: NoteSummary, depth: number, inTree: boolean) {
    const kids = inTree ? (children.get(n.id)?.length ?? 0) : 0;
    const isOpen = expanded.has(n.id);
    const zone = inTree && drop?.id === n.id ? drop.zone : null;
    return (
      <div
        className={`tree-item ${path === `/edit/${n.id}` ? "active" : ""} ${zone ? `drop-${zone}` : ""} ${dragId && dragging.includes(n.id) ? "dragging" : ""} ${selected.has(n.id) ? "selected" : ""}`}
        data-id={n.id}
        data-tree={inTree ? "1" : undefined}
        onPointerDown={inTree ? boxStart : undefined}
        style={{ paddingLeft: 6 + depth * 14 }}
        draggable={inTree && renaming !== n.id}
        onDragStart={(e) => {
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/plain", n.id);
          setDragId(n.id);
        }}
        onDragEnd={() => {
          setDragId(null);
          setDrop(null);
        }}
        onDragOver={inTree ? (e) => onDragOver(e, n) : undefined}
        onDrop={inTree ? onDrop : undefined}
        {...menuProps(n.id)}
      >
        {/* the icon; hovering a page that has pages inside swaps it for the arrow that opens them */}
        <span className={`tree-slot ${inTree && kids ? "has-kids" : ""}`}>
          <span className="tree-icon">{n.icon || <PageGlyph />}</span>
          {inTree && kids > 0 && (
            <button className={`chev ${isOpen ? "open" : ""}`} onClick={() => toggle(n.id)} aria-label={isOpen ? "Hide pages inside" : "Show pages inside"}>
              ›
            </button>
          )}
        </span>
        {renaming === n.id ? (
          <input
            className="tree-rename"
            autoFocus
            defaultValue={n.title === "Untitled" ? "" : n.title}
            placeholder="Untitled"
            onFocus={(e) => e.currentTarget.select()}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
              if (e.key === "Escape") setRenaming(null);
            }}
            onBlur={(e) => {
              const title = e.currentTarget.value.trim() || "Untitled";
              setRenaming(null);
              if (title !== n.title) patch(n.id, { title });
            }}
          />
        ) : (
          <Link href={`/edit/${n.id}`} className="tree-link" draggable={false} onClick={(e) => {
            if (skipClick.current) { skipClick.current = false; e.preventDefault(); return; }
            if (inTree && pick(e, n.id)) return;
            if (path !== `/edit/${n.id}`) pageFlip();
          }} onMouseEnter={() => prefetchNote(n.id)} onMouseLeave={cancelPrefetch}>
            <span className="tree-title">{n.title || "Untitled"}</span>
          </Link>
        )}
        {inTree && <button className="tree-add" onClick={() => addBelow(n)} title="Add a page below">+</button>}
      </div>
    );
  }

  function tree(parent: string | null, depth: number): React.ReactNode {
    return (children.get(parent) ?? []).map((n) => (
      <div key={n.id}>
        {row(n, depth, true)}
        {(children.get(n.id)?.length ?? 0) > 0 && <Kids open={expanded.has(n.id)}>{() => tree(n.id, depth + 1)}</Kids>}
      </div>
    ));
  }

  const target = menu ? byId.get(menu.id) : null;
  const many = menu && selected.has(menu.id) && selected.size > 1 ? group(menu.id) : null;
  const act = (fn: () => void) => () => {
    setMenu(null);
    fn();
  };

  return (
    <>
      <div className={`sidebar-backdrop ${open ? "show" : ""}`} onClick={() => onClose()} />
      <aside className={`sidebar ${open ? "open" : ""}`}>
        <div className="side-actions">
          <div className="side-row">
            <button className="side-btn" onClick={openSearch}>
              <span className="side-ico" aria-hidden>
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
              </span>
              <span style={{ flex: 1 }}>Search</span>
            </button>
            <button className="icon-btn hide-side" onClick={onHide} title={"Hide sidebar (Ctrl+\\)"}>
              <PanelIcon open />
            </button>
          </div>
          <button className="side-btn" onClick={() => create(null)}>
            <span className="side-ico" aria-hidden>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4z" /></svg>
            </span>
            <span style={{ flex: 1 }}>New page</span>
          </button>
        </div>
        <div
          className="tree"
          ref={treeRef}
          onPointerDown={(e) => { if (e.target === e.currentTarget) boxStart(e); }}
          onDragOver={(e) => dragId && e.preventDefault()}
          onDrop={(e) => {
            // Dropped on the empty space below the list: move to the end, top level
            if (!dragId) return;
            e.preventDefault();
            const ids = dragging;
            const top = (children.get(null) ?? []).filter((n) => !ids.includes(n.id));
            const last = top.at(-1)?.position ?? 0;
            ids.forEach((id, i) => patch(id, { parent_id: null, position: last + i + 1 }));
            if (ids.length > 1) setSelected(new Set());
            setDragId(null);
            setDrop(null);
          }}
        >
          {notes === null ? (
            <div className="side-skel" aria-busy="true">
              <div className="skel" /><div className="skel" /><div className="skel" />
            </div>
          ) : notes.length === 0 ? null : (
            <>
              {pinned.length > 0 && (
                <>
                  <div className="side-label">Pinned</div>
                  {pinned.map((n) => <div key={n.id}>{row(n, 0, false)}</div>)}
                  <div className="side-label">Pages</div>
                </>
              )}
              {tree(null, 0)}
            </>
          )}
          {box && <div className="tree-box" style={{ left: box.x, top: box.y, width: box.w, height: box.h }} />}
        </div>
        <div className="side-bottom">
          <Link
            href="/edit/trash"
            onClick={() => { if (path !== "/edit/trash") trashOpen(); }}
            className={`side-link ${path === "/edit/trash" ? "active" : ""} ${overTrash ? "trash-over" : ""}`}
            onDragOver={(e) => {
              if (!dragId) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = "move";
              if (!overTrash) setOverTrash(true);
            }}
            onDragLeave={() => setOverTrash(false)}
            onDrop={(e) => {
              e.preventDefault();
              setOverTrash(false);
              const ids = dragging;
              setDragId(null);
              setDrop(null);
              if (ids.length) trashMany(ids);
            }}
          >
            Trash
          </Link>
          {LOCAL && (
            <Link href="/edit/settings" className={`side-link ${path === "/edit/settings" ? "active" : ""}`}>
              Settings
            </Link>
          )}
        </div>
      </aside>
      {menu && many && (
        <div className="context-menu" style={{ left: Math.min(menu.x, window.innerWidth - 220), top: Math.max(8, Math.min(menu.y, window.innerHeight - 200)) }} onClick={(e) => e.stopPropagation()}>
          <div className="menu-head">{selected.size} pages</div>
          <button onClick={act(() => Promise.all(many.map((id) => patch(id, { pinned: !many.every((x) => byId.get(x)?.pinned) }))))}>{many.every((x) => byId.get(x)?.pinned) ? "Unpin" : "Pin"}</button>
          <button onClick={act(() => setMoving(many.join(",")))}>Move to</button>
          <button onClick={act(() => setSelected(new Set()))}>Clear selection</button>
          <div className="menu-sep" />
          <button className="danger" onClick={act(() => trashMany(many))}>Delete {many.length} pages</button>
        </div>
      )}
      {menu && target && !many && (
        <div className="context-menu" style={{ left: Math.min(menu.x, window.innerWidth - 220), top: Math.max(8, Math.min(menu.y, window.innerHeight - 400)) }} onClick={(e) => e.stopPropagation()}>
          <button onClick={act(() => patch(target.id, { pinned: !target.pinned }))}>{target.pinned ? "Unpin" : "Pin"}</button>
          <button onClick={act(() => setRenaming(target.id))}>Rename</button>
          <button onClick={act(() => duplicate(target.id))}>Duplicate</button>
          <div className="menu-sep" />
          <button onClick={act(async () => toast((await copyText(`${location.origin}/edit/${target.id}`)) ? "Link copied" : "Couldn't copy"))}>Copy link</button>
          <button onClick={act(() => downloadMarkdown(target.id))}>Export as Markdown</button>
          <button onClick={act(() => router.push(`/edit/${target.id}?print=1`))}>Export as PDF</button>
          <div className="menu-sep" />
          <button onClick={act(() => router.push(`/edit/${target.id}?history=1`))}>Version history</button>
          <button onClick={act(() => setMoving(target.id))}>Move to</button>
          <button className="danger" onClick={act(() => trash(target.id))}>Delete</button>
        </div>
      )}
      {moving && <MoveDialog noteIds={moving.split(",")} onClose={() => { setMoving(null); setSelected(new Set()); }} />}
    </>
  );
}
