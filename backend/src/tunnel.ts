import { spawn } from "node:child_process";

// With TUNNEL_TOKEN set (from Cloudflare → Zero Trust → Tunnels), run the built-in Cloudflare connector,
// so the site is reachable at its Cloudflare address from anywhere. Restarts it if it stops.
export function startTunnel() {
  const token = process.env.TUNNEL_TOKEN?.trim();
  if (!token) return;
  const bin = process.env.TA_CLOUDFLARED ?? "cloudflared";
  let wait = 2000;
  const run = () => {
    const started = Date.now();
    const child = spawn(bin, ["tunnel", "--no-autoupdate", "run"], {
      env: { ...process.env, TUNNEL_TOKEN: token },
      stdio: ["ignore", "inherit", "inherit"],
    });
    child.on("error", (e) => console.error("[tunnel] could not start:", e.message));
    child.on("exit", (code) => {
      if (Date.now() - started > 60_000) wait = 2000; // ran fine for a while: retry quickly
      console.error(`[tunnel] stopped (${code}); restarting in ${wait / 1000}s`);
      setTimeout(run, wait);
      wait = Math.min(wait * 2, 60_000);
    });
    process.once("exit", () => child.kill());
  };
  console.log("[tunnel] starting Cloudflare connector");
  run();
}
