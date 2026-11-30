"use client";
import { useCallback, useEffect, useState } from "react";
import * as WebAuthn from "@simplewebauthn/browser";
import { api } from "@/lib/api";
import { supabase } from "@/lib/supabase";
import { Topbar } from "@/components/workspace/Workspace";

// Self-hosted app settings: devices, recovery key, backups, export.
type Device = { id: string; name: string; approved: boolean; user_agent: string | null; last_seen_at: string };
type AiKey = { id: string; name: string; can_write: number; created_at: string; last_used_at: string | null };
type System = { dataDir: string; backupDir: string; lastBackupAt: string | null; keystore: string; version: string };
type PasskeyApi = {
  startAuthentication: () => Promise<{ data: { options: unknown; challenge_id: string } | null; error: Error | null }>;
  verifyAuthentication: (a: { challengeId: string; credential: unknown }) => Promise<{ error: Error | null }>;
};

// Face ID / Touch ID / Windows Hello again, for the big actions
async function confirmWithPasskey() {
  const passkey = (supabase().auth as unknown as { passkey: PasskeyApi }).passkey;
  const { data, error } = await passkey.startAuthentication();
  if (error || !data) throw error ?? new Error("Couldn't start Face ID");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const credential = await WebAuthn.startAuthentication({ optionsJSON: data.options as any });
  const r = await passkey.verifyAuthentication({ challengeId: data.challenge_id, credential });
  if (r.error) throw r.error;
}
const token = async () => (await supabase().auth.getSession()).data.session?.access_token ?? "";
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : "never");

