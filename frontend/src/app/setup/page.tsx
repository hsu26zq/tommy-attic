"use client";
import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { api } from "@/lib/api";
import { LOCAL, supabase } from "@/lib/supabase";
import { afterLogin } from "@/lib/devices";

// One-time page: open the setup link on your iPhone, confirm with Face ID, and a new passkey is saved.
function Setup() {
  const code = useSearchParams().get("code") ?? "";
  const router = useRouter();
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [recovery, setRecovery] = useState<string | null>(null);
  const [last, setLast] = useState("");

  async function go() {
    setBusy(true);
    setStatus("Setting up…");
    try {
      const { tokenHash } = await api<{ tokenHash: string }>("/auth/qr/setup", { method: "POST", body: JSON.stringify({ code }) });
      const { error } = await supabase().auth.verifyOtp({ token_hash: tokenHash, type: "magiclink" });
      if (error) throw error;
      setStatus("Confirm with Face ID…");
      const { error: regError } = await supabase().auth.registerPasskey();
      if (regError) throw regError;
      await afterLogin("passkey-setup");
      // Self-hosted first start: the recovery key is shown once and must be saved before going on
      if (LOCAL) {
        const r = await api<{ pending: boolean; key: string | null }>("/keys/recovery");
        if (r.pending && r.key) {
          setRecovery(r.key);
          setStatus("");
          return;
        }
      }
      setStatus("Done. Your new passkey is saved.");
      setTimeout(() => router.replace("/edit"), 1200);
    } catch (e) {
      setStatus((e as Error).message || "Something went wrong");
      setBusy(false);
    }
  }

  async function confirmRecovery() {
    try {
      await api("/keys/recovery/confirm", { method: "POST", body: JSON.stringify({ last }) });
      router.replace("/edit");
    } catch (e) {
      setStatus((e as Error).message);
    }
  }

  if (recovery) {
    const download = () => {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([`Tommy Attic recovery key\n\n${recovery}\n\nKeep this safe. It opens your notes on a new computer and unlocks your backups.\n`], { type: "text/plain" }));
      a.download = "tommy-attic-recovery-key.txt";
      a.click();
    };
    return (
      <div className="auth-wrap">
        <div className="auth-box">
          <h1 style={{ marginTop: 0 }}>Save your recovery key</h1>
          <p className="muted small">It opens your notes on a new computer and unlocks your backups. It is shown only now. If you lose it and every device, your notes can&apos;t be opened by anyone.</p>
          <pre className="recovery-key">{recovery}</pre>
          <div style={{ display: "flex", gap: 8 }}>
            <button className="btn secondary" onClick={download}>Download</button>
            <button className="btn secondary" onClick={() => navigator.clipboard.writeText(recovery)}>Copy</button>
            <button className="btn secondary" onClick={() => window.print()}>Print</button>
          </div>
          <p className="muted small" style={{ marginTop: 18 }}>To show you saved it, type the last 4 characters:</p>
          <input className="input" value={last} onChange={(e) => setLast(e.target.value)} maxLength={4} placeholder="XXXX" style={{ textTransform: "uppercase", letterSpacing: 2 }} />
          <button className="btn" onClick={confirmRecovery} disabled={last.length < 4} style={{ width: "100%", marginTop: 10 }}>I saved it</button>
          {status && <p className="muted small">{status}</p>}
        </div>
      </div>
    );
  }

  return (
    <div className="auth-wrap">
      <div className="auth-box" style={{ textAlign: "center" }}>
        <h1>New passkey</h1>
        <p className="muted small">Open this on your iPhone. This link works once and expires in 30 minutes.</p>
        <button className="btn" onClick={go} disabled={busy || !code} style={{ width: "100%" }}>
          Set up Face ID
        </button>
        {status && <p className="muted small">{status}</p>}
      </div>
    </div>
  );
}

export default function SetupPage() {
  return (
    <Suspense>
      <Setup />
    </Suspense>
  );
}
