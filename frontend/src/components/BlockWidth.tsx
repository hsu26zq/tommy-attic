"use client";
import { useEffect, useMemo, useRef, useState } from "react";

// Side handles for big blocks (image, video, code, PDF, embed, table, database).
// Drag either handle: the block grows or shrinks evenly on both sides and stays centred.
// Widths snap in quarter-page steps (½, ¾, full, 1¼ …) and can go wider than the page, up to the window.
// Saved per block in the page's properties (__widths: { blockId: factor }), so every device shows the same.
const TYPES = ["image", "video", "codeBlock", "pdf", "embed", "table", "database", "drawing"];
// column rows sit straight in the page (no block wrapper), so they are found and sized separately
const ROW = (id: string) => `.bn-block-column-list[data-id="${id}"]`;
const STEP = 0.25;
const MIN = 0.5;

export type Widths = Record<string, number>;

const sel = (id: string) => `.bn-block-outer[data-id="${id}"] > .bn-block > .bn-block-content, .bn-block-outer[data-id="${id}"] > .bn-block > .react-renderer > .bn-block-content`;
const CONTENT = ":scope > .bn-block > .bn-block-content, :scope > .bn-block > .react-renderer > .bn-block-content";
// the widest a block may go: the writing area minus a little room on each side
const LIMIT = "calc(100vw - var(--side-w) - 72px)";

function rule(id: string, f: number) {
  const w = `min(calc(100% * ${f}), ${LIMIT})`;
  const both = [...sel(id).split(", "), ROW(id)];
  const inner = (x: string) => both.map((b) => `${b} ${x}`).join(", ");
  return `${both.join(", ")} { width: ${w} !important; max-width: none !important; margin-left: calc((100% - ${w}) / 2) !important; margin-right: 0 !important; }
${[".bn-visual-media-wrapper", ".bn-file-block-content-wrapper", ".pdf-viewer", ".embed", ".db-scroll", ".tableWrapper", ".drawing"].map(inner).join(", ")} { width: 100% !important; max-width: 100% !important; }
${[".db-scroll", ".tableWrapper"].map(inner).join(", ")} { overflow-x: auto !important; margin-left: 0 !important; }
${[".tableWrapper table", ".db-scroll .db-table"].map(inner).join(", ")} { min-width: 100% !important; }`; // a widened table really gets wider
}

// The part of a block you can see: a table narrower than its block ends at its own edge (plus its "add column" strip)
function visible(content: HTMLElement): DOMRect {
  const r = content.getBoundingClientRect();
  const t = content.querySelector(".tableWrapper table, .db-scroll .db-table") as HTMLElement | null;
  if (!t) return r;
  const right = Math.min(r.right, t.getBoundingClientRect().right + 22);
  return new DOMRect(r.left, r.top, right - r.left, r.height);
}

