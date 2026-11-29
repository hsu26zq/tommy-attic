"use client";

// Two side handles (like images and videos have): drag either one to make the block narrower or wider.
// The width is saved on the block; 0 means the full page width.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export default function ResizeSides({ editor, block, holder }: { editor: any; block: any; holder: React.RefObject<HTMLDivElement | null> }) {
  if (!editor.isEditable) return null;
  const down = (side: number) => (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const el = holder.current;
    if (!el) return;
    const max = el.parentElement?.clientWidth || el.clientWidth;
    const startX = e.clientX;
    const startW = el.getBoundingClientRect().width;
    // videos and pages inside frames would swallow the mouse while dragging
    document.body.classList.add("resizing-block");
    const move = (ev: PointerEvent) => {
      const w = Math.max(240, Math.min(max, startW + (ev.clientX - startX) * side * 2));
      el.style.width = w + "px";
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      document.body.classList.remove("resizing-block");
      const w = Math.round(el.getBoundingClientRect().width);
      editor.updateBlock(block.id, { props: { width: w >= max - 2 ? 0 : w } });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  return (
    <>
      <span className="resize-side left" onMouseDown={stop} onPointerDown={down(-1)} />
      <span className="resize-side right" onMouseDown={stop} onPointerDown={down(1)} />
    </>
  );
}
