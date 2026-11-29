import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { requireOwner, type AuthVars } from "../auth.js";
import { checkSignature, createFile, getFile, readFileRange, signedPath } from "../store/files.js";

// Upload, link and stream files. Bytes are chunked and encrypted on the way in, decrypted on the way out.
const files = new Hono<{ Variables: AuthVars }>();

const MAX = 2 * 1024 * 1024 * 1024; // 2 GB per file

files.post("/", requireOwner, async (c) => {
  const len = Number(c.req.header("Content-Length") ?? 0);
  if (len > MAX) throw new HTTPException(413, { message: "File is over the 2 GB limit" });
  const name = decodeURIComponent(c.req.header("X-File-Name") ?? "file");
  const mime = c.req.header("Content-Type") ?? "application/octet-stream";
  const body = c.req.raw.body;
  if (!body) throw new HTTPException(400, { message: "No file sent" });
  const out = await createFile({ name, mime, parentId: c.req.header("X-Parent-Id") || null, body: body as unknown as AsyncIterable<Uint8Array> });
  return c.json({ ...out, url: `ta://files/${out.id}` }, 201);
});

// A short-lived link the browser can put straight into <img>, <video> or the PDF viewer
files.get("/:id/link", requireOwner, (c) => {
  if (!getFile(c.req.param("id"))) throw new HTTPException(404, { message: "File not found" });
  return c.json({ url: signedPath(c.req.param("id")) });
});

files.get("/:id", async (c) => {
  const id = c.req.param("id");
  if (!checkSignature(id, c.req.query("exp") ?? "", c.req.query("sig") ?? "")) throw new HTTPException(403, { message: "This file link has expired" });
  const f = getFile(id);
  if (!f) throw new HTTPException(404, { message: "File not found" });
  const headers: Record<string, string> = {
    "Content-Type": f.mime,
    "Accept-Ranges": "bytes",
    "Content-Disposition": `${c.req.query("download") ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(f.title)}`,
    "Cache-Control": "private, max-age=3600",
    ETag: `"${f.sha256}"`,
    "X-Content-Type-Options": "nosniff",
  };
  if (c.req.header("If-None-Match") === headers.ETag) return c.body(null, 304, headers);
  let start = 0;
  let end = f.size - 1;
  let status: 200 | 206 = 200;
  const range = c.req.header("Range")?.match(/^bytes=(\d*)-(\d*)$/);
  if (range && f.size > 0) {
    if (range[1] === "") start = Math.max(0, f.size - Number(range[2]));
    else {
      start = Number(range[1]);
      if (range[2] !== "") end = Math.min(end, Number(range[2]));
    }
    if (start > end || start >= f.size) return c.body(null, 416, { "Content-Range": `bytes */${f.size}` });
    status = 206;
    headers["Content-Range"] = `bytes ${start}-${end}/${f.size}`;
  }
  headers["Content-Length"] = String(f.size === 0 ? 0 : end - start + 1);
  if (f.size === 0) return c.body(new Uint8Array(0), 200, headers);
  const iter = readFileRange(f, start, end);
  const stream = new ReadableStream<Uint8Array>({
    async pull(ctrl) {
      const { value, done } = await iter.next();
      if (done) ctrl.close();
      else ctrl.enqueue(new Uint8Array(value));
    },
  });
  return new Response(stream, { status, headers });
});

export default files;
