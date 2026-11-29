// Builds the portable app for the machine it runs on:  node packaging/build.mjs
// Output: dist/TommyAttic-<os>-<arch>/ and a .zip (Windows) or .tar.gz (macOS, Linux).
// Run it on Windows, macOS and Linux (CI does) to get all three.
import { execSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, copyFileSync, chmodSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const os = { win32: "windows", darwin: "macos", linux: "linux" }[process.platform];
const name = `TommyAttic-${os}-${process.arch}`;
const out = join(root, "dist", name);
const app = join(out, "app");
const sh = (cmd, cwd = root, env = {}) => execSync(cmd, { cwd, stdio: "inherit", env: { ...process.env, ...env } });
const version = process.env.GITHUB_REF_NAME?.startsWith("v") ? process.env.GITHUB_REF_NAME.slice(1) : JSON.parse(readFileSync(join(root, "backend", "package.json"), "utf8")).version;

rmSync(out, { recursive: true, force: true });
mkdirSync(app, { recursive: true });

// 1. website: standalone Next.js build in self-host mode
sh("npx next build", join(root, "frontend"), { NEXT_PUBLIC_MODE: "local", DOCKER_BUILD: "1", NEXT_TELEMETRY_DISABLED: "1" });
const fe = join(root, "frontend");
cpSync(join(fe, ".next", "standalone"), join(app, "web"), { recursive: true });
cpSync(join(fe, ".next", "static"), join(app, "web", ".next", "static"), { recursive: true });
if (existsSync(join(fe, "public"))) cpSync(join(fe, "public"), join(app, "web", "public"), { recursive: true });

// 2. server: one bundled file; the native database module stays a real package next to it
const { build } = await import(new URL("../backend/node_modules/esbuild/lib/main.js", import.meta.url).href);
await build({
  entryPoints: [join(root, "backend", "src", "index.ts")],
  bundle: true, platform: "node", target: "node22", format: "cjs",
  outfile: join(app, "server.cjs"),
  external: ["better-sqlite3-multiple-ciphers"],
  define: { "import.meta.url": "__ta_import_meta_url", "process.env.TA_VERSION": JSON.stringify(version) },
  banner: { js: 'const __ta_import_meta_url = require("node:url").pathToFileURL(__filename).href;' },
  logLevel: "warning",
});
const nm = join(app, "node_modules");
mkdirSync(nm, { recursive: true });
for (const pkg of ["better-sqlite3-multiple-ciphers", "bindings", "file-uri-to-path"]) {
  const src = join(root, "backend", "node_modules", pkg);
  const skip = new Set(["deps", "src", "docs", "test"]); // sources only needed to compile; the prebuilt module is in build/
  if (existsSync(src)) cpSync(src, join(nm, pkg), { recursive: true, filter: (p) => !skip.has(p.slice(src.length + 1).split(/[\\/]/)[0]) });
}

// 3. the executable: Node itself with the launcher sealed inside (Node single executable application)
const exe = join(out, process.platform === "win32" ? "TommyAttic.exe" : "TommyAttic");
writeFileSync(join(out, "sea-config.json"), JSON.stringify({ main: join(root, "packaging", "launcher.cjs"), output: join(out, "sea.blob"), disableExperimentalSEAWarning: true }));
sh(`node --experimental-sea-config ${JSON.stringify(join(out, "sea-config.json"))}`);
copyFileSync(process.execPath, exe);
if (process.platform === "darwin") sh(`codesign --remove-signature ${JSON.stringify(exe)}`);
const fuse = "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2";
sh(`npx postject ${JSON.stringify(exe)} NODE_SEA_BLOB ${JSON.stringify(join(out, "sea.blob"))} --sentinel-fuse ${fuse}${process.platform === "darwin" ? " --macho-segment-name NODE_SEA" : ""}`, join(root, "backend"));
if (process.platform === "darwin") sh(`codesign --sign - ${JSON.stringify(exe)}`);
if (process.platform !== "win32") chmodSync(exe, 0o755);
rmSync(join(out, "sea-config.json"));
rmSync(join(out, "sea.blob"));

writeFileSync(join(out, "README.txt"), `Tommy Attic ${version}

Start:  double-click ${process.platform === "win32" ? "TommyAttic.exe" : "TommyAttic"} (keep its window open while you use the app).
The first start opens the setup page: register Face ID / Touch ID / Windows Hello, then save the recovery key.

Your notes and files are stored encrypted in the "data" folder next to the program.
Move or copy this whole folder to move the app; on a new computer, enter your recovery key once.
Phone access: see docs/phone-access.md in the source, or run "tailscale serve 8787" on this computer.
`);

// 4. archive
const dist = join(root, "dist");
if (process.platform === "win32") sh(`powershell -NoProfile -Command "Compress-Archive -Force -Path '${out}' -DestinationPath '${out}.zip'"`, dist);
else sh(`tar -czf ${name}.tar.gz ${name}`, dist);
console.log(`\nBuilt ${out}`);