export default function BlockWidth({ widths, onSave }: { widths: Widths; onSave: (w: Widths) => void }) {
  const [live, setLive] = useState<Widths>({});
  const [hover, setHover] = useState<{ id: string; rect: DOMRect } | null>(null);
  const drag = useRef<{ id: string } | null>(null);
  const all = { ...widths, ...live };
  const css = useMemo(() => Object.entries(all).filter(([, f]) => f && f !== 1).map(([id, f]) => rule(id, f)).join("\n"), [JSON.stringify(all)]); // eslint-disable-line react-hooks/exhaustive-deps

  // which big block is under the mouse (top-level blocks only, not inside columns)
  useEffect(() => {
    // find by position, not by what's under the mouse: video frames swallow the mouse,
    // and the handles sit just outside the block, so the strip beside it counts too
    const find = (e: { clientX: number; clientY: number }) => {
      if (drag.current) return;
      const blocks = document.querySelectorAll(".bn-editor > .bn-block-group > .bn-block-outer, .bn-editor > .bn-block-group > .bn-block-column-list");
      for (const block of blocks as NodeListOf<HTMLElement>) {
        const isRow = block.classList.contains("bn-block-column-list");
        const content = isRow ? block : (block.querySelector(CONTENT) as HTMLElement | null);
        if (!content || (!isRow && !TYPES.includes(content.dataset.contentType || ""))) continue;
        if (!isRow && content.querySelector(".pdf-desk")) continue; // a minimised PDF is just an icon: nothing to widen
        const r = visible(content);
        if (e.clientY >= r.top && e.clientY <= r.bottom && e.clientX >= r.left - 40 && e.clientX <= r.right + 40) {
          setHover((h) => (h && h.id === block.dataset.id && h.rect.width === r.width && h.rect.top === r.top ? h : { id: block.dataset.id!, rect: r }));
          return;
        }
      }
      setHover((h) => (h ? null : h));
    };
    const hide = () => !drag.current && setHover(null);
    window.addEventListener("pointermove", find);
    // a click can change a block's size (e.g. minimising a PDF): drop the handles until the pointer moves again
    window.addEventListener("click", hide, true);

    window.addEventListener("scroll", hide, true);
    return () => {
      window.removeEventListener("pointermove", find);
      window.removeEventListener("click", hide, true);
      window.removeEventListener("scroll", hide, true);
    };
  }, []);

  function start(side: number, e: React.PointerEvent) {
    if (!hover) return;
    e.preventDefault();
    e.stopPropagation();
    const id = hover.id;
    const row = document.querySelector(ROW(id)) as HTMLElement | null;
    const outer = row ? (row.parentElement as HTMLElement) : (document.querySelector(`.bn-block-outer[data-id="${id}"]`) as HTMLElement | null);
    const content = row ?? (outer?.querySelector(CONTENT) as HTMLElement | null);
    if (!outer || !content) return;
    const col = outer.getBoundingClientRect().width; // 100% = the page column
    const main = document.querySelector(".main")?.getBoundingClientRect().width ?? window.innerWidth;
    const max = Math.max(1, Math.floor(((main - 72) / col) / STEP) * STEP);
    const startX = e.clientX;
    const startW = content.getBoundingClientRect().width; // the block box, so the first step never jumps
    drag.current = { id };
    document.body.classList.add("resizing-block");
    let f = all[id] ?? 1;
    const move = (ev: PointerEvent) => {
      const w = startW + (ev.clientX - startX) * side * 2;
      f = Math.min(max, Math.max(MIN, Math.round(w / col / STEP) * STEP));
      setLive((l) => (l[id] === f ? l : { ...l, [id]: f }));
      setHover({ id, rect: visible(content) });
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      document.body.classList.remove("resizing-block");
      drag.current = null;
      const next = { ...widths };
      if (f === 1) delete next[id];
      else next[id] = f;
      onSave(next);
      setTimeout(() => setLive((l) => { const c = { ...l }; delete c[id]; return c; }), 0);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }

  // double-click a handle: back to the normal width
  function reset() {
    if (!hover) return;
    const next = { ...widths };
    delete next[hover.id];
    setLive((l) => { const c = { ...l }; delete c[hover.id]; return c; });
    onSave(next);
  }

  const r = hover?.rect;
  // handles sit just outside the block, so they never cover its scrollbar
  const top = r ? Math.max(r.top, 60) + (Math.min(r.bottom, window.innerHeight) - Math.max(r.top, 60)) / 2 - 20 : 0;
  return (
    <>
      <style>{css}</style>
      {r && r.height > 0 && (
        <>
          <span className="bw-handle" title="Drag to resize · double-click to reset" style={{ left: r.left - 14, top }} onPointerDown={(e) => start(-1, e)} onDoubleClick={reset} />
          <span className="bw-handle" title="Drag to resize · double-click to reset" style={{ left: r.right + 6, top }} onPointerDown={(e) => start(1, e)} onDoubleClick={reset} />
        </>
      )}
    </>
  );
}
