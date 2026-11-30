import { Hono } from "hono";
import { sqlite } from "../local/db.js";
import { HTTPException } from "hono/http-exception";
import { autoIcon } from "../autoIcon.js";
import { requireOwner, type AuthVars } from "../auth.js";

const notes = new Hono<{ Variables: AuthVars }>();
notes.use("*", requireOwner);

const LIST_FIELDS = "id,title,icon,parent_id,position,pinned,updated_at";
const VERSION_EVERY_MS = 10 * 60 * 1000; // keep a history snapshot at most every 10 minutes
const MAX_VERSIONS = 50;

function fail(error: { message: string } | null) {
  if (error) throw new HTTPException(500, { message: error.message });
}

// All pages (not database rows, not in the trash) — the sidebar builds the tree from parent_id
notes.get("/", async (c) => {
  // ?since=<time>: only what changed after that (moved, renamed, new, trashed), so a device with the list
  // doesn't download all pages again. Trashed or database pages come back with deleted_at / database_id set.
  const since = c.req.query("since");
  const listedAt = new Date(Date.now() - 2000).toISOString(); // small overlap: nothing slips between two loads
  if (since && !Number.isNaN(Date.parse(since))) {
    const rows = sqlite
      .prepare(`SELECT ${LIST_FIELDS}, deleted_at FROM notes WHERE updated_at > ? ORDER BY updated_at`)
      .all(since) as Record<string, unknown>[];
    c.header("X-List-Delta", "1");
    c.header("X-Listed-At", listedAt);
    return c.json(rows.map(fixBools));
  }
  const rows = sqlite
    .prepare(`SELECT ${LIST_FIELDS} FROM notes WHERE database_id IS NULL AND deleted_at IS NULL ORDER BY position, created_at`)
    .all() as Record<string, unknown>[];
  c.header("X-Listed-At", listedAt);
  return c.json(rows.map(fixBools));
});

// SQLite keeps true/false as 1/0
const BOOLS = ["is_public", "pinned", "wide"];
function fixBools(r: Record<string, unknown>) {
  for (const k of BOOLS) if (k in r) r[k] = !!r[k];
  return r;
}

// Search titles and text
notes.get("/search", async (c) => {
  const q = (c.req.query("q") ?? "").trim().slice(0, 100);
  if (!q) return c.json([]);
  // the word index for 3+ characters (fast at any size); a plain scan for shorter words
  const rows = (
    q.length >= 3
      ? sqlite
          .prepare(
            `SELECT i.id, i.title, i.icon, i.markdown, i.database_id FROM item_search s JOIN items i ON i.rowid = s.rowid
             WHERE item_search MATCH ? AND i.deleted_at IS NULL AND i.type IN ('page','row') ORDER BY s.rowid DESC LIMIT 20`,
          )
          .all(`"${q.replace(/"/g, '""')}"`)
      : sqlite
          .prepare("SELECT id, title, icon, markdown, database_id FROM notes WHERE deleted_at IS NULL AND (title LIKE ? OR markdown LIKE ?) ORDER BY updated_at DESC LIMIT 20")
          .all(`%${q}%`, `%${q}%`)
  ) as { id: string; title: string; icon: string | null; markdown: string; database_id: string | null }[];
  const lower = q.toLowerCase();
  return c.json(
    rows.map((n) => {
      const md = n.markdown ?? "";
      const i = md.toLowerCase().indexOf(lower);
      const snippet = i >= 0 ? md.slice(Math.max(0, i - 40), i + 80).replace(/\s+/g, " ") : "";
      return { id: n.id, title: n.title, icon: n.icon, snippet, isRow: !!n.database_id };
    }),
  );
});

// Trash
notes.get("/trash", async (c) => {
  const { data, error } = await c.var.db
    .from("notes")
    .select("id,title,icon,parent_id,deleted_at")
    .not("deleted_at", "is", null)
    .is("database_id", null)
    .order("deleted_at", { ascending: false });
  fail(error);
  // Only show the top of each deleted branch
  const ids = new Set((data ?? []).map((n) => n.id));
  return c.json((data ?? []).filter((n) => !n.parent_id || !ids.has(n.parent_id)));
});

