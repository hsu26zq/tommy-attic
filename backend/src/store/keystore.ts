import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir, platform } from "node:os";
import { join } from "node:path";

// The master key is kept by the operating system, never in the data folder:
//  Windows: protected with DPAPI (only this Windows user can unlock it), stored under %LOCALAPPDATA%
//  macOS:   the login Keychain
//  Linux:   the Secret Service (GNOME Keyring / KWallet) when available, else a 0600 file in ~/.config
// Servers / Docker pass it in TA_MASTER_KEY (hex) instead.
const SERVICE = "tommy-attic";

const run = (cmd: string, args: string[], input?: string) =>
  execFileSync(cmd, args, { input, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], windowsHide: true }).trim();

export function fileFor(installId: string) {
  const base =
    platform() === "win32"
      ? join(process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "TommyAttic")
      : join(process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), "tommy-attic");
  mkdirSync(base, { recursive: true });
  return join(base, `master-${installId}.key`);
}

const hasSecretTool = () => {
  try {
    run("secret-tool", ["--version"]);
    return true;
  } catch {
    return false;
  }
};

export function keystoreName(): string {
  if (process.env.TA_MASTER_KEY) return "environment variable";
  if (process.env.TA_KEYSTORE === "file") return "key file";
  if (platform() === "win32") return "Windows (DPAPI)";
  if (platform() === "darwin") return "macOS Keychain";
  return hasSecretTool() ? "Secret Service" : "key file";
}

export function loadMaster(installId: string): Buffer | null {
  if (process.env.TA_MASTER_KEY) return Buffer.from(process.env.TA_MASTER_KEY, "hex");
  try {
    const kind = keystoreName();
    if (kind === "Windows (DPAPI)") {
      const f = fileFor(installId);
      if (!existsSync(f)) return null;
      const out = run("powershell", ["-NoProfile", "-NonInteractive", "-Command",
        `Add-Type -AssemblyName System.Security; $b=[Convert]::FromBase64String((Get-Content -Raw '${f}')); [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Unprotect($b,$null,'CurrentUser'))`]);
      return Buffer.from(out, "base64");
    }
    if (kind === "macOS Keychain") return Buffer.from(run("security", ["find-generic-password", "-s", SERVICE, "-a", installId, "-w"]), "hex");
    if (kind === "Secret Service") {
      const out = run("secret-tool", ["lookup", "service", SERVICE, "install", installId]);
      return out ? Buffer.from(out, "hex") : null;
    }
    const f = fileFor(installId);
    return existsSync(f) ? Buffer.from(readFileSync(f, "utf8").trim(), "hex") : null;
  } catch {
    return null;
  }
}

export function saveMaster(installId: string, key: Buffer) {
  if (process.env.TA_MASTER_KEY) return; // the environment owns it
  const kind = keystoreName();
  if (kind === "Windows (DPAPI)") {
    const out = run("powershell", ["-NoProfile", "-NonInteractive", "-Command",
      `Add-Type -AssemblyName System.Security; [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect([Convert]::FromBase64String('${key.toString("base64")}'),$null,'CurrentUser'))`]);
    writeFileSync(fileFor(installId), out);
  } else if (kind === "macOS Keychain") {
    run("security", ["add-generic-password", "-U", "-s", SERVICE, "-a", installId, "-w", key.toString("hex")]);
  } else if (kind === "Secret Service") {
    run("secret-tool", ["store", "--label", "Tommy Attic master key", "service", SERVICE, "install", installId], key.toString("hex"));
  } else {
    const f = fileFor(installId);
    writeFileSync(f, key.toString("hex"), { mode: 0o600 });
    chmodSync(f, 0o600);
  }
}

export function forgetMaster(installId: string) {
  try {
    const kind = keystoreName();
    if (kind === "macOS Keychain") run("security", ["delete-generic-password", "-s", SERVICE, "-a", installId]);
    else if (kind === "Secret Service") run("secret-tool", ["clear", "service", SERVICE, "install", installId]);
    else if (existsSync(fileFor(installId))) unlinkSync(fileFor(installId));
  } catch {}
}
