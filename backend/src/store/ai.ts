import { createHash, randomBytes, randomUUID } from "node:crypto";
import * as Y from "yjs";
import { sqlite } from "../local/db.js";

// What AI apps can do with your notes (design §11), through keys you create and can revoke.
// Edits go through the live-sync document, so open pages update on every device and page history keeps working.

const iso = () => new Date().toISOString();
const hash = (k: string) => createHash("sha256").update(k).digest("hex");

// ---------- keys ----------
export function createKey(name: string, canWrite: boolean) {
  const key = `ta_${randomBytes(24).toString("base64url")}`;
  const id = randomUUID();
  sqlite.prepare("INSERT INTO api_keys (id, name, key_hash, can_write, created_at) VALUES (?, ?, ?, ?, ?)").run(id, name.slice(0, 80) || "AI app", hash(key), canWrite ? 1 : 0, iso());
  return { id, key };
}
export const listKeys = () => sqlite.prepare("SELECT id, name, can_write, created_at, last_used_at FROM api_keys WHERE revoked_at IS NULL ORDER BY created_at DESC").all();
export const revokeKey = (id: string) => sqlite.prepare("UPDATE api_keys SET revoked_at = ? WHERE id = ?").run(iso(), id);
export function keyFor(token: string): { id: string; name: string; canWrite: boolean } | null {
  if (!token.startsWith("ta_")) return null;
  const r = sqlite.prepare("SELECT id, name, can_write FROM api_keys WHERE key_hash = ? AND revoked_at IS NULL").get(hash(token)) as { id: string; name: string; can_write: number } | undefined;
  if (!r) return null;
  sqlite.prepare("UPDATE api_keys SET last_used_at = ? WHERE id = ?").run(iso(), r.id);
  return { id: r.id, name: r.name, canWrite: !!r.can_write };
}

// ---------- reading ----------
type Page = { id: string; title: string; parent_id: string | null; updated_at: string; icon: string | null };
export function listPages(parentId: string | null | undefined, limit = 200): Page[] {
  const q = "SELECT id, title, parent_id, updated_at, icon FROM items WHERE type IN ('page','row') AND deleted_at IS NULL";
  if (parentId === undefined) return sqlite.prepare(`${q} ORDER BY updated_at DESC LIMIT ?`).all(limit) as Page[];
  if (parentId === null) return sqlite.prepare(`${q} AND parent_id IS NULL ORDER BY position LIMIT ?`).all(limit) as Page[];
  return sqlite.prepare(`${q} AND parent_id = ? ORDER BY position LIMIT ?`).all(parentId, limit) as Page[];
}

export function searchPages(query: string, limit = 20) {
  const q = query.trim();
  if (!q) return [];
  // trigram index: words of 3+ characters (newest first, which the index can walk without sorting);
  // shorter queries fall back to a plain scan
  const rows =
    q.length >= 3
      ? sqlite
          .prepare(
            `SELECT i.id, i.title, i.updated_at, snippet(item_search, 1, '«', '»', '…', 12) AS snippet
             FROM item_search s JOIN items i ON i.rowid = s.rowid
             WHERE item_search MATCH ? AND i.deleted_at IS NULL AND i.type IN ('page','row') ORDER BY s.rowid DESC LIMIT ?`,
          )
          .all(`"${q.replace(/"/g, '""')}"`, limit)
      : sqlite
          .prepare("SELECT id, title, updated_at, substr(markdown, 1, 160) AS snippet FROM items WHERE deleted_at IS NULL AND type IN ('page','row') AND (title LIKE ? OR markdown LIKE ?) LIMIT ?")
          .all(`%${q}%`, `%${q}%`, limit);
  return rows;
}

