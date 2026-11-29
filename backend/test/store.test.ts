import { mkdtempSync, readFileSync, readdirSync, existsSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, beforeAll } from "vitest";
import { randomBytes } from "node:crypto";

// A throwaway data folder and key store for this test file only
const root = mkdtempSync(join(tmpdir(), "ta-store-"));
process.env.DATA_DIR = join(root, "data");
process.env.BACKUP_DIR = join(root, "backups");
process.env.XDG_CONFIG_HOME = join(root, "config");
process.env.TA_KEYSTORE = "file";

const keys = await import("../src/store/keys.js");
const crypto = await import("../src/store/crypto.js");

let recovery = "";
beforeAll(() => {
  expect(keys.startKeys()).toBe("unlocked");
  recovery = keys.pendingRecoveryKey()!;
});

describe("recovery key", () => {
  it("is 13 groups, checks itself, and survives typos in case and spacing", () => {
    expect(recovery.split("-")).toHaveLength(14);
    expect(crypto.normalizeRecoveryKey(recovery.toLowerCase().replace(/-/g, " "))).not.toBeNull();
    const broken = (recovery[0] === "A" ? "B" : "A") + recovery.slice(1);
    expect(crypto.normalizeRecoveryKey(broken)).toBeNull();
  });
  it("must be confirmed with its last characters", () => {
    expect(keys.confirmRecoverySaved("ZZZZ")).toBe(false);
    expect(keys.confirmRecoverySaved(recovery.replace(/-/g, "").slice(-4))).toBe(true);
    expect(keys.pendingRecoveryKey()).toBeNull();
  });
});

describe("encrypted database", () => {
  it("stores items and never writes plain text to disk", async () => {
    const { db, sqlite } = await import("../src/local/db.js");
    const { error } = await db.from("notes").insert({ title: "Secret diary entry", markdown: "very private words" });
    expect(error).toBeNull();
    const { data } = await db.from("notes").select("id,title").eq("title", "Secret diary entry").single();
    expect(data.title).toBe("Secret diary entry");
    const item = sqlite.prepare("SELECT type FROM items WHERE id = ?").get(data.id) as { type: string };
    expect(item.type).toBe("page");
    sqlite.pragma("wal_checkpoint(TRUNCATE)");
    const raw = readFileSync(join(process.env.DATA_DIR!, "notes.db"));
    expect(raw.includes("very private words")).toBe(false);
    expect(raw.includes("SQLite format 3")).toBe(false);
  });
  it("updates and trashes pages through the notes view", async () => {
    const { db } = await import("../src/local/db.js");
    const { data: n } = await db.from("notes").insert({ title: "Draft" }).select("id").single();
    await db.from("notes").update({ title: "Final" }).eq("id", n.id);
    await db.rpc("set_trashed", { root: n.id, trashed: true });
    const { data } = await db.from("notes").select("title,deleted_at").eq("id", n.id).single();
    expect(data.title).toBe("Final");
    expect(data.deleted_at).not.toBeNull();
  });
  it("finds pages with full-text search", async () => {
    const { sqlite } = await import("../src/local/db.js");
    const hits = sqlite.prepare("SELECT i.title FROM item_search s JOIN items i ON i.rowid = s.rowid WHERE item_search MATCH ?").all('"private"') as { title: string }[];
    expect(hits.map((h) => h.title)).toContain("Secret diary entry");
  });
});

async function* bytes(buf: Buffer, step = 1_000_003) {
  for (let i = 0; i < buf.length; i += step) yield buf.subarray(i, i + step);
}
const collect = async (it: AsyncIterable<Buffer>) => {
  const parts: Buffer[] = [];
  for await (const p of it) parts.push(p);
  return Buffer.concat(parts);
};

