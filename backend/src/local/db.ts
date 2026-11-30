// Self-hosted database: one SQLite file (DATA_DIR/notes.db).
// It answers the same small set of calls the app used with Supabase
// (from().select().eq()…, insert, update, delete, rpc), so the routes stay unchanged.
import Database from "better-sqlite3-multiple-ciphers";
import { randomUUID } from "node:crypto";
import { copyFileSync, existsSync } from "node:fs";
import { BACKUP_DIR, DATA_DIR as DIR, DB_FILE, ensureDirs } from "../store/paths.js";
import { dataKeys } from "../store/keys.js";
import { MIGRATIONS } from "../store/schema.js";

export const DATA_DIR = DIR;
ensureDirs();

// Encrypted with SQLCipher (AES-256). Opening it needs the data key; the key never touches the folder unwrapped.
export const sqlite = new Database(DB_FILE);
sqlite.pragma("cipher='sqlcipher'");
sqlite.pragma(`key="x'${dataKeys().db.toString("hex")}'"`);
sqlite.pragma("journal_mode = WAL");
sqlite.pragma("foreign_keys = ON");
sqlite.pragma("busy_timeout = 5000");

// Upgrade scripts: run any new ones inside one transaction, after a safety copy of the database
sqlite.exec("CREATE TABLE IF NOT EXISTS migrations (id INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)");
{
  const done = new Set((sqlite.prepare("SELECT id FROM migrations").all() as { id: number }[]).map((r) => r.id));
  const todo = MIGRATIONS.filter((m) => !done.has(m.id));
  if (todo.length) {
    if (done.size && existsSync(DB_FILE)) {
      sqlite.pragma("wal_checkpoint(TRUNCATE)");
      copyFileSync(DB_FILE, `${BACKUP_DIR}/before-upgrade-${Date.now()}.db`);
    }
    sqlite.transaction(() => {
      for (const m of todo) {
        sqlite.exec(m.sql);
        sqlite.prepare("INSERT INTO migrations (id, name, applied_at) VALUES (?, ?, ?)").run(m.id, m.name, new Date().toISOString());
        console.log(`[db] upgrade ${m.id} applied: ${m.name}`);
      }
    })();
  }
}

// Columns stored as JSON text and turned back into objects when read
const JSON_COLS: Record<string, string[]> = {
  notes: ["content", "properties"],
  note_versions: ["content"],
  databases: ["columns", "view"],
};
const BOOL_COLS: Record<string, string[]> = {
  notes: ["is_public", "wide", "pinned"],
  devices: ["approved"],
};
const now = () => new Date().toISOString();



// Defaults the database used to fill in by itself
const DEFAULTS: Record<string, () => Record<string, unknown>> = {
  notes: () => ({ id: randomUUID(), created_at: now(), updated_at: now() }),
  note_versions: () => ({ id: randomUUID(), created_at: now() }),
  databases: () => ({ id: randomUUID(), created_at: now() }),
  devices: () => ({ id: randomUUID(), created_at: now(), last_seen_at: now() }),
  login_requests: () => ({ id: randomUUID(), created_at: now(), expires_at: new Date(Date.now() + 2 * 60 * 1000).toISOString() }),
};

type Row = Record<string, unknown>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = Record<string, any>;
// rows when a list is asked for, one row with single()/maybeSingle(); typed loosely like the old client
type Result = { data: (Any & Any[]) | null; error: { message: string } | null };

function toDb(table: string, row: Row): Row {
  const out: Row = {};
  for (const [k, v] of Object.entries(row)) {
    if (v === undefined) continue;
    if (JSON_COLS[table]?.includes(k)) out[k] = v === null ? null : JSON.stringify(v);
    else if (typeof v === "boolean") out[k] = v ? 1 : 0;
    else out[k] = v as never;
  }
  return out;
}
function fromDb(table: string, row: Row): Row {
  const out: Row = { ...row };
  for (const k of JSON_COLS[table] ?? []) if (typeof out[k] === "string") out[k] = JSON.parse(out[k] as string);
  for (const k of BOOL_COLS[table] ?? []) if (k in out) out[k] = !!out[k];
  return out;
}

const ident = (s: string) => {
  if (!/^[a-z_][a-z0-9_]*$/i.test(s)) throw new Error(`Bad column name: ${s}`);
  return `"${s}"`;
};

class Query implements PromiseLike<Result> {
  private where: string[] = [];
  private args: unknown[] = [];
  private orders: string[] = [];
  private lim: number | null = null;
  private off = 0;
  private cols = "*";
  private mode: "select" | "insert" | "update" | "delete" = "select";
  private rows: Row[] = [];
  private patch: Row = {};
  private returning = false;
  private one: "single" | "maybe" | null = null;

