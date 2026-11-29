import { createHash, createHmac, randomUUID } from "node:crypto";
import { sqlite } from "../local/db.js";
import { SECRET } from "../local/session.js";
import { allChunkIds, deleteChunk, putStream, readChunk, readRange } from "./blobs.js";

// File items (design §6.4): the item holds the name and place, file_info the ordered chunk list,
// blobs the reference count of every chunk.
export type FileRecord = { id: string; title: string; mime: string; size: number; sha256: string; chunks: string[]; sizes: number[] };
const iso = () => new Date().toISOString();

export async function createFile(input: { name: string; mime: string; parentId?: string | null; body: AsyncIterable<Uint8Array> }) {
  const id = randomUUID();
  const seen: { id: string; size: number; stored: number }[] = [];
  const stored = await putStream(input.body, (cid, size, st) => seen.push({ id: cid, size, stored: st }));
  const name = input.name.replace(/[\u0000-\u001f/\\]/g, "_").slice(0, 200) || "file";
  sqlite.transaction(() => {
    const at = iso();
    const up = sqlite.prepare("INSERT INTO blobs (id, size, stored_size, ref_count, created_at) VALUES (?, ?, ?, 1, ?) ON CONFLICT(id) DO UPDATE SET ref_count = ref_count + 1");
    for (const c of seen) up.run(c.id, c.size, c.stored, at);
    sqlite.prepare("INSERT INTO items (id, type, title, parent_id, created_at, updated_at) VALUES (?, 'file', ?, ?, ?, ?)").run(id, name, input.parentId ?? null, at, at);
    sqlite.prepare("INSERT INTO file_info (item_id, mime, size, sha256, chunks, sizes) VALUES (?, ?, ?, ?, ?, ?)").run(id, input.mime || "application/octet-stream", stored.size, stored.sha256, JSON.stringify(stored.chunks), JSON.stringify(stored.sizes));
  })();
  return { id, name, size: stored.size, sha256: stored.sha256 };
}

export function getFile(id: string): FileRecord | null {
  const r = sqlite
    .prepare("SELECT i.id, i.title, f.mime, f.size, f.sha256, f.chunks, f.sizes FROM items i JOIN file_info f ON f.item_id = i.id WHERE i.id = ? AND i.type = 'file' AND i.deleted_at IS NULL")
    .get(id) as (Omit<FileRecord, "chunks" | "sizes"> & { chunks: string; sizes: string }) | undefined;
  return r ? { ...r, chunks: JSON.parse(r.chunks), sizes: JSON.parse(r.sizes) } : null;
}

export const readFileRange = (f: FileRecord, start: number, end: number) => readRange(f, start, end);

// Remove a file item for good: its chunks lose one reference each (the collector deletes unused ones)
export function purgeFile(id: string) {
  const r = sqlite.prepare("SELECT chunks FROM file_info WHERE item_id = ?").get(id) as { chunks: string } | undefined;
  sqlite.transaction(() => {
    if (r) {
      const dec = sqlite.prepare("UPDATE blobs SET ref_count = MAX(ref_count - 1, 0) WHERE id = ?");
      for (const c of JSON.parse(r.chunks) as string[]) dec.run(c);
    }
    sqlite.prepare("DELETE FROM items WHERE id = ? AND type = 'file'").run(id);
  })();
}

// Signed, expiring links, so <img>/<video>/<iframe> can load files without a login header
export function signedPath(id: string, ttlSeconds = 3600) {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const sig = createHmac("sha256", SECRET).update(`${id}.${exp}`).digest("base64url");
  return `/api/files/${id}?exp=${exp}&sig=${sig}`;
}
export function checkSignature(id: string, exp: string, sig: string) {
  if (!exp || !sig || Number(exp) < Date.now() / 1000) return false;
  const want = createHmac("sha256", SECRET).update(`${id}.${exp}`).digest("base64url");
  return want.length === sig.length && createHash("sha256").update(want).digest().equals(createHash("sha256").update(sig).digest());
}

// Garbage collector: chunks nobody uses and older than an hour (so an upload in progress is never touched)
export function collectGarbage(): { deleted: number } {
  const cutoff = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const dead = sqlite.prepare("SELECT id FROM blobs WHERE ref_count = 0 AND created_at < ?").all(cutoff) as { id: string }[];
  for (const d of dead) {
    deleteChunk(d.id);
    sqlite.prepare("DELETE FROM blobs WHERE id = ? AND ref_count = 0").run(d.id);
  }
  // chunk files with no record at all (a crash between writing and recording)
  const known = new Set((sqlite.prepare("SELECT id FROM blobs").all() as { id: string }[]).map((r) => r.id));
  let orphans = 0;
  for (const id of allChunkIds()) if (!known.has(id)) (deleteChunk(id), orphans++);
  return { deleted: dead.length + orphans };
}

// Scrubber: re-read a batch of chunks and check they still decrypt (the tag catches any damage)
export function scrub(limit = 200): { checked: number; damaged: string[] } {
  const rows = sqlite.prepare("SELECT id FROM blobs ORDER BY random() LIMIT ?").all(limit) as { id: string }[];
  const damaged: string[] = [];
  for (const r of rows) {
    try {
      readChunk(r.id);
    } catch {
      damaged.push(r.id);
    }
  }
  if (damaged.length) sqlite.prepare("INSERT INTO audit_log (at, event, detail) VALUES (?, 'damaged-chunks', ?)").run(iso(), JSON.stringify(damaged));
  return { checked: rows.length, damaged };
}
