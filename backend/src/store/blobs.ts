import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { mac, open, seal } from "./crypto.js";
import { dataKeys } from "./keys.js";
import { BLOB_DIR } from "./paths.js";

// Content-addressed, encrypted chunk store (design §6.4).
//  - files are cut into 4 MiB chunks
//  - chunk id = HMAC-SHA256(mac key, bytes): same bytes → same id → stored once; the id reveals nothing
//  - each chunk is AES-256-GCM sealed with its id as associated data, written once, never edited
export const CHUNK = 4 * 1024 * 1024;

export const chunkPath = (id: string) => join(BLOB_DIR, id.slice(0, 2), id.slice(2, 4), id);

export type StoredFile = { chunks: string[]; sizes: number[]; size: number; sha256: string };

function writeChunk(id: string, bytes: Buffer): { created: boolean; stored: number } {
  const p = chunkPath(id);
  if (existsSync(p)) return { created: false, stored: statSync(p).size };
  mkdirSync(join(BLOB_DIR, id.slice(0, 2), id.slice(2, 4)), { recursive: true });
  const sealed = seal(dataKeys().blob, bytes, Buffer.from(id));
  const tmp = `${p}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, sealed);
  renameSync(tmp, p); // atomic: a chunk is either fully there or not at all
  return { created: true, stored: sealed.length };
}

export function readChunk(id: string): Buffer {
  return open(dataKeys().blob, readFileSync(chunkPath(id)), Buffer.from(id));
}

// Store a stream of bytes. onChunk is told about every chunk so the caller can count references.
export async function putStream(source: AsyncIterable<Uint8Array>, onChunk: (id: string, size: number, stored: number, created: boolean) => void): Promise<StoredFile> {
  const hash = createHash("sha256");
  const chunks: string[] = [];
  const sizes: number[] = [];
  let size = 0;
  let parts: Buffer[] = [];
  let have = 0;
  const flush = (all: boolean) => {
    while (have >= CHUNK || (all && have > 0)) {
      const joined = Buffer.concat(parts);
      const piece = joined.subarray(0, Math.min(CHUNK, joined.length));
      const rest = joined.subarray(piece.length);
      const id = mac(dataKeys().mac, piece);
      const { created, stored } = writeChunk(id, piece);
      onChunk(id, piece.length, stored, created);
      chunks.push(id);
      sizes.push(piece.length);
      parts = rest.length ? [Buffer.from(rest)] : [];
      have = rest.length;
    }
  };
  for await (const u of source) {
    const b = Buffer.from(u);
    hash.update(b);
    size += b.length;
    parts.push(b);
    have += b.length;
    if (have >= CHUNK) flush(false);
  }
  flush(true);
  return { chunks, sizes, size, sha256: hash.digest("hex") };
}

// Read bytes [start, end] (inclusive) of a stored file, decrypting only the chunks that cover it.
export async function* readRange(file: { chunks: string[]; sizes: number[] }, start: number, end: number): AsyncGenerator<Buffer> {
  let offset = 0;
  for (let i = 0; i < file.chunks.length; i++) {
    const len = file.sizes[i];
    const cStart = offset;
    const cEnd = offset + len - 1;
    offset += len;
    if (cEnd < start) continue;
    if (cStart > end) break;
    const plain = readChunk(file.chunks[i]);
    yield plain.subarray(Math.max(0, start - cStart), Math.min(len, end - cStart + 1));
  }
}

export function deleteChunk(id: string) {
  try {
    unlinkSync(chunkPath(id));
  } catch {}
}

// Every chunk file on disk (used by the garbage collector and the scrubber)
export function* allChunkIds(): Generator<string> {
  if (!existsSync(BLOB_DIR)) return;
  for (const a of readdirSync(BLOB_DIR)) for (const b of readdirSync(join(BLOB_DIR, a))) for (const f of readdirSync(join(BLOB_DIR, a, b))) if (!f.endsWith(".tmp")) yield f;
}
