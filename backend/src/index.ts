// Entry: either the app, or the recovery tool (which must set its folders before any storage code loads)
const run = process.argv.includes("--recover")
  ? import("./recover.js").then((m) => m.recover(process.argv))
  : process.argv.includes("--import-supabase")
    ? import("./importSupabase.js").then((m) => m.importSupabase(process.argv))
    : import("./server.js").then((m) => m.main());
run.catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
