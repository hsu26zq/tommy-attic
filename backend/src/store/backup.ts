import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { sqlite } from "../local/db.js";
import { allChunkIds, chunkPath } from "./blobs.js";
import { BACKUP_DIR, DB_FILE, KEYS_FILE } from "./paths.js";
import { readSettings } from "./settings.js";

// Nightly backup (design §13). Everything copied is already encrypted, so the backup folder can live
// anywhere, including a Google Drive / OneDrive / Dropbox synced folder.
//   <backupDir>/<YYYY-MM-DD>/notes.db + keys.json     one consistent database copy per day
//   <backupDir>/blobs/…                                 chunks, copied once (they never change)
export const backupDir = () => resolve(readSettings().backupDir || BACKUP_DIR);

export function runBackup(dest = backupDir()): { folder: string; chunksCopied: number } {
  const day = new Date().toISOString().slice(0, 10);
  const folder = join(dest, day);
  mkdirSync(folder, { recursive: true });

  // fold the journal into the file, then block writers while the file (and any journal left) is copied:
  // the pair is one consistent snapshot
  sqlite.pragma("wal_checkpoint(TRUNCATE)");
  sqlite.exec("BEGIN IMMEDIATE");
  try {
    copyFileSync(DB_FILE, join(folder, "notes.db.tmp"));
    if (existsSync(DB_FILE + "-wal") && statSync(DB_FILE + "-wal").size > 0) copyFileSync(DB_FILE + "-wal", join(folder, "notes.db-wal"));
    else rmSync(join(folder, "notes.db-wal"), { force: true });
  } finally {
    sqlite.exec("COMMIT");
  }
  copyFileSync(join(folder, "notes.db.tmp"), join(folder, "notes.db"));
  rmSync(join(folder, "notes.db.tmp"));
  copyFileSync(KEYS_FILE, join(folder, "keys.json"));

  let chunksCopied = 0;
  for (const id of allChunkIds()) {
    const to = join(dest, "blobs", id.slice(0, 2), id.slice(2, 4), id);
    if (existsSync(to)) continue;
    mkdirSync(join(dest, "blobs", id.slice(0, 2), id.slice(2, 4)), { recursive: true });
    copyFileSync(chunkPath(id), to + ".tmp");
    copyFileSync(to + ".tmp", to);
    rmSync(to + ".tmp");
    chunksCopied++;
  }
  writeFileSync(join(dest, "last-backup.txt"), new Date().toISOString() + "\n");
  prune(dest);
  return { folder, chunksCopied };
}

// keep the last 7 days and one per week for the 4 weeks before that
function prune(dest: string) {
  const days = readdirSync(dest).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort().reverse();
  const keep = new Set(days.slice(0, 7));
  const weeks = new Set<string>();
  for (const d of days.slice(7)) {
    const date = new Date(d + "T00:00:00Z");
    const week = `${date.getUTCFullYear()}-${Math.floor((date.getTime() / 864e5 + 3) / 7)}`;
    if (!weeks.has(week) && weeks.size < 4) (weeks.add(week), keep.add(d));
  }
  for (const d of days) if (!keep.has(d)) rmSync(join(dest, d), { recursive: true, force: true });
}

export function lastBackupAge(dest = backupDir()): number {
  try {
    return Date.now() - statSync(join(dest, "last-backup.txt")).mtimeMs;
  } catch {
    return Infinity;
  }
}