describe("encrypted chunk store", () => {
  const big = randomBytes(9 * 1024 * 1024 + 123); // random, so no two chunks match by accident

  it("splits into 4 MiB chunks, stores them encrypted, and gives back the exact bytes", async () => {
    const files = await import("../src/store/files.js");
    const f = await files.createFile({ name: "report.pdf", mime: "application/pdf", body: bytes(big) });
    const rec = files.getFile(f.id)!;
    expect(rec.chunks).toHaveLength(3);
    expect(rec.title).toBe("report.pdf");
    expect(await collect(files.readFileRange(rec, 0, rec.size - 1))).toEqual(big);
    // nothing on disk is named after the file or readable
    const blobDir = join(process.env.DATA_DIR!, "blobs");
    const onDisk = readdirSync(blobDir, { recursive: true }).map(String);
    expect(onDisk.some((p) => p.includes("report"))).toBe(false);
  });

  it("reads any byte range, decrypting only what it needs", async () => {
    const files = await import("../src/store/files.js");
    const f = await files.createFile({ name: "clip.mp4", mime: "video/mp4", body: bytes(big) });
    const rec = files.getFile(f.id)!;
    const a = 4 * 1024 * 1024 - 10;
    const b = 4 * 1024 * 1024 + 20;
    expect(await collect(files.readFileRange(rec, a, b))).toEqual(big.subarray(a, b + 1));
  });

  it("stores identical content once", async () => {
    const { sqlite } = await import("../src/local/db.js");
    const rows = sqlite.prepare("SELECT ref_count FROM blobs").all() as { ref_count: number }[];
    expect(rows).toHaveLength(3); // two files, same bytes, three shared chunks
    expect(rows.every((r) => r.ref_count === 2)).toBe(true);
  });

  it("detects a damaged chunk", async () => {
    const { chunkPath, readChunk } = await import("../src/store/blobs.js");
    const { sqlite } = await import("../src/local/db.js");
    const { writeFileSync } = await import("node:fs");
    const id = (sqlite.prepare("SELECT id FROM blobs LIMIT 1").get() as { id: string }).id;
    const p = chunkPath(id);
    const good = readFileSync(p);
    const bad = Buffer.from(good);
    bad[100] ^= 1;
    writeFileSync(p, bad);
    expect(() => readChunk(id)).toThrow();
    writeFileSync(p, good);
  });

  it("removes chunks once no file uses them", async () => {
    const files = await import("../src/store/files.js");
    const { sqlite } = await import("../src/local/db.js");
    const ids = (sqlite.prepare("SELECT item_id FROM file_info").all() as { item_id: string }[]).map((r) => r.item_id);
    ids.forEach(files.purgeFile);
    sqlite.prepare("UPDATE blobs SET created_at = '2000-01-01T00:00:00Z'").run();
    expect(files.collectGarbage().deleted).toBe(3);
    expect(sqlite.prepare("SELECT count(*) AS n FROM blobs").get()).toEqual({ n: 0 });
  });
});

describe("backup, export and recovery", () => {
  it("backs up an encrypted copy, exports readable files, and the recovery tool rebuilds everything from the backup", async () => {
    const files = await import("../src/store/files.js");
    const { db } = await import("../src/local/db.js");
    const { runBackup } = await import("../src/store/backup.js");
    const { exportAll, folderSink } = await import("../src/store/export.js");
    await db.from("notes").insert({ title: "Trip plan", markdown: "Kyoto in spring" });
    const pdf = randomBytes(5 * 1024 * 1024);
    await files.createFile({ name: "tickets.pdf", mime: "application/pdf", body: bytes(pdf) });

    const dest = join(root, "drive-folder");
    const b = runBackup(dest);
    expect(b.chunksCopied).toBe(2);
    expect(runBackup(dest).chunksCopied).toBe(0); // second run copies nothing new
    const all = readdirSync(dest, { recursive: true }).map(String);
    for (const f of all) {
      const p = join(dest, f);
      if (!statSync(p).isFile()) continue;
      const d = readFileSync(p);
      expect(d.includes("Kyoto in spring")).toBe(false);
      expect(d.includes(pdf.subarray(0, 64))).toBe(false);
    }

    const out = join(root, "export");
    const r = await exportAll(folderSink(out));
    expect(r.files).toBeGreaterThanOrEqual(1);
    expect(readFileSync(join(out, "Trip plan.md"), "utf8")).toContain("Kyoto in spring");
    expect(readFileSync(join(out, "Files", "tickets.pdf")).equals(pdf)).toBe(true);

    // the recovery tool, run as its own program on the backup folder with only the recovery key
    const { execFileSync } = await import("node:child_process");
    const rec = join(root, "recovered");
    const day = readdirSync(dest).find((d) => /^\d{4}-/.test(d))!;
    const msg = execFileSync(process.execPath, ["--import", "tsx", "src/index.ts", "--recover", "--key", recovery, "--data", join(dest, day), "--blobs", join(dest, "blobs"), "--out", rec], { cwd: join(__dirname, ".."), encoding: "utf8", env: { ...process.env, DATA_DIR: "", TA_KEYSTORE: "file" } });
    expect(msg).toMatch(/Recovered \d+ pages and \d+ files/);
    expect(readFileSync(join(rec, "Trip plan.md"), "utf8")).toContain("Kyoto in spring");
    expect(readFileSync(join(rec, "Files", "tickets.pdf")).equals(pdf)).toBe(true);
  }, 60_000);
});

describe("a new machine", () => {
  it("starts locked without the master key and opens with the recovery key", async () => {
    const w = JSON.parse(readFileSync(join(process.env.DATA_DIR!, "keys.json"), "utf8"));
    const { fileFor } = await import("../src/store/keystore.js");
    const keyFile = fileFor(w.install);
    expect(existsSync(keyFile)).toBe(true);
    rmSync(keyFile);
    expect(keys.startKeys()).toBe("locked");
    expect(keys.unlockWithRecovery("0000-0000-0000-0000-0000-0000-0000-0000-0000-0000-0000-0000-0000-0")).toBe(false);
    expect(keys.unlockWithRecovery(recovery)).toBe(true);
    expect(existsSync(keyFile)).toBe(true);
    expect(keys.startKeys()).toBe("unlocked");
  });
});
