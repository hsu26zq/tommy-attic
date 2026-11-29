import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import yazl from "yazl";
import { requireOwner, type AuthVars } from "../auth.js";
import { exportAll } from "../store/export.js";

// Export everything as a .zip: pages as markdown, files under their real names. Needs a fresh Face ID check.
const exp = new Hono<{ Variables: AuthVars }>();
exp.use("*", requireOwner);

exp.get("/", async (c) => {
  if (Date.now() - Date.parse(c.var.session.last_auth_at) > 10 * 60 * 1000) throw new HTTPException(403, { message: "Confirm with Face ID first" });
  const zip = new yazl.ZipFile();
  const { pages, files } = await exportAll({ file: (p, data) => zip.addBuffer(data, p) });
  zip.end();
  const stream = zip.outputStream as unknown as AsyncIterable<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({
    async start(ctrl) {
      for await (const chunk of stream) ctrl.enqueue(new Uint8Array(chunk));
      ctrl.close();
    },
  });
  const day = new Date().toISOString().slice(0, 10);
  return new Response(body, {
    headers: { "Content-Type": "application/zip", "Content-Disposition": `attachment; filename="tommy-attic-export-${day}.zip"`, "X-Export-Count": `${pages} pages, ${files} files` },
  });
});

export default exp;
