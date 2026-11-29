import { mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

// Where the data lives. Portable builds set TA_HOME to the app folder, so data sits next to the program.
// DATA_DIR overrides everything (Docker, tests).
export const APP_HOME = resolve(process.env.TA_HOME ?? process.cwd());
export const DATA_DIR = resolve(process.env.DATA_DIR ?? join(APP_HOME, "data"));
export const BLOB_DIR = join(DATA_DIR, "blobs");
export const BACKUP_DIR = resolve(process.env.BACKUP_DIR ?? join(APP_HOME, "backups"));
export const DB_FILE = join(DATA_DIR, "notes.db");
export const KEYS_FILE = join(DATA_DIR, "keys.json");

export function ensureDirs() {
  for (const d of [DATA_DIR, BLOB_DIR, BACKUP_DIR]) mkdirSync(d, { recursive: true });
}
export const parent = (p: string) => dirname(p);
