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
const openPdf = (src: string) => (e: React.MouseEvent) => {
  e.preventDefault();
  const win = window.open("", "_blank");
  fetch(src)
    .then((r) => r.blob())
    .then((b) => {
      const u = URL.createObjectURL(new Blob([b], { type: "application/pdf" }));
      if (win) win.location.href = u;
      else window.open(u, "_blank");
    })
    .catch(() => {
      if (win) win.location.href = src;
    });
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function PdfViewer({ url, height, collapsed, onToggle, editor, block }: { url: string; height: number; collapsed: boolean; onToggle?: () => void; editor?: any; block?: any }) {
  const [src, setSrc] = useState<string | null>(null);
  const [pdf, setPdf] = useState<PdfDoc | null>(null);
  const [error, setError] = useState("");
  const [zoom, setZoom] = useState(1);
  const [width, setWidth] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const holder = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState(1);
  const [full, setFull] = useState(false);
  // full screen: the whole PDF box fills the screen; Esc goes back
  const toggleFull = () => {
    const el = holder.current;
    if (!el) return;
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else el.requestFullscreen?.().catch(() => {});
  };
  useEffect(() => {
    const on = () => setFull(document.fullscreenElement === holder.current);
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);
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
  }, [pdf]);

  useEffect(() => {
    let alive = true;
    resolveFileUrl(url).then((u) => alive && setSrc(u));
    return () => {
      alive = false;
    };
  }, [url]);

  const wanted = !!src && !collapsed;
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
  }, []);

  return (
    <div ref={holder} className={`pdf-viewer sizable ${collapsed ? "pdf-collapsed" : ""}`} contentEditable={false} onMouseDown={(e) => e.stopPropagation()}>
      <div className="pdf-tools">
        {/* left: only shown while loading, on error, or when minimised */}
        <span className="pdf-label">{collapsed ? "PDF" : !pdf ? error || "Loading PDF…" : ""}</span>
        {/* middle: zoom */}
        <span className="pdf-zoom">
          {!collapsed && (
            <>
              <button onClick={() => setZoom((z) => Math.max(0.5, z - 0.25))} title="Zoom out">−</button>
              <span>{Math.round(zoom * 100)}%</span>
              <button onClick={() => setZoom((z) => Math.min(3, z + 0.25))} title="Zoom in">+</button>
            </>
          )}
        </span>
        {/* right: minimise, full screen, open in the browser */}
        <span className="pdf-win">
          {onToggle && (
            <button className="pdf-icon" onClick={onToggle} title={collapsed ? "Show" : "Minimise"}>
              {collapsed ? (
                <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.3"><path d="M3 9l4-4 4 4" /></svg>
              ) : (
                <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.3"><path d="M3 7.5h8" /></svg>
              )}
            </button>
          )}
          {(
            <button className="pdf-icon" onClick={() => { if (collapsed) onToggle?.(); toggleFull(); }} title={full ? "Exit full screen (Esc)" : "Full screen"}>
              {full ? (
                <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.3"><rect x="4.5" y="2.5" width="7" height="7" rx="0.5" /><path d="M2.5 4.5v7h7" /></svg>
              ) : (
                <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.3"><rect x="3" y="3" width="8" height="8" rx="0.5" /></svg>
              )}
            </button>
          )}
          {src && (
            <a className="pdf-icon" href={src} target="_blank" rel="noreferrer" onClick={openPdf(src)} title="Open in the browser">
              <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.3"><path d="M5.5 3H3v8h8V8.5" /><path d="M8 3h3v3" /><path d="M11 3L6.5 7.5" /></svg>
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