  constructor(private table: string) {}

  select(cols = "*") {
    this.cols = cols;
    if (this.mode !== "select") this.returning = true;
    return this;
  }
  insert(v: Row | Row[]) {
    this.mode = "insert";
    this.rows = Array.isArray(v) ? v : [v];
    return this;
  }
  update(v: Row) {
    this.mode = "update";
    this.patch = v;
    return this;
  }
  delete() {
    this.mode = "delete";
    return this;
  }
  private cond(sql: string, ...a: unknown[]) {
    this.where.push(sql);
    this.args.push(...a);
    return this;
  }
  private val(col: string, v: unknown) {
    if (typeof v === "boolean") return v ? 1 : 0;
    if (v !== null && typeof v === "object" && JSON_COLS[this.table]?.includes(col)) return JSON.stringify(v);
    return v;
  }
  eq(col: string, v: unknown) {
    return this.cond(`${ident(col)} = ?`, this.val(col, v));
  }
  neq(col: string, v: unknown) {
    return this.cond(`${ident(col)} <> ?`, this.val(col, v));
  }
  gt(col: string, v: unknown) {
    return this.cond(`${ident(col)} > ?`, v);
  }
  gte(col: string, v: unknown) {
    return this.cond(`${ident(col)} >= ?`, v);
  }
  lt(col: string, v: unknown) {
    return this.cond(`${ident(col)} < ?`, v);
  }
  lte(col: string, v: unknown) {
    return this.cond(`${ident(col)} <= ?`, v);
  }
  is(col: string, v: null | boolean) {
    return v === null ? this.cond(`${ident(col)} IS NULL`) : this.cond(`${ident(col)} = ?`, v ? 1 : 0);
  }
  not(col: string, op: string, v: unknown) {
    if (op === "is" && v === null) return this.cond(`${ident(col)} IS NOT NULL`);
    if (op === "eq") return this.cond(`${ident(col)} <> ?`, v);
    throw new Error(`not(${op}) isn't supported`);
  }
  in(col: string, list: unknown[]) {
    if (!list.length) return this.cond("0");
    return this.cond(`${ident(col)} IN (${list.map(() => "?").join(",")})`, ...list);
  }
  match(obj: Row) {
    for (const [k, v] of Object.entries(obj)) this.eq(k, v);
    return this;
  }
  // Only the form the app uses: "a.ilike.%x%,b.ilike.%x%"
  or(expr: string) {
    const parts = expr.split(",").map((p) => {
      const [col, op, ...rest] = p.split(".");
      const v = rest.join(".");
      if (op !== "ilike" && op !== "eq") throw new Error(`or(${op}) isn't supported`);
      return { sql: op === "ilike" ? `${ident(col)} LIKE ? COLLATE NOCASE` : `${ident(col)} = ?`, v: op === "ilike" ? v.replace(/\*/g, "%") : v };
    });
    return this.cond(`(${parts.map((p) => p.sql).join(" OR ")})`, ...parts.map((p) => p.v));
  }
  order(col: string, opts: { ascending?: boolean } = {}) {
    this.orders.push(`${ident(col)} ${opts.ascending === false ? "DESC" : "ASC"}`);
    return this;
  }
  limit(n: number) {
    this.lim = n;
    return this;
  }
  range(from: number, to: number) {
    this.off = from;
    this.lim = to - from + 1;
    return this;
  }
  single() {
    this.one = "single";
    return this;
  }
  maybeSingle() {
    this.one = "maybe";
    return this;
  }

  private colList() {
    return this.cols.trim() === "*" ? "*" : this.cols.split(",").map((c) => ident(c.trim())).join(", ");
  }
  private whereSql() {
    return this.where.length ? ` WHERE ${this.where.join(" AND ")}` : "";
  }
  private tail() {
    let s = this.orders.length ? ` ORDER BY ${this.orders.join(", ")}` : "";
    if (this.lim !== null) s += ` LIMIT ${Number(this.lim)}`;
    if (this.off) s += `${this.lim === null ? " LIMIT -1" : ""} OFFSET ${Number(this.off)}`;
    return s;
  }

