import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { existsSync, mkdirSync } from "node:fs";
import { isAbsolute } from "node:path";
import { requireOwner, type AuthVars } from "../auth.js";
import { backupDir, lastBackupAge, runBackup } from "../store/backup.js";
import { keystoreName } from "../store/keystore.js";
import { DATA_DIR } from "../store/paths.js";
import { readSettings, writeSettings } from "../store/settings.js";

// Settings page data: where things are, backups.
const system = new Hono<{ Variables: AuthVars }>();
system.use("*", requireOwner);

system.get("/", (c) => {
  const age = lastBackupAge();
  return c.json({ dataDir: DATA_DIR, backupDir: backupDir(), lastBackupAt: Number.isFinite(age) ? new Date(Date.now() - age).toISOString() : null, keystore: keystoreName(), version: process.env.TA_VERSION ?? "dev" });
});

system.put("/backup", async (c) => {
  const { dir } = await c.req.json().catch(() => ({ dir: "" }));
  if (typeof dir !== "string" || !isAbsolute(dir)) throw new HTTPException(400, { message: "Give the full path of a folder" });
  try {
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  } catch {
    throw new HTTPException(400, { message: "Can't create that folder" });
  }
  writeSettings({ ...readSettings(), backupDir: dir });
  return c.json({ backupDir: dir });
});

system.post("/backup/run", (c) => {
  const r = runBackup();
  return c.json({ ok: true, folder: r.folder, chunksCopied: r.chunksCopied });
});

export default system;
