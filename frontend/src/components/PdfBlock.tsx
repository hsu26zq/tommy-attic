"use client";
import { useEffect, useRef, useState } from "react";
import { createReactBlockSpec, FileBlockWrapper } from "@blocknote/react";
import { resolveFileUrl } from "@/lib/files";

// PDF block: reads the PDF right inside the note, using PDF.js (Mozilla's free PDF reader).
// Works the same on computers, iPhone and iPad. Drag a PDF into a note to create one.

type PdfDoc = {
  numPages: number;
  getPage: (n: number) => Promise<{
    getViewport: (o: { scale: number }) => { width: number; height: number };
    render: (o: { canvasContext: CanvasRenderingContext2D; viewport: unknown; canvas: HTMLCanvasElement }) => { promise: Promise<void> };
  }>;
  destroy: () => void;
};

async function loadPdf(url: string): Promise<PdfDoc> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
  return (await pdfjs.getDocument({ url }).promise) as unknown as PdfDoc;
}

function PdfPage({ pdf, n, width, zoom }: { pdf: PdfDoc; n: number; width: number; zoom: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const holder = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(n <= 2);
  const [ratio, setRatio] = useState(1.414);

  // Only draw pages when they scroll near the screen (fast for big PDFs)
  useEffect(() => {
    const el = holder.current;
    if (!el || visible) return;
    const io = new IntersectionObserver((e) => e[0].isIntersecting && setVisible(true), { rootMargin: "600px" });
    io.observe(el);
    return () => io.disconnect();
  }, [visible]);

  useEffect(() => {
    if (!visible || !width) return;
    let cancelled = false;
    let task: { cancel?: () => void } | null = null;
    pdf
      .getPage(n)
      .then(async (page) => {
        if (cancelled) return;
        const base = page.getViewport({ scale: 1 });
        setRatio(base.height / base.width);
        const scale = ((width * zoom) / base.width) * Math.min(window.devicePixelRatio || 1, 2);
        const viewport = page.getViewport({ scale });
        const canvas = ref.current;
        if (!canvas || cancelled) return;
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        const t = page.render({ canvasContext: canvas.getContext("2d")!, viewport, canvas });
        task = t as unknown as { cancel?: () => void };
        await t.promise.catch(() => {});
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      try {
        task?.cancel?.();
      } catch {}
    };
  }, [pdf, n, width, zoom, visible]);

  return (
    <div ref={holder} className="pdf-page" style={{ width: width * zoom, height: width * zoom * ratio }}>
      <canvas ref={ref} style={{ width: "100%", height: "100%" }} />
    </div>
  );
}

// "Open" shows the PDF in a new tab, even when the file isn't labelled as a PDF (which would make the browser download it)
// clicks inside the PDF stay inside it: the editor must not move the cursor (a double click jumped to the first line)
const stop = (e: React.SyntheticEvent) => e.stopPropagation();
// a click in the PDF must not wake up the editor: it put the cursor on the first line and jumped there
// (buttons still get their click; the PDF itself is pictures, so there is nothing to select)
const down = (e: React.MouseEvent) => {
  e.stopPropagation();
  e.preventDefault();
};
const KEEP = { onMouseDown: down, onMouseUp: stop, onClick: stop, onDoubleClick: stop, onPointerUp: stop } as const;
const isIOS = () => typeof navigator !== "undefined" && (/iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));
// "Open": a plain link to a copy of the PDF kept in this tab, labelled as a PDF so the browser's own reader shows it
// (a mislabelled file would download instead). No pop-up tricks, so nothing can block it.
function useOpenUrl(src: string | null, wanted: boolean) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!src || !wanted || isIOS()) return;
    let made: string | null = null;
    let alive = true;
    fetch(src)
      .then((r) => (r.ok ? r.blob() : Promise.reject()))
      .then((b) => {
        if (!alive) return;
        made = URL.createObjectURL(new Blob([b], { type: "application/pdf" }));
        setUrl(made);
      })
      .catch(() => {});
    return () => {
      alive = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [src, wanted]);
  return url;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function PdfViewer({ url, name, height, collapsed, onToggle, editor, block }: { url: string; name?: string; height: number; collapsed: boolean; onToggle?: () => void; editor?: any; block?: any }) {
  const [src, setSrc] = useState<string | null>(null);
  const [pdf, setPdf] = useState<PdfDoc | null>(null);
  const [error, setError] = useState("");
  const [zoom, setZoom] = useState(1);
  const [width, setWidth] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const holder = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState(1);
  // the page counter follows scrolling: the page whose top is nearest the top of the box
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const on = () => {
      const pages = el.querySelectorAll(".pdf-page");
      const top = el.getBoundingClientRect().top + 40;
      let n = 1;
      pages.forEach((p: Element, i: number) => {
        if (p.getBoundingClientRect().top <= top) n = i + 1;
      });
      setPage(n);
    };
    on();
    el.addEventListener("scroll", on, { passive: true });
    return () => el.removeEventListener("scroll", on);
  }, [pdf, collapsed]);

  useEffect(() => {
    let alive = true;
    resolveFileUrl(url).then((u) => alive && setSrc(u));
    return () => {
      alive = false;
    };
  }, [url]);

  const wanted = !!src && !collapsed;
  const openUrl = useOpenUrl(src, !!src);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (wanted) setShown(true); // load the first time it's shown, then keep it loaded
  }, [wanted]);

  useEffect(() => {
    if (!src || !shown) return;
    let doc: PdfDoc | null = null;
    let alive = true;
    loadPdf(src)
      .then((d) => {
        doc = d;
        if (alive) setPdf(d);
        else d.destroy();
      })
      .catch(() => alive && setError("Couldn't open this PDF."));
    return () => {
      alive = false;
      try {
        doc?.destroy();
      } catch {}
    };
  }, [src, shown]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth - 24));
    ro.observe(el);
    return () => ro.disconnect();
  }, [collapsed]);

  // minimised: a file icon with its name under it, like a file on the desktop; tap it to open the PDF back up
  if (collapsed) {
    const label = (name || decodeURIComponent((url.split("?")[0].split("/").pop() || "").replace(/^\d+-/, "")) || "Untitled.pdf").trim();
    const open = () => {
      if (onToggle) onToggle();
      else if (src) window.open(src, "_blank");
    };
    return (
      <div ref={holder} className="pdf-desk" contentEditable={false} {...KEEP}>
        <button
          className="pdf-desk-icon"
          title={onToggle ? "Open the PDF" : "Open in the browser"}
          onPointerDown={(e) => { if (e.pointerType !== "mouse") { e.preventDefault(); e.stopPropagation(); } }}
          onTouchStart={(e) => e.stopPropagation()}
          onTouchEnd={(e) => { e.preventDefault(); e.stopPropagation(); open(); }}
          onClick={open}
        >
          <svg width="44" height="54" viewBox="0 0 44 54" aria-hidden="true">
            <path d="M3 1.5h27l12.5 12.5v37a1.5 1.5 0 0 1-1.5 1.5H3A1.5 1.5 0 0 1 1.5 51V3A1.5 1.5 0 0 1 3 1.5z" className="pdf-desk-paper" />
            <path d="M30 1.5V12.5a1.5 1.5 0 0 0 1.5 1.5H42.5" className="pdf-desk-fold" />
            <rect x="0" y="30" width="27" height="13" rx="2" fill="#d93025" />
            <text x="13.5" y="39.8" textAnchor="middle" fontSize="9" fontWeight="700" fill="#fff" fontFamily="system-ui, sans-serif">PDF</text>
          </svg>
          <span className="pdf-desk-name">{label}</span>
        </button>
      </div>
    );
  }

  return (
    <div ref={holder} className={`pdf-viewer sizable ${collapsed ? "pdf-collapsed" : ""}`} contentEditable={false} {...KEEP}>
      {/* touch: stop the first tap from just selecting the block, so every button works on the first tap */}
      <div className="pdf-tools" onPointerDown={(e) => { if (e.pointerType !== "mouse") { e.preventDefault(); e.stopPropagation(); } }} onTouchStart={(e) => e.stopPropagation()}>
        {/* left: one minimise / expand button (flat line when open, square when minimised) */}
        <span className="pdf-left">
            {onToggle && (
            <button className="pdf-icon" onClick={onToggle} title={collapsed ? "Expand" : "Minimise"}>
              {collapsed ? (
                <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.3"><rect x="3" y="3" width="8" height="8" rx="0.5" /></svg>
              ) : (
                <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.3"><path d="M3 7.5h8" /></svg>
              )}
            </button>
          )}
          <span className="pdf-label">{collapsed ? "PDF" : !pdf ? error || "Loading PDF…" : ""}</span>
        </span>
        {/* middle: zoom */}
        <span className="pdf-zoom">
          {!collapsed && (
            <>
              <button onClick={() => setZoom((z) => Math.max(0.5, z - 0.25))} title="Zoom out">−</button>
              <button className="pdf-zoom-pct" onClick={() => setZoom(1)} title="Back to 100%">{Math.round(zoom * 100)}%</button>
              <button onClick={() => setZoom((z) => Math.min(3, z + 0.25))} title="Zoom in">+</button>
            </>
          )}
        </span>
        {/* right: open in the browser */}
        <span className="pdf-win">
          {src && (
            <a
              href={openUrl ?? src}
              target="_blank"
              rel="noreferrer"
              onClick={(e) => e.stopPropagation()}
              // touch: open on the first tap (the first tap was being used up by the editor)
              onTouchEnd={(e) => {
                e.preventDefault();
                e.stopPropagation();
                window.open(openUrl ?? src, "_blank");
              }}
              title="Open in the browser"
            >
              Open ↗
            </a>
          )}
        </span>
      </div>
      {/* which page you're on, floating at the bottom of the PDF */}
      {pdf && !collapsed && <span className="pdf-pageno">{page} / {pdf.numPages}</span>}
      <div ref={box} className="pdf-pages" style={{ height, display: collapsed ? "none" : undefined }}>
        {pdf && width > 0 && Array.from({ length: pdf.numPages }, (_, i) => <PdfPage key={i} pdf={pdf} n={i + 1} width={width} zoom={zoom} />)}
      </div>
    </div>
  );
}

