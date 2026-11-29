import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { newKey, newRecoveryKey, normalizeRecoveryKey, open, recoveryKek, seal } from "./crypto.js";
import { keystoreName, loadMaster, saveMaster } from "./keystore.js";
import { DB_FILE, KEYS_FILE, ensureDirs } from "./paths.js";

// Key layout (design §9.2):
//  master key  — kept by the OS key store, never in the folder
//  data keys   — db (SQLCipher), blob (chunk encryption), mac (chunk ids); stored in keys.json,
//                wrapped twice: by the master key and by a key derived from the recovery key.
export type DataKeys = { db: Buffer; blob: Buffer; mac: Buffer };
type Wrapped = { install: string; v: 1; byMaster: string; byRecovery: { salt: string; data: string }; recoveryConfirmed: boolean; createdAt: string };

const AAD = Buffer.from("tommy-attic keys v1");
const pack = (k: DataKeys) => Buffer.from(JSON.stringify({ db: k.db.toString("hex"), blob: k.blob.toString("hex"), mac: k.mac.toString("hex") }));
const unpack = (b: Buffer): DataKeys => {
  const j = JSON.parse(b.toString());
  return { db: Buffer.from(j.db, "hex"), blob: Buffer.from(j.blob, "hex"), mac: Buffer.from(j.mac, "hex") };
};

function write(w: Wrapped) {
  const tmp = KEYS_FILE + ".tmp";
  writeFileSync(tmp, JSON.stringify(w, null, 2));
  renameSync(tmp, KEYS_FILE);
}
const read = (): Wrapped => JSON.parse(readFileSync(KEYS_FILE, "utf8"));

function wrapRecovery(keys: DataKeys) {
  const recovery = newRecoveryKey();
  const salt = randomBytes(16);
  const data = seal(recoveryKek(normalizeRecoveryKey(recovery)!, salt), pack(keys), AAD).toString("base64");
  return { recovery, byRecovery: { salt: salt.toString("base64"), data } };
}

let keys: DataKeys | null = null;
let pendingRecovery: string | null = null; // shown once, then forgotten

export type KeyState = "unlocked" | "locked" | "missing-keys";

// Called once at start. Creates keys on a brand-new folder.
export function startKeys(): KeyState {
  ensureDirs();
  if (!existsSync(KEYS_FILE)) {
    if (existsSync(DB_FILE)) return "missing-keys"; // data without its keys: restore keys.json from a backup
    const fresh: DataKeys = { db: newKey(), blob: newKey(), mac: newKey() };
    const master = newKey();
    const install = randomUUID();
    saveMaster(install, master);
    const { recovery, byRecovery } = wrapRecovery(fresh);
    write({ install, v: 1, byMaster: seal(master, pack(fresh), AAD).toString("base64"), byRecovery, recoveryConfirmed: false, createdAt: new Date().toISOString() });
    keys = fresh;
    pendingRecovery = recovery;
    console.log(`[keys] new encryption keys created; master key kept in ${keystoreName()}`);
    return "unlocked";
  }
  const w = read();
  const master = loadMaster(w.install);
  if (!master) return "locked";
  try {
    keys = unpack(open(master, Buffer.from(w.byMaster, "base64"), AAD));
  } catch {
    return "locked";
  }
  if (!w.recoveryConfirmed) {
    // never confirmed as saved: make a fresh one to show (the old one was never seen)
    const { recovery, byRecovery } = wrapRecovery(keys);
    write({ ...w, byRecovery });
    pendingRecovery = recovery;
  }
  return "unlocked";
}

// New machine, or the OS key store lost the master key: the recovery key opens everything again.
export function unlockWithRecovery(input: string): boolean {
  const norm = normalizeRecoveryKey(input);
  if (!norm || !existsSync(KEYS_FILE)) return false;
  const w = read();
  try {
    keys = unpack(open(recoveryKek(norm, Buffer.from(w.byRecovery.salt, "base64")), Buffer.from(w.byRecovery.data, "base64"), AAD));
  } catch {
    return false;
  }
  const master = newKey();
  saveMaster(w.install, master);
  write({ ...w, byMaster: seal(master, pack(keys), AAD).toString("base64"), recoveryConfirmed: true });
  return true;
}

export function dataKeys(): DataKeys {
  if (!keys) throw new Error("Storage is locked");
  return keys;
}
export const isUnlocked = () => !!keys;

// The recovery key is handed out exactly until the owner confirms it is saved
export const pendingRecoveryKey = () => pendingRecovery;
export function confirmRecoverySaved(lastChars: string): boolean {
  if (!pendingRecovery) return true;
  const want = pendingRecovery.replace(/-/g, "").slice(-4);
  if (lastChars.toUpperCase().replace(/[^0-9A-Z]/g, "") !== want) return false;
  write({ ...read(), recoveryConfirmed: true });
  pendingRecovery = null;
  return true;
}
// A trusted device can ask for a new recovery key (after Face ID); the old one stops working.
export function replaceRecoveryKey(): string {
  const { recovery, byRecovery } = wrapRecovery(dataKeys());
  write({ ...read(), byRecovery, recoveryConfirmed: false });
  pendingRecovery = recovery;
  return recovery;
}