  run(): Result {
    try {
      let out: Row[] = [];
      const t = ident(this.table);
      if (this.mode === "select") {
        out = sqlite.prepare(`SELECT ${this.colList()} FROM ${t}${this.whereSql()}${this.tail()}`).all(...(this.args as never[])) as Row[];
      } else if (this.mode === "insert") {
        for (const r of this.rows) {
          const row = toDb(this.table, { ...(DEFAULTS[this.table]?.() ?? {}), ...r });
          const keys = Object.keys(row);
          sqlite.prepare(`INSERT INTO ${t} (${keys.map(ident).join(", ")}) VALUES (${keys.map(() => "?").join(", ")})`).run(...(Object.values(row) as never[]));
          if (this.returning) out.push(...(sqlite.prepare(`SELECT ${this.colList()} FROM ${t} WHERE "id" = ?`).all(row.id as never) as Row[]));
        }
      } else {
        // update / delete: find the rows first so we can hand them back
        const ids = (sqlite.prepare(`SELECT "id" FROM ${t}${this.whereSql()}${this.tail()}`).all(...(this.args as never[])) as Row[]).map((r) => r.id);
        if (ids.length) {
          const inIds = `"id" IN (${ids.map(() => "?").join(",")})`;
          if (this.mode === "update") {
            const row = toDb(this.table, this.patch);
            const keys = Object.keys(row);
            if (keys.length) sqlite.prepare(`UPDATE ${t} SET ${keys.map((k) => `${ident(k)} = ?`).join(", ")} WHERE ${inIds}`).run(...([...Object.values(row), ...ids] as never[]));
            if (this.returning) out = sqlite.prepare(`SELECT ${this.colList()} FROM ${t} WHERE ${inIds}`).all(...(ids as never[])) as Row[];
          } else {
            if (this.returning) out = sqlite.prepare(`SELECT ${this.colList()} FROM ${t} WHERE ${inIds}`).all(...(ids as never[])) as Row[];
            sqlite.prepare(`DELETE FROM ${t} WHERE ${inIds}`).run(...(ids as never[]));
          }
        }
        if (!this.returning && !this.one) return { data: null, error: null };
      }
      const rows = out.map((r) => fromDb(this.table, r));
      if (this.one) {
        if (rows.length > 1) return { data: null, error: { message: "More than one row" } };
        if (!rows.length) return this.one === "single" ? { data: null, error: { message: "No rows found" } } : { data: null, error: null };
        return { data: rows[0] as Any & Any[], error: null };
      }
      return { data: rows as Any & Any[], error: null };
    } catch (e) {
      return { data: null, error: { message: (e as Error).message } };
    }
  }

  then<A = Result, B = never>(ok?: ((v: Result) => A | PromiseLike<A>) | null, bad?: ((e: unknown) => B | PromiseLike<B>) | null): PromiseLike<A | B> {
    return Promise.resolve(this.run()).then(ok, bad);
  }
}

// The few database functions the app called
function rpc(name: string, args: Record<string, unknown>): Result {
  try {
    if (name === "note_ancestors") {
      const rows = sqlite
        .prepare(
          `WITH RECURSIVE up(id, title, icon, parent_id, depth) AS (
             SELECT id, title, icon, parent_id, 0 FROM notes WHERE id = ?
             UNION ALL SELECT p.id, p.title, p.icon, p.parent_id, up.depth + 1 FROM notes p JOIN up ON p.id = up.parent_id
           ) SELECT id, title, icon, depth FROM up WHERE depth > 0 ORDER BY depth DESC`,
        )
        .all(args.target as never);
      return { data: rows as Any & Any[], error: null };
    }
    if (name === "note_backlinks") {
      const rows = sqlite
        .prepare(`SELECT id, title, icon FROM notes WHERE id <> ? AND deleted_at IS NULL AND instr(content, ?) > 0 ORDER BY updated_at DESC LIMIT 50`)
        .all(args.target as never, args.target as never);
      return { data: rows as Any & Any[], error: null };
    }
    if (name === "set_trashed") {
      sqlite
        .prepare(
          `WITH RECURSIVE tree(id) AS (SELECT id FROM items WHERE id = ? UNION ALL SELECT n.id FROM items n JOIN tree t ON n.parent_id = t.id)
           UPDATE items SET deleted_at = ?, updated_at = ? WHERE id IN (SELECT id FROM tree)`,
        )
        .run(args.root as never, (args.trashed ? now() : null) as never, now() as never);
      return { data: null, error: null };
    }
    return { data: null, error: { message: `Unknown function ${name}` } };
  } catch (e) {
    return { data: null, error: { message: (e as Error).message } };
  }
}

export const db = {
  from: (table: string) => new Query(table),
  rpc: async (name: string, args: Record<string, unknown>) => rpc(name, args),
};
export type LocalDb = typeof db;