export const PdfBlock = createReactBlockSpec(
  {
    type: "pdf",
    propSchema: {
      backgroundColor: { default: "default" },
      name: { default: "" },
      url: { default: "" },
      caption: { default: "" },
      height: { default: 720 },
      width: { default: 0 },
      collapsed: { default: false },
    },
    content: "none",
  },
  {
    meta: { fileBlockAccept: ["application/pdf", ".pdf"] },
    render: (props) => (
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      <FileBlockWrapper {...(props as any)} buttonIcon={<span>📄</span>}>
        {props.block.props.url ? (
          <PdfViewer
            editor={props.editor}
            block={props.block}
            url={props.block.props.url}
            name={props.block.props.name}
            height={props.block.props.height}
            collapsed={props.block.props.collapsed}
            onToggle={
              props.editor.isEditable
                ? () => {
                    // eslint-disable-next-line @typescript-eslint/no-explicit-any
                    const cur = props.editor.getBlock(props.block.id) as any;
                    if (cur) props.editor.updateBlock(cur.id, { props: { collapsed: !cur.props.collapsed } });
                  }
                : undefined
            }
          />
        ) : null}
      </FileBlockWrapper>
    ),
    toExternalHTML: ({ block }) =>
      block.props.url ? <a href={block.props.url}>{block.props.name || "PDF"}</a> : <span />,
  },
);
