import { mkdtempSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";

const root = mkdtempSync(join(tmpdir(), "ta-import-"));
process.env.DATA_DIR = join(root, "data");
process.env.BACKUP_DIR = join(root, "backups");
process.env.XDG_CONFIG_HOME = join(root, "config");
process.env.TA_KEYSTORE = "file";

// A page whose live-sync data has an image block pointing at a Supabase file
const doc = new Y.Doc();
const frag = doc.getXmlFragment("document-store");
const img = new Y.XmlElement("image");
img.setAttribute("url", "sb://files/1b4e28ba-2fa1-11d2-883f-0016d3cca427-photo.png");
frag.insert(0, [img]);
const ydoc = Buffer.from(Y.encodeStateAsUpdate(doc)).toString("base64");
const photo = randomBytes(300_000);

const tables: Record<string, unknown[]> = {
  notes: [
    { id: "11111111-1111-1111-1111-111111111111", title: "Holiday", parent_id: null, position: 1, icon: "🏖️", content: [{ type: "image", props: { url: "sb://files/1b4e28ba-2fa1-11d2-883f-0016d3cca427-photo.png" } }], markdown: "beach", ydoc, created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-02T00:00:00Z", deleted_at: null, database_id: null, properties: {}, is_public: false, slug: null, published_at: null, wide: false, pinned: true, cover: null },
    { id: "22222222-2222-2222-2222-222222222222", title: "Child", parent_id: "11111111-1111-1111-1111-111111111111", position: 1, icon: null, content: [], markdown: "", ydoc: null, created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z", deleted_at: null, database_id: null, properties: {}, is_public: false, slug: null, published_at: null, wide: false, pinned: false, cover: null },
  ],
  note_versions: [{ id: "v1", note_id: "11111111-1111-1111-1111-111111111111", title: "Holiday", content: [], markdown: "old", created_at: "2026-01-01T12:00:00Z" }],
  databases: [{ id: "d1", note_id: null, columns: [{ id: "c1", name: "Status" }], created_at: "2026-01-01T00:00:00Z", view: {} }],
};

const server = createServer((req, res) => {
  if (req.headers.authorization !== "Bearer service-key") return res.writeHead(401).end();
  const u = new URL(req.url!, "http://x");
  const t = u.pathname.match(/^\/rest\/v1\/(\w+)/)?.[1];
  if (t) return res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(tables[t] ?? []));
  if (u.pathname === "/storage/v1/object/list/files") return res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify([{ name: "1b4e28ba-2fa1-11d2-883f-0016d3cca427-photo.png", id: "o1", metadata: { mimetype: "image/png" } }]));
  if (u.pathname.startsWith("/storage/v1/object/files/")) return res.writeHead(200, { "Content-Type": "image/png" }).end(photo);
  res.writeHead(404).end();
});
await new Promise<void>((r) => server.listen(0, r));
const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

describe("moving from the hosted version", () => {
  it("copies pages, history, databases and files, and rewrites file links everywhere", async () => {
    const { importSupabase } = await import("../src/importSupabase.js");
    await importSupabase(["--import-supabase", "--url", url, "--key", "service-key"]);
    const { sqlite } = await import("../src/local/db.js");
    const page = sqlite.prepare("SELECT * FROM items WHERE id = ?").get("11111111-1111-1111-1111-111111111111") as Record<string, string | number>;
    expect(page.title).toBe("Holiday");
    expect(page.pinned).toBe(1);
    expect(page.content).toMatch(/ta:\/\/files\/[0-9a-f-]{36}/);
    expect(page.content).not.toContain("sb://");
    const d2 = new Y.Doc();
    Y.applyUpdate(d2, Buffer.from(page.ydoc as string, "base64"));
    const url2 = (d2.getXmlFragment("document-store").get(0) as Y.XmlElement).getAttribute("url")!;
    expect(url2).toMatch(/^ta:\/\/files\//);

    const files = await import("../src/store/files.js");
    const f = files.getFile(url2.slice("ta://files/".length))!;
    expect(f.title).toBe("photo.png");
    const parts: Buffer[] = [];
    for await (const p of files.readFileRange(f, 0, f.size - 1)) parts.push(p);
    expect(Buffer.concat(parts).equals(photo)).toBe(true);

    expect(sqlite.prepare("SELECT parent_id FROM items WHERE id = ?").get("22222222-2222-2222-2222-222222222222")).toEqual({ parent_id: "11111111-1111-1111-1111-111111111111" });
    expect(sqlite.prepare("SELECT count(*) AS n FROM note_versions").get()).toEqual({ n: 1 });
    expect(sqlite.prepare("SELECT count(*) AS n FROM databases").get()).toEqual({ n: 1 });

    // running it again changes nothing
    await importSupabase(["--import-supabase", "--url", url, "--key", "service-key"]);
    expect(sqlite.prepare("SELECT count(*) AS n FROM items WHERE type = 'file'").get()).toEqual({ n: 1 });
    expect(sqlite.prepare("SELECT count(*) AS n FROM items WHERE type = 'page'").get()).toEqual({ n: 2 });
    server.close();
  }, 30_000);
});