notes.post("/trash/empty", async (c) => {
  const { error } = await c.var.db.from("notes").delete().not("deleted_at", "is", null);
  fail(error);
  return c.body(null, 204);
});

// New page (or database row when database_id is given)
notes.post("/", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const parent_id = typeof body.parent_id === "string" ? body.parent_id : null;
  const database_id = typeof body.database_id === "string" ? body.database_id : null;

  // where the new page goes: after the last one beside it (uses the position indexes)
  const lastRow = (
    database_id
      ? sqlite.prepare("SELECT max(position) AS position FROM items WHERE database_id = ?").get(database_id)
      : parent_id
        ? sqlite.prepare("SELECT max(position) AS position FROM items WHERE parent_id = ?").get(parent_id)
        : sqlite.prepare("SELECT max(position) AS position FROM items WHERE parent_id IS NULL AND database_id IS NULL AND type IN ('page','row')").get()
  ) as { position: number | null } | undefined;

  const insert: Record<string, unknown> = {
    title: typeof body.title === "string" ? body.title.slice(0, 300) : "Untitled",
    parent_id,
    database_id,
    position: typeof body.position === "number" && Number.isFinite(body.position) ? body.position : (lastRow?.position ?? 0) + 1,
  };
  if (body.properties && typeof body.properties === "object") insert.properties = body.properties;
  if (Array.isArray(body.content)) insert.content = body.content;
  if (typeof body.markdown === "string") insert.markdown = body.markdown;
  insert.icon = autoIcon(insert.title as string, (insert.markdown as string) ?? "", insert.content ?? []);

  const { data, error } = await c.var.db.from("notes").insert(insert).select("*").single();
  fail(error);
  return c.json(data, 201);
});

// One note
notes.get("/:id", async (c) => {
  const id = c.req.param("id");
  const { data, error } = await c.var.db.from("notes").select("*").eq("id", id).maybeSingle();
  fail(error);
  if (!data) throw new HTTPException(404, { message: "Note not found" });
  return c.json(data);
});

notes.get("/:id/backlinks", async (c) => {
  const { data, error } = await c.var.db.rpc("note_backlinks", { target: c.req.param("id") });
  fail(error);
  return c.json(data ?? []);
});

// Save. Live sync merges the edits themselves; this keeps title, settings and the readable copies.
notes.patch("/:id", async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json();
  const { data: current, error: readError } = await c.var.db
    .from("notes")
    .select("title,markdown,content")
    .eq("id", id)
    .maybeSingle();
  fail(readError);
  if (!current) throw new HTTPException(404, { message: "Note not found" });

  const update: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (typeof body.title === "string") update.title = body.title.slice(0, 300) || "Untitled";
  if (Array.isArray(body.content)) update.content = body.content;
  if (typeof body.markdown === "string") update.markdown = body.markdown;
  // Sync state, saved with every edit so a note always opens instantly from the database
  if (typeof body.ydoc === "string" && body.ydoc.length < 20_000_000) update.ydoc = body.ydoc;
  if (body.properties && typeof body.properties === "object") update.properties = body.properties;
  if ("parent_id" in body) {
    if (body.parent_id === id) throw new HTTPException(400, { message: "A page can't be inside itself" });
    if (body.parent_id) {
      const { data: path } = await c.var.db.rpc("note_ancestors", { target: body.parent_id });
      if (((path ?? []) as { id: string }[]).some((p) => p.id === id)) {
        throw new HTTPException(400, { message: "A page can't move inside its own sub-page" });
      }
    }
    update.parent_id = body.parent_id || null;
  }
  if (typeof body.position === "number") update.position = body.position;
  // the icon follows what the page is about
  if ("title" in update || "markdown" in update || "content" in update) {
    update.icon = autoIcon((update.title as string) ?? current.title, (update.markdown as string) ?? current.markdown, update.content ?? current.content);
  }
  if (typeof body.pinned === "boolean") update.pinned = body.pinned;

  const { data, error } = await c.var.db.from("notes").update(update).eq("id", id).select(LIST_FIELDS).single();
  fail(error);

  // History snapshot (at most every 10 minutes, keep the latest 50)
  if (Array.isArray(body.content) && body.markdown !== current.markdown) {
    const { data: lastV } = await c.var.db
      .from("note_versions")
      .select("created_at")
      .eq("note_id", id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!lastV || Date.now() - new Date(lastV.created_at).getTime() > VERSION_EVERY_MS) {
      await c.var.db.from("note_versions").insert({
        note_id: id,
        title: (update.title as string) ?? current.title,
        content: body.content,
        markdown: body.markdown ?? "",
      });
      const { data: old } = await c.var.db
        .from("note_versions")
        .select("id")
        .eq("note_id", id)
        .order("created_at", { ascending: false })
        .range(MAX_VERSIONS, MAX_VERSIONS + 100);
      if (old?.length) await c.var.db.from("note_versions").delete().in("id", old.map((v) => v.id));
    }
  }
  return c.json(data);
});

