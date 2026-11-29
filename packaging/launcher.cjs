// Entry of the single executable (Node SEA). It runs the app files that sit next to it:
//   TommyAttic(.exe)
//   app/server.cjs        the server (API, live sync, storage)
//   app/web/server.js     the website (Next.js standalone)
//   app/node_modules/     the native database module
// Data is kept in ./data next to the executable, so the whole folder is portable.
const { createRequire } = require("node:module");
const path = require("node:path");
const home = path.dirname(process.execPath);
const appRequire = createRequire(path.join(home, "app", "entry.js"));
process.env.TA_PACKAGED = "1";
process.env.TA_HOME = process.env.TA_HOME || home;
if (process.argv.includes("--web")) {
  appRequire("./web/server.js");
} else {
  process.env.TA_WEB_SERVER = process.env.TA_WEB_SERVER || path.join(home, "app", "web", "server.js");
  if (!process.env.TA_NO_BROWSER) process.env.TA_OPEN_BROWSER = "1";
  appRequire("./server.cjs");
}
