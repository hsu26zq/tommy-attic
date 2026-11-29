// Recovery tool (design §13): opens a data folder or a backup with the recovery key and writes
// every page as markdown and every file under its real name. Works without the app's server.
//   TommyAttic --recover --key "XXXX-…" --data <data or backup day folder> [--blobs <blobs folder>] --out <folder>
import { cpSync, existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

export async function recover(argv: string[]) {
  const arg = (n: string) => {
    const i = argv.indexOf(n);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const key = arg("--key");
  const data = resolve(arg("--data") ?? "data");
  const out = resolve(arg("--out") ?? "recovered");
  if (!key) throw new Error('Give your recovery key: --key "XXXX-XXXX-…"');
  if (!existsSync(join(data, "keys.json")) || !existsSync(join(data, "notes.db"))) throw new Error(`No notes.db + keys.json in ${data}`);
  // work on a copy so the original is never touched
  const work = mkdtempSync(join(tmpdir(), "ta-recover-"));
  cpSync(join(data, "notes.db"), join(work, "notes.db"));
  if (existsSync(join(data, "notes.db-wal"))) cpSync(join(data, "notes.db-wal"), join(work, "notes.db-wal"));
  cpSync(join(data, "keys.json"), join(work, "keys.json"));
  process.env.DATA_DIR = work;
  process.env.BACKUP_DIR = join(work, "b");
  process.env.TA_MASTER_KEY = "0".repeat(64); // never stored: unlocking below re-derives the keys from the recovery key
  const blobs = resolve(arg("--blobs") ?? join(data, "blobs"));
  const keys = await import("./store/keys.js");
  const paths = await import("./store/paths.js");
  paths.ensureDirs();
  if (existsSync(blobs)) cpSync(blobs, paths.BLOB_DIR, { recursive: true });
  if (!keys.unlockWithRecovery(key)) throw new Error("That recovery key doesn't open this data");
  const { exportAll, folderSink } = await import("./store/export.js");
  const r = await exportAll(folderSink(out));
  console.log(`Recovered ${r.pages} pages and ${r.files} files into ${out}`);
}
