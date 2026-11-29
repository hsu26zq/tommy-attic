import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { APP_HOME } from "./paths.js";

// settings.json next to the program: small, human-editable, no secrets.
export type Settings = { port?: number; backupDir?: string; backupHour?: number };
const FILE = join(APP_HOME, "settings.json");

export function readSettings(): Settings {
  try {
    return existsSync(FILE) ? (JSON.parse(readFileSync(FILE, "utf8")) as Settings) : {};
  } catch {
    return {};
  }
}
export function writeSettings(s: Settings) {
  writeFileSync(FILE, JSON.stringify(s, null, 2) + "\n");
}