// Duplicate a page (its own content; sub-pages stay with the original)
notes.post("/:id/duplicate", async (c) => {
  const { data: src, error } = await c.var.db
    .from("notes")
    .select("title,icon,parent_id,position,content,markdown,ydoc")
    .eq("id", c.req.param("id"))
    .maybeSingle();
  fail(error);
  if (!src) throw new HTTPException(404, { message: "Note not found" });
  let next = c.var.db.from("notes").select("position").gt("position", src.position).is("database_id", null).order("position").limit(1);
  next = src.parent_id ? next.eq("parent_id", src.parent_id) : next.is("parent_id", null);
  const { data: after } = await next.maybeSingle();
  const { data, error: insError } = await c.var.db
    .from("notes")
    .insert({ ...src, title: `${src.title} copy`.slice(0, 300), position: after ? (src.position + after.position) / 2 : src.position + 1 })
    .select(LIST_FIELDS)
    .single();
  fail(insError);
  return c.json(data, 201);
});

// Move to trash (with everything under it). ?forever=1 deletes permanently.
notes.delete("/:id", async (c) => {
  const id = c.req.param("id");
  if (c.req.query("forever")) {
    const { error } = await c.var.db.from("notes").delete().eq("id", id);
    fail(error);
  } else {
    const { error } = await c.var.db.rpc("set_trashed", { root: id, trashed: true });
    fail(error);
  }
  return c.body(null, 204);
});

// Restore from trash. If its parent is still in the trash, it comes back at the top level.
notes.post("/:id/restore", async (c) => {
  const id = c.req.param("id");
  const { error } = await c.var.db.rpc("set_trashed", { root: id, trashed: false });
  fail(error);
  const { data: note } = await c.var.db.from("notes").select("parent_id").eq("id", id).maybeSingle();
  if (note?.parent_id) {
    const { data: parent } = await c.var.db.from("notes").select("deleted_at").eq("id", note.parent_id).maybeSingle();
    if (!parent || parent.deleted_at) await c.var.db.from("notes").update({ parent_id: null }).eq("id", id);
  }
  return c.json({ ok: true });
});

// Version history
notes.get("/:id/versions", async (c) => {
  const { data, error } = await c.var.db
    .from("note_versions")
    .select("id,title,created_at")
    .eq("note_id", c.req.param("id"))
    .order("created_at", { ascending: false });
  fail(error);
  return c.json(data ?? []);
});

notes.get("/:id/versions/:vid", async (c) => {
  const { data, error } = await c.var.db
    .from("note_versions")
    .select("*")
    .eq("note_id", c.req.param("id"))
    .eq("id", c.req.param("vid"))
    .maybeSingle();
  fail(error);
  if (!data) throw new HTTPException(404, { message: "Version not found" });
  return c.json(data);
});

export default notes;
