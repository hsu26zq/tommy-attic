"use client";
import * as Y from "yjs";
import { IndexeddbPersistence } from "y-indexeddb";
import { api, type Note, type NoteSummary } from "./api";
import { isTrustedHere } from "./supabase";

// Trusted devices keep a copy of every page, not only the ones opened (design §7.2):
//  - each page's text in the same on-device store the editor uses ("ta-note-<id>"), so opening it offline works
//  - each page's details (title, icon, settings) in a small store, so the page can be shown without the server
// Runs quietly in the background, one page at a time, and only fetches pages that changed since the last copy.
const DB = "ta-offline";
const STORE = "notes";
const DONE_KEY = "ta_offline_done"; // id → updated_at of the copy we have

function idb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
async function put(id: string, note: Omit<Note, "ydoc">) {
  const db = await idb();
  await new Promise<void>((res, rej) => {
    const t = db.transaction(STORE, "readwrite");
    t.objectStore(STORE).put(note, id);
    t.oncomplete = () => res();
    t.onerror = () => rej(t.error);
  });
  db.close();
}
export async function offlineNote(id: string): Promise<Note | null> {
  if (!isTrustedHere()) return null;
  try {
    const db = await idb();
    const v = await new Promise<Note | undefined>((res) => {
      const r = db.transaction(STORE).objectStore(STORE).get(id);
      r.onsuccess = () => res(r.result as Note | undefined);
      r.onerror = () => res(undefined);
    });
    db.close();
    return v ?? null;
  } catch {
    return null;
  }
}

const done = (): Record<string, string> => {
  try {
    return JSON.parse(localStorage.getItem(DONE_KEY) ?? "{}");
  } catch {
    return {};
  }
};

let running = false;
export async function keepOfflineCopy(list: NoteSummary[]) {
  if (running || !isTrustedHere() || typeof indexedDB === "undefined") return;
  running = true;
  try {
    const have = done();
    const todo = list.filter((n) => have[n.id] !== n.updated_at);
    for (const n of todo) {
      if (!navigator.onLine || !isTrustedHere()) break;
      await new Promise((r) => ("requestIdleCallback" in window ? window.requestIdleCallback(() => r(null), { timeout: 2000 }) : setTimeout(r, 200)));
      try {
        const full = await api<Note & { ydoc?: string | null }>(`/notes/${n.id}`);
        const { ydoc, ...details } = full;
        await put(n.id, details);
        if (ydoc) {
          // add the page's text to the on-device copy the editor reads (merges with anything already there)
          const doc = new Y.Doc();
          const local = new IndexeddbPersistence(`ta-note-${n.id}`, doc);
          await local.whenSynced;
          Y.applyUpdate(doc, Uint8Array.from(atob(ydoc), (c) => c.charCodeAt(0)));
          await new Promise((r) => setTimeout(r, 50));
          await local.destroy();
          doc.destroy();
        }
        have[n.id] = n.updated_at;
        localStorage.setItem(DONE_KEY, JSON.stringify(have));
      } catch {
        // offline or the page went away: try again next time
      }
    }
    // forget copies of pages that no longer exist
    const live = new Set(list.map((n) => n.id));
    for (const id of Object.keys(have)) if (!live.has(id)) delete have[id];
    localStorage.setItem(DONE_KEY, JSON.stringify(have));
  } finally {
    running = false;
  }
}
