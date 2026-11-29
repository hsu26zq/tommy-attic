import { spawn } from "node:child_process";
import { request, type IncomingMessage, type ServerResponse } from "node:http";
import { existsSync } from "node:fs";
import { dirname } from "node:path";

// The website (Next.js standalone build) runs as a child process on a private port; this server forwards
// every non-API request to it. The user still sees one app on one port.
export async function startWebChild(serverJs: string, port: number): Promise<(req: IncomingMessage, res: ServerResponse) => void> {
  if (!existsSync(serverJs)) throw new Error(`Website not found at ${serverJs}`);
  const packaged = !!process.env.TA_PACKAGED; // inside the single executable the entry decides what to run
  const child = spawn(process.execPath, packaged ? ["--web"] : [serverJs], {
    cwd: dirname(serverJs),
    env: { ...process.env, PORT: String(port), HOSTNAME: "127.0.0.1", NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1" },
    stdio: ["ignore", "ignore", "inherit"],
    windowsHide: true,
  });
  const stop = () => child.kill();
  process.on("exit", stop);
  child.on("exit", (code) => {
    if (code !== null && code !== 0) console.error(`[web] website process stopped (${code})`);
  });
  // wait until it answers
  for (let i = 0; i < 150; i++) {
    const up = await new Promise<boolean>((r) => {
      const q = request({ host: "127.0.0.1", port, path: "/favicon.ico", method: "HEAD", timeout: 500 }, () => r(true));
      q.on("error", () => r(false));
      q.on("timeout", () => (q.destroy(), r(false)));
      q.end();
    });
    if (up) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  return (req, res) => {
    const fwd = request(
      { host: "127.0.0.1", port, path: req.url, method: req.method, headers: { ...req.headers, "x-forwarded-host": req.headers.host ?? "" } },
      (up) => {
        res.writeHead(up.statusCode ?? 502, up.headers);
        up.pipe(res);
      },
    );
    fwd.on("error", () => {
      if (!res.headersSent) res.writeHead(502, { "Content-Type": "text/plain" });
      res.end("The website part of the app isn't ready yet. Try again in a moment.");
    });
    req.pipe(fwd);
  };
}
