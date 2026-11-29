// One-time move from the hosted version (Supabase) into this app (design §14).
//   TommyAttic --import-supabase --url https://<project>.supabase.co --key <service role key>
// Copies pages (with history), databases and every file. File links (sb://files/…) are rewritten to the new
// encrypted store (ta://files/…), also inside the live-sync data. Running it again skips what is already here.
import * as Y from "yjs";

type Row = Record<string, unknown>;

export async function importSupabase(argv: string[]) {
  const arg = (n: string) => {
    const i = argv.indexOf(n);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const url = (arg("--url") ?? "").replace(/\/$/, "");
  const key = arg("--key") ?? process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
  if (!url || !key) throw new Error("Give --url https://<project>.supabase.co and --key <service role key>");
  const headers = { apikey: key, Authorization: `Bearer ${key}` };

  const { startKeys } = await import("./store/keys.js");
  const state = startKeys();
  if (state !== "unlocked") throw new Error("Open the app once on this computer first (it needs to be unlocked)");
  const { sqlite } = await import("./local/db.js");
  const { createFile } = await import("./store/files.js");

  // --- read tables (paged)
  async function table(name: string): Promise<Row[]> {
    const out: Row[] = [];
    for (let from = 0; ; from += 1000) {
      const r = await fetch(`${url}/rest/v1/${name}?select=*`, { headers: { ...headers, Range: `${from}-${from + 999}`, "Range-Unit": "items" } });
      if (!r.ok && r.status !== 206) throw new Error(`Reading ${name} failed (${r.status}): ${await r.text()}`);
      const rows = (await r.json()) as Row[];
      out.push(...rows);
      if (rows.length < 1000) return out;
    }
  }
  const notes = await table("notes");
  const versions = await table("note_versions").catch(() => [] as Row[]);
  const databases = await table("databases").catch(() => [] as Row[]);
  console.log(`Found ${notes.length} pages, ${versions.length} versions, ${databases.length} databases`);

  // --- files: copy each object from the "files" bucket into the encrypted store
  const map = new Map<string, string>(); // sb://files/<path> → ta://files/<id>
  sqlite.exec("CREATE TABLE IF NOT EXISTS import_map (source TEXT PRIMARY KEY, target TEXT NOT NULL)");
  for (const r of sqlite.prepare("SELECT source, target FROM import_map").all() as { source: string; target: string }[]) map.set(r.source, r.target);
  const objects: { name: string; metadata?: { mimetype?: string } }[] = [];
  for (let offset = 0; ; offset += 1000) {
    const r = await fetch(`${url}/storage/v1/object/list/files`, { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify({ prefix: "", limit: 1000, offset, sortBy: { column: "name", order: "asc" } }) });
    if (!r.ok) throw new Error(`Listing files failed (${r.status}): ${await r.text()}`);
    const page = (await r.json()) as { name: string; id: string | null; metadata?: { mimetype?: string } }[];
    objects.push(...page.filter((o) => o.id)); // folders have no id
    if (page.length < 1000) break;
  }
  let copied = 0;
  for (const o of objects) {
    const source = `sb://files/${o.name}`;
    if (map.has(source)) continue;
    const r = await fetch(`${url}/storage/v1/object/files/${o.name.split("/").map(encodeURIComponent).join("/")}`, { headers });
    if (!r.ok || !r.body) {
      console.warn(`  skipped ${o.name} (${r.status})`);
      continue;
    }
    const display = o.name.replace(/^[0-9a-f-]{36}-/, ""); // uploads were named "<uuid>-<name>"
    const f = await createFile({ name: display, mime: o.metadata?.mimetype ?? r.headers.get("content-type") ?? "application/octet-stream", body: r.body as unknown as AsyncIterable<Uint8Array> });
    map.set(source, `ta://files/${f.id}`);
    sqlite.prepare("INSERT OR REPLACE INTO import_map (source, target) VALUES (?, ?)").run(source, `ta://files/${f.id}`);
    copied++;
  }
  console.log(`Copied ${copied} files (${objects.length - copied} already here or skipped)`);

  // --- rewrite links
  const relink = (s: unknown) => (typeof s === "string" ? s.replace(/sb:\/\/files\/[^"'\s)\]]+/g, (m) => map.get(m) ?? m) : s);
  const relinkJson = (v: unknown) => (v === null || v === undefined ? v : JSON.parse(relink(JSON.stringify(v)) as string));
  function relinkYdoc(b64: unknown): string | null {
    if (typeof b64 !== "string" || !b64) return null;
    const doc = new Y.Doc();
    Y.applyUpdate(doc, Buffer.from(b64, "base64"));
    let changed = false;
    const walk = (n: Y.XmlElement | Y.XmlFragment) => {
      if (n instanceof Y.XmlElement) {
        for (const [k, v] of Object.entries(n.getAttributes())) {
          const nv = relink(v);
          if (nv !== v) (n.setAttribute(k, nv as string), (changed = true));
        }
      }
      n.toArray().forEach((c) => (c instanceof Y.XmlElement || c instanceof Y.XmlFragment) && walk(c));
    };
    doc.share.forEach((_, name) => walk(doc.getXmlFragment(name)));
    return changed ? Buffer.from(Y.encodeStateAsUpdate(doc)).toString("base64") : b64;
  }

  // --- write pages, history, databases (keeping ids and dates)
  const now = new Date().toISOString();
  let pages = 0;
  sqlite.transaction(() => {
    const has = sqlite.prepare("SELECT 1 FROM items WHERE id = ?");
    const ins = sqlite.prepare(`INSERT INTO items (id, type, title, parent_id, position, icon, cover, created_at, updated_at, deleted_at, ydoc, content, markdown, database_id, properties, is_public, slug, published_at, wide, pinned)
      VALUES (@id, @type, @title, @parent_id, @position, @icon, @cover, @created_at, @updated_at, @deleted_at, @ydoc, @content, @markdown, @database_id, @properties, @is_public, @slug, @published_at, @wide, @pinned)`);
    for (const n of notes) {
      if (has.get(n.id)) continue;
      ins.run({
        id: n.id, type: n.database_id ? "row" : "page", title: (n.title as string) ?? "Untitled", parent_id: n.parent_id ?? null, position: Number(n.position ?? 0),
        icon: n.icon ?? null, cover: relink(n.cover ?? null), created_at: n.created_at ?? now, updated_at: n.updated_at ?? now, deleted_at: n.deleted_at ?? null,
        ydoc: relinkYdoc(n.ydoc), content: JSON.stringify(relinkJson(n.content ?? [])), markdown: relink(n.markdown ?? "") as string,
        database_id: n.database_id ?? null, properties: JSON.stringify(relinkJson(n.properties ?? {})), is_public: n.is_public ? 1 : 0, slug: n.slug ?? null,
        published_at: n.published_at ?? null, wide: n.wide ? 1 : 0, pinned: n.pinned ? 1 : 0,
      });
      pages++;
    }
    const insV = sqlite.prepare("INSERT OR IGNORE INTO note_versions (id, note_id, title, content, markdown, created_at) VALUES (?, ?, ?, ?, ?, ?)");
    for (const v of versions) if (has.get(v.note_id)) insV.run(v.id, v.note_id, v.title ?? null, JSON.stringify(relinkJson(v.content ?? [])), relink(v.markdown ?? "") as string, v.created_at ?? now);
    const insD = sqlite.prepare("INSERT OR IGNORE INTO databases (id, note_id, columns, created_at, view) VALUES (?, ?, ?, ?, ?)");
    for (const d of databases) insD.run(d.id, d.note_id ?? null, JSON.stringify(d.columns ?? []), d.created_at ?? now, JSON.stringify(d.view ?? {}));
  })();
  console.log(`Imported ${pages} pages. Done: open the app to see them.`);
}