export function readPage(id: string, section?: string) {
  const p = sqlite.prepare("SELECT id, title, markdown, parent_id, updated_at FROM items WHERE id = ? AND type IN ('page','row') AND deleted_at IS NULL").get(id) as
    | { id: string; title: string; markdown: string; parent_id: string | null; updated_at: string }
    | undefined;
  if (!p) return null;
  let markdown = p.markdown ?? "";
  if (section) {
    // just one part: from the heading that matches to the next heading
    const lines = markdown.split("\n");
    const start = lines.findIndex((l) => /^#+\s/.test(l) && l.toLowerCase().includes(section.toLowerCase()));
    if (start >= 0) {
      const end = lines.findIndex((l, i) => i > start && /^#+\s/.test(l));
      markdown = lines.slice(start, end < 0 ? undefined : end).join("\n");
    }
  }
  const children = listPages(id, 100).map((c) => ({ id: c.id, title: c.title }));
  return { id: p.id, title: p.title, updated_at: p.updated_at, markdown, children };
}

export const listFiles = (limit = 100) =>
  sqlite.prepare("SELECT i.id, i.title AS name, f.mime, f.size, i.created_at FROM items i JOIN file_info f ON f.item_id = i.id WHERE i.deleted_at IS NULL ORDER BY i.created_at DESC LIMIT ?").all(limit);

// ---------- writing ----------
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let editorPromise: Promise<any> | null = null;
async function blockEditor() {
  editorPromise ??= (async () => {
    const { ServerBlockNoteEditor } = await import("@blocknote/server-util");
    const { getDocument } = await import("@blocknote/server-util/dom");
    return ServerBlockNoteEditor.create({}, getDocument());
  })();
  return editorPromise;
}
// headings: the app has one heading size
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const oneHeading = (blocks: any[]): any[] => blocks.map((b) => ({ ...b, props: b.type === "heading" ? { ...b.props, level: 1 } : b.props, children: oneHeading(b.children ?? []) }));

type Live = { openDirectConnection: (name: string, context?: unknown) => Promise<{ transact: (fn: (doc: Y.Doc) => void) => Promise<void>; disconnect: () => Promise<void> }> };
let live: Live | null = null;
export const setLiveSync = (h: Live) => (live = h);

export async function createPage(title: string, markdown: string, parentId: string | null) {
  const ed = await blockEditor();
  const blocks = oneHeading(await ed.tryParseMarkdownToBlocks(markdown || ""));
  const doc: Y.Doc = ed.blocksToYDoc(blocks.length ? blocks : [{ type: "paragraph" }], "document-store");
  const id = randomUUID();
  const at = iso();
  sqlite
    .prepare("INSERT INTO items (id, type, title, parent_id, position, created_at, updated_at, ydoc, content, markdown) VALUES (?, 'page', ?, ?, ?, ?, ?, ?, ?, ?)")
    .run(id, title || "Untitled", parentId, Date.now() / 1e6, at, at, Buffer.from(Y.encodeStateAsUpdate(doc)).toString("base64"), JSON.stringify(blocks), markdown || "");
  return { id, title: title || "Untitled" };
}

export async function appendToPage(id: string, markdown: string) {
  const exists = sqlite.prepare("SELECT ydoc, markdown FROM items WHERE id = ? AND type IN ('page','row') AND deleted_at IS NULL").get(id) as { ydoc: string | null; markdown: string } | undefined;
  if (!exists) throw new Error("Page not found");
  const ed = await blockEditor();
  const blocks = oneHeading(await ed.tryParseMarkdownToBlocks(markdown));
  if (!blocks.length) return { added: 0 };
  const add: Y.Doc = ed.blocksToYDoc(blocks, "document-store");
  const graft = (doc: Y.Doc) => {
    const frag = doc.getXmlFragment("document-store");
    const srcGroup = add.getXmlFragment("document-store").get(0) as Y.XmlElement;
    const clones = srcGroup.toArray().map((c) => (c as Y.XmlElement).clone());
    const group = frag.length ? (frag.get(0) as Y.XmlElement) : null;
    if (group) group.insert(group.length, clones);
    else frag.insert(0, [srcGroup.clone()]);
  };
  const { db } = await import("../local/db.js");
  if (live) {
    // through live sync: open pages on every device show it at once, and it's saved by the sync server
    const conn = await live.openDirectConnection(id, { db });
    await conn.transact(graft);
    await conn.disconnect();
  } else {
    const doc = new Y.Doc();
    if (exists.ydoc) Y.applyUpdate(doc, Buffer.from(exists.ydoc, "base64"));
    graft(doc);
    sqlite.prepare("UPDATE items SET ydoc = ? WHERE id = ?").run(Buffer.from(Y.encodeStateAsUpdate(doc)).toString("base64"), id);
  }
  // keep search and AI reads current until a device re-derives the text
  sqlite.prepare("UPDATE items SET markdown = ?, updated_at = ? WHERE id = ?").run(`${(exists.markdown ?? "").trimEnd()}\n\n${markdown.trim()}\n`, iso(), id);
  return { added: blocks.length };
}
