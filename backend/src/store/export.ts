import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { sqlite } from "../local/db.js";
import { getFile, readFileRange } from "./files.js";

// Export (design §6.7): every page as markdown in its folder tree, every file under its real name.
// Used by the Export button (as a .zip) and by the recovery tool (to a folder).
type Sink = { file: (path: string, data: Buffer) => void | Promise<void> };
const clean = (s: string) => (s || "Untitled").replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").replace(/\s+$/, "").slice(0, 120) || "Untitled";

export async function exportAll(sink: Sink) {
  type Row = { id: string; type: string; title: string; parent_id: string | null; markdown: string; content: string; deleted_at: string | null };
  const rows = sqlite.prepare("SELECT id, type, title, parent_id, markdown, content, deleted_at FROM items WHERE deleted_at IS NULL").all() as Row[];
  const byId = new Map(rows.map((r) => [r.id, r]));
  const pathOf = (r: Row): string => {
    const parts: string[] = [];
    let cur: Row | undefined = r;
    const seen = new Set<string>();
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      parts.unshift(clean(cur.title));
      cur = cur.parent_id ? byId.get(cur.parent_id) : undefined;
    }
    return parts.join("/");
  };
  const used = new Set<string>();
  const unique = (p: string) => {
    let out = p;
    for (let i = 2; used.has(out.toLowerCase()); i++) out = p.replace(/(\.[^./]+)?$/, ` (${i})$1`);
    used.add(out.toLowerCase());
    return out;
  };
  let pages = 0;
  let files = 0;
  for (const r of rows) {
    if (r.type === "page" || r.type === "row") {
      await sink.file(unique(`${pathOf(r)}.md`), Buffer.from(`# ${r.title || "Untitled"}\n\n${r.markdown ?? ""}\n`));
      pages++;
    } else if (r.type === "file") {
      const f = getFile(r.id);
      if (!f) continue;
      const parts: Buffer[] = [];
      for await (const p of readFileRange(f, 0, Math.max(0, f.size - 1))) parts.push(p);
      await sink.file(unique(`Files/${clean(f.title)}`), Buffer.concat(parts));
      files++;
    }
  }
  return { pages, files };
}

export const folderSink = (root: string): Sink => ({
  file: (p, data) => {
    const to = join(root, p);
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, data);
  },
});
