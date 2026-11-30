// Numbered upgrade scripts (design §6.8). Only ever append; never edit a script that has shipped.
export const MIGRATIONS: { id: number; name: string; sql: string }[] = [
  {
    id: 1,
    name: "items model",
    sql: `
-- Everything the user sees is an item: page, row (a page inside a database), file, database.
CREATE TABLE items (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL CHECK (type IN ('page','row','file','database')),
  workspace_id TEXT NOT NULL DEFAULT 'default',
  parent_id TEXT,
  position REAL NOT NULL DEFAULT 0,
  title TEXT NOT NULL DEFAULT '',
  icon TEXT, cover TEXT,
  created_by TEXT NOT NULL DEFAULT 'owner',
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  -- pages and rows
  ydoc TEXT,                                  -- live-sync data: the real content
  content TEXT NOT NULL DEFAULT '[]',         -- derived: blocks
  markdown TEXT NOT NULL DEFAULT '',          -- derived: plain text
  database_id TEXT, properties TEXT NOT NULL DEFAULT '{}',
  is_public INTEGER NOT NULL DEFAULT 0, slug TEXT, published_at TEXT,
  wide INTEGER NOT NULL DEFAULT 0, pinned INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX items_parent ON items(workspace_id, parent_id);
CREATE INDEX items_type ON items(workspace_id, type);
CREATE INDEX items_db ON items(database_id);
CREATE UNIQUE INDEX items_slug ON items(slug) WHERE slug IS NOT NULL;

-- Pages as the app's routes see them
CREATE VIEW notes AS
  SELECT id, title, is_public, slug, content, markdown, created_at, updated_at, published_at, ydoc, parent_id,
         position, icon, deleted_at, database_id, properties, cover, wide, pinned
  FROM items WHERE type IN ('page','row');
CREATE TRIGGER notes_insert INSTEAD OF INSERT ON notes BEGIN
  INSERT INTO items (id, type, title, is_public, slug, content, markdown, created_at, updated_at, published_at, ydoc,
                     parent_id, position, icon, deleted_at, database_id, properties, cover, wide, pinned)
  VALUES (NEW.id, CASE WHEN NEW.database_id IS NULL THEN 'page' ELSE 'row' END, COALESCE(NEW.title, 'Untitled'),
          COALESCE(NEW.is_public, 0), NEW.slug, COALESCE(NEW.content, '[]'), COALESCE(NEW.markdown, ''),
          NEW.created_at, NEW.updated_at, NEW.published_at, NEW.ydoc, NEW.parent_id, COALESCE(NEW.position, 0),
          NEW.icon, NEW.deleted_at, NEW.database_id, COALESCE(NEW.properties, '{}'), NEW.cover,
          COALESCE(NEW.wide, 0), COALESCE(NEW.pinned, 0));
END;
CREATE TRIGGER notes_update INSTEAD OF UPDATE ON notes BEGIN
  UPDATE items SET type = CASE WHEN NEW.database_id IS NULL THEN 'page' ELSE 'row' END,
    title = NEW.title, is_public = NEW.is_public, slug = NEW.slug, content = NEW.content, markdown = NEW.markdown,
    updated_at = CASE WHEN NEW.ydoc IS NOT OLD.ydoc AND NEW.title IS OLD.title AND NEW.content IS OLD.content
                      THEN OLD.updated_at ELSE strftime('%Y-%m-%dT%H:%M:%fZ','now') END,
    published_at = NEW.published_at, ydoc = NEW.ydoc, parent_id = NEW.parent_id, position = NEW.position,
    icon = NEW.icon, deleted_at = NEW.deleted_at, database_id = NEW.database_id, properties = NEW.properties,
    cover = NEW.cover, wide = NEW.wide, pinned = NEW.pinned
  WHERE id = OLD.id;
END;
CREATE TRIGGER notes_delete INSTEAD OF DELETE ON notes BEGIN
  DELETE FROM items WHERE id = OLD.id;
END;

-- Files: the item holds name and place; file_info lists its encrypted chunks in order
CREATE TABLE file_info (
  item_id TEXT PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE,
  mime TEXT NOT NULL, size INTEGER NOT NULL, sha256 TEXT NOT NULL,
  chunks TEXT NOT NULL, sizes TEXT NOT NULL
);
CREATE TABLE blobs (
  id TEXT PRIMARY KEY, size INTEGER NOT NULL, stored_size INTEGER NOT NULL,
  ref_count INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
);
CREATE INDEX blobs_unused ON blobs(ref_count) WHERE ref_count = 0;

CREATE TABLE links (from_item TEXT NOT NULL, to_item TEXT NOT NULL, kind TEXT NOT NULL, PRIMARY KEY (from_item, to_item, kind));
CREATE INDEX links_to ON links(to_item);

CREATE TABLE note_versions (
  id TEXT PRIMARY KEY, note_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE, title TEXT, content TEXT,
  markdown TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
);
CREATE INDEX versions_note ON note_versions(note_id);
CREATE TABLE databases (
  id TEXT PRIMARY KEY, note_id TEXT, columns TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL, view TEXT NOT NULL DEFAULT '{}'
);

-- People and spaces: one of each today, ready for more (design §10)
CREATE TABLE workspaces (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE users (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE members (workspace_id TEXT NOT NULL, user_id TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('owner','editor','viewer')), PRIMARY KEY (workspace_id, user_id));
INSERT INTO workspaces VALUES ('default', 'My workspace', strftime('%Y-%m-%dT%H:%M:%fZ','now'));
INSERT INTO users VALUES ('owner', 'Owner', strftime('%Y-%m-%dT%H:%M:%fZ','now'));
INSERT INTO members VALUES ('default', 'owner', 'owner');

-- Logins and devices
CREATE TABLE devices (
  id TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT 'Unnamed device', token_hash TEXT, approved INTEGER NOT NULL DEFAULT 0,
  user_agent TEXT, created_at TEXT NOT NULL, last_seen_at TEXT NOT NULL
);
CREATE TABLE login_requests (
  id TEXT PRIMARY KEY, poll_hash TEXT, status TEXT NOT NULL DEFAULT 'pending', token_hash TEXT, user_agent TEXT, ip TEXT,
  created_at TEXT NOT NULL, expires_at TEXT NOT NULL
);
CREATE TABLE sessions (
  id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL, last_used_at TEXT NOT NULL,
  last_auth_at TEXT NOT NULL, expires_at TEXT NOT NULL, method TEXT
);
CREATE TABLE passkeys (
  id TEXT PRIMARY KEY, public_key TEXT NOT NULL, counter INTEGER NOT NULL DEFAULT 0, transports TEXT, name TEXT, created_at TEXT NOT NULL
);
CREATE TABLE login_tokens (token_hash TEXT PRIMARY KEY, expires_at TEXT NOT NULL);
CREATE TABLE settings (
  id INTEGER PRIMARY KEY CHECK (id = 1), setup_code_hash TEXT, setup_expires_at TEXT, secret TEXT NOT NULL
);
CREATE TABLE audit_log (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, event TEXT NOT NULL, detail TEXT);
`,
  },
  {
    id: 2,
    name: "full-text search",
    sql: `
CREATE VIRTUAL TABLE item_search USING fts5(title, markdown, content='items', content_rowid='rowid', tokenize='trigram');
INSERT INTO item_search(rowid, title, markdown) SELECT rowid, title, markdown FROM items;
CREATE TRIGGER items_ai AFTER INSERT ON items BEGIN
  INSERT INTO item_search(rowid, title, markdown) VALUES (NEW.rowid, NEW.title, NEW.markdown);
END;
CREATE TRIGGER items_ad AFTER DELETE ON items BEGIN
  INSERT INTO item_search(item_search, rowid, title, markdown) VALUES ('delete', OLD.rowid, OLD.title, OLD.markdown);
END;
CREATE TRIGGER items_au AFTER UPDATE OF title, markdown ON items BEGIN
  INSERT INTO item_search(item_search, rowid, title, markdown) VALUES ('delete', OLD.rowid, OLD.title, OLD.markdown);
  INSERT INTO item_search(rowid, title, markdown) VALUES (NEW.rowid, NEW.title, NEW.markdown);
END;
`,
  },
  {
    id: 3,
    name: "AI access keys",
    sql: `
CREATE TABLE api_keys (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, key_hash TEXT NOT NULL UNIQUE, can_write INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, last_used_at TEXT, revoked_at TEXT
);
`,
  },
  {
    id: 4,
    name: "speed: indexes, search index only on real text changes",
    sql: `
CREATE INDEX items_parent_pos ON items(parent_id, position);
CREATE INDEX items_db_pos ON items(database_id, position);
CREATE INDEX items_updated ON items(updated_at);
DROP TRIGGER items_au;
CREATE TRIGGER items_au AFTER UPDATE OF title, markdown ON items
WHEN OLD.title IS NOT NEW.title OR OLD.markdown IS NOT NEW.markdown BEGIN
  INSERT INTO item_search(item_search, rowid, title, markdown) VALUES ('delete', OLD.rowid, OLD.title, OLD.markdown);
  INSERT INTO item_search(rowid, title, markdown) VALUES (NEW.rowid, NEW.title, NEW.markdown);
END;
`,
  },
];