export default function Settings() {
  const [devices, setDevices] = useState<Device[] | null>(null);
  const [sys, setSys] = useState<System | null>(null);
  const [dir, setDir] = useState("");
  const [msg, setMsg] = useState("");
  const [ok, setOk] = useState(false); // green for done, red for a problem
  const [busy, setBusy] = useState("");
  const [newKey, setNewKey] = useState<string | null>(null);
  const [aiKeys, setAiKeys] = useState<AiKey[]>([]);
  const [aiName, setAiName] = useState("Claude");
  const [aiWrite, setAiWrite] = useState(false);
  const [aiMade, setAiMade] = useState<string | null>(null);

  const load = useCallback(() => {
    api<Device[]>("/devices").then(setDevices).catch(() => setDevices([]));
    api<System>("/system").then((s) => (setSys(s), setDir(s.backupDir))).catch(() => {});
    api<AiKey[]>("/keys/ai").then(setAiKeys).catch(() => setAiKeys([]));
  }, []);
  useEffect(load, [load]);

  const run = (label: string, f: () => Promise<unknown>) => async () => {
    setBusy(label);
    setMsg("");
    setOk(true);
    try {
      await f();
    } catch (e) {
      setOk(false);
      setMsg((e as Error).message);
    } finally {
      setBusy("");
      load();
    }
  };

  const exportAll = run("export", async () => {
    await confirmWithPasskey();
    const res = await fetch("/api/export", { headers: { Authorization: `Bearer ${await token()}` } });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? "Export failed");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(await res.blob());
    a.download = `tommy-attic-export-${new Date().toISOString().slice(0, 10)}.zip`;
    a.click();
    setMsg(`Exported ${(res.headers.get("X-Export-Count") ?? "").replace(/\b1 pages\b/, "1 page").replace(/\b1 files\b/, "1 file")}`);
  });

  return (
    <>
      <Topbar />
      <div className="page settings">
        <h1 className="page-heading">Settings</h1>
        {msg && <div className={`notice ${ok ? "ok" : ""}`}>{msg}</div>}

        <h2>Devices</h2>
        <ul className="list">
          {devices?.map((d) => (
            <li key={d.id}>
              <span className="list-main">{d.name}</span>
              <span className="muted small">{d.approved ? "Trusted" : "Not trusted"} · {when(d.last_seen_at)}</span>
              <button className="text-btn" disabled={!!busy} onClick={run("trust", async () => (await confirmWithPasskey(), api(`/devices/${d.id}/trust`, { method: "POST", body: JSON.stringify({ approved: !d.approved }) })))}>
                {d.approved ? "Untrust" : "Trust"}
              </button>
              <button className="text-btn danger" disabled={!!busy} onClick={run("remove", async () => (await confirmWithPasskey(), api(`/devices/${d.id}`, { method: "DELETE" })))}>
                Remove
              </button>
            </li>
          ))}
        </ul>
        <button className="btn secondary" disabled={!!busy} onClick={run("everywhere", async () => (await confirmWithPasskey(), api("/devices/logout-everywhere", { method: "POST" }), location.assign("/login")))}>
          Log out everywhere
        </button>

        <h2>Recovery key</h2>
        <p className="muted small">It opens your notes on a new computer and unlocks your backups. Make a new one if the old one may have been seen; the old one stops working.</p>
        {newKey ? (
          <>
            <pre className="recovery-key">{newKey}</pre>
            <p className="muted small">Save it now. Then confirm on the setup screen the next time you open the app.</p>
          </>
        ) : (
          <button className="btn secondary" disabled={!!busy} onClick={run("recovery", async () => (await confirmWithPasskey(), setNewKey((await api<{ key: string }>("/keys/recovery/replace", { method: "POST" })).key)))}>
            Make a new recovery key
          </button>
        )}

        <h2>Backups</h2>
        <p className="muted small">Every night an encrypted copy is saved to this folder. Pick a Google Drive, OneDrive or Dropbox folder to keep it off this computer. Last backup: {when(sys?.lastBackupAt ?? null)}.</p>
        <div className="settings-row">
          <input className="input" value={dir} onChange={(e) => setDir(e.target.value)} placeholder="Full path of a folder" />
          <button className="btn secondary" disabled={!!busy || dir === sys?.backupDir} onClick={run("dir", () => api("/system/backup", { method: "PUT", body: JSON.stringify({ dir }) }))}>Save</button>
          <button className="btn secondary" disabled={!!busy} onClick={run("backup", async () => setMsg(`Backed up to ${(await api<{ folder: string }>("/system/backup/run", { method: "POST" })).folder}`))}>
            {busy === "backup" ? "Backing up…" : "Back up now"}
          </button>
        </div>

        <h2>AI access</h2>
        <p className="muted small">
          Let Claude, ChatGPT or another app that supports MCP search and read your notes. Add this as a connector:{" "}
          <code>{typeof window !== "undefined" ? `${location.origin}/api/mcp` : "/api/mcp"}</code> with a key below. Read-only keys can search and read; write keys can
          also add pages and text. Every change shows in page history.
        </p>
        <ul className="list">
          {aiKeys.map((k) => (
            <li key={k.id}>
              <span className="list-main">{k.name}</span>
              <span className="muted small">{k.can_write ? "Read and write" : "Read only"} · last used {when(k.last_used_at)}</span>
              <button className="text-btn danger" disabled={!!busy} onClick={run("revoke", () => api(`/keys/ai/${k.id}`, { method: "DELETE" }))}>Turn off</button>
            </li>
          ))}
        </ul>
        {aiMade ? (
          <>
            <pre className="recovery-key">{aiMade}</pre>
            <p className="muted small">Copy this key into the AI app now. It is shown only once.</p>
            <button className="btn secondary" onClick={() => (navigator.clipboard.writeText(aiMade), setAiMade(null))}>Copy and close</button>
          </>
        ) : (
          <div className="settings-row">
            <input className="input" value={aiName} onChange={(e) => setAiName(e.target.value)} placeholder="Name, e.g. Claude" />
            <label className="muted small" style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <input type="checkbox" checked={aiWrite} onChange={(e) => setAiWrite(e.target.checked)} /> can write
            </label>
            <button className="btn secondary" disabled={!!busy} onClick={run("ai", async () => (await confirmWithPasskey(), setAiMade((await api<{ key: string }>("/keys/ai", { method: "POST", body: JSON.stringify({ name: aiName, canWrite: aiWrite }) })).key)))}>
              Make a key
            </button>
          </div>
        )}

        <h2>Export</h2>
        <p className="muted small">Download every page as a text file and every file under its real name, in one .zip.</p>
        <button className="btn secondary" disabled={!!busy} onClick={exportAll}>{busy === "export" ? "Exporting…" : "Export everything"}</button>

        {sys && (
          <p className="muted small" style={{ marginTop: 32 }}>
            Data: {sys.dataDir} · Key kept by: {sys.keystore} · Version {sys.version}
          </p>
        )}
      </div>
    </>
  );
}
