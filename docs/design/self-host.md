# Design: Tommy Attic self-host

Status: approved, building · Author: Claude, for Tommy · Date: 2026-11-29

## 1. What this is

Tommy Attic today runs on four services (Vercel, Render, Supabase, Cloudflare). This design moves it onto
one program that runs on Tommy's own PC, keeps every note and file in one folder he owns, and still opens
from his phone or any computer.

For the person using it, nothing changes: same pages, same editor, same login, same look.

## 2. Goals

1. **One program, one folder.** A portable folder: copy it to a new PC and it runs.
2. **Owned data.** Notes and files live on Tommy's disk, not on a company's server.
3. **Fast everywhere.** Every action feels instant (target: under 100 ms), even with 100,000 notes and
   10,000 files.
4. **Works offline** on trusted devices, and syncs once back online.
5. **Safe.** Passkey login, device control, locked backups, nothing lost when a PC dies.
6. **Built to grow.** The code assumes one user today but is never written as if there could only be one.
   Teams, a paid version, Postgres or cloud storage later must mean adding a piece, not a rewrite.

## 3. Not in scope (for now)

- Team features, invites, billing.
- Full end-to-end encryption (see §9 for why).
- A native phone app. Phones use the website, as now.

## 4. The big picture

```
 phone / laptop / borrowed computer        Tommy's PC
 ┌───────────────────────────┐           ┌────────────────────────────────────┐
 │ browser                   │  secure   │ TommyAttic.exe                     │
 │  - the app (pages, editor)│◄─ link ──►│  - web pages (Next.js)             │
 │  - local copy (trusted)   │ Cloudflare│  - API (notes, files, login)       │
 └───────────────────────────┘  Tunnel   │  - live sync (Yjs / Hocuspocus)    │
                                         │  - AI door (MCP)                   │
                                         │  - nightly backup → Google Drive   │
                                         └──────────────┬─────────────────────┘
                                                        │
                                         Tommy Attic\  (the one folder)
```

One process serves everything. Nothing else needs installing: no Docker, no Node, no database server.

## 5. The folder

```
Tommy Attic\
  TommyAttic.exe          the program (replaced on update)
  data\
    notes.db              all items and app data (SQLite, encrypted)
    blobs\               file contents, chunked and encrypted
      3f\a9\3fa9c1…
      b2\07\b207e4…
  backups\               local nightly copies (last 7 kept, encrypted)
  settings.json           port, backup choices, secure-link settings (no keys)
  logs\                  error logs (last 14 days, no note content)
```

- **Portable:** the program finds its data next to itself. Move the folder and everything moves. On a new
  machine the recovery key is entered once (§9.2), because the system key store doesn't travel.
- **Nothing in the folder is readable without the app.** Files and notes are managed only in the app; the
  folder is storage, like a cloud provider's disks.
- **The only setting that doesn't travel** is "start with the computer". The app asks once on each machine.
- **Platforms:** Windows (`.exe`), macOS (`.app` / `.dmg`) and Linux (`.deb`) from day one, all built and
  tested from the same code on every release. A Docker image is built from the same code for servers, NAS
  boxes and cloud hosts.

## 6. How data is stored

The model follows how large products store data: **structured data in a database, file contents in a blob
store, the database pointing to the blobs.** Everything the user sees is an *item*.

### 6.1 Rules

1. **One source of truth per fact.** Everything else (markdown, previews, search index, device caches) is
   derived and can be rebuilt.
2. **IDs are ULIDs:** long, random, time-sortable. Never 1, 2, 3, so nothing clashes across devices,
   servers or merged data.
3. **Names live in the database, never on disk.** Renaming or moving is a database change; stored bytes
   never move.
4. **Stored bytes are immutable.** A blob chunk is written once and never edited. Changing a file writes
   new chunks.
5. **Every format change is a numbered upgrade script** (§6.8). Old data is always upgraded, never left
   behind.
6. **Everything at rest is encrypted** (§9).

### 6.2 Items

One table, one row for everything the user can see, move, link, share or trash.

| Field | Meaning |
|---|---|
| `id` | ULID |
| `type` | `page`, `file`, `database`, `row` (new types later: whiteboard, bookmark, audio…) |
| `workspace_id` | which space it belongs to (one today, §10) |
| `parent_id`, `position` | place in the tree (fractional position, so moves touch one row) |
| `title`, `icon`, `cover` | how it shows; for a file, `title` is its name, e.g. `report.pdf` |
| `props` | type-specific small settings (wide, pinned, database values for a row) |
| `created_by`, `created_at`, `updated_at`, `deleted_at` | ownership, history, trash |
| `version` | row format version |

Because everything is an item, the sidebar, search, trash, history, permissions and links work the same for
pages and files.

### 6.3 Page content

- Stored as **live-sync data (Yjs)**: a snapshot plus the edits since that snapshot (`page_updates`).
  Every ~500 edits, or on idle, edits are folded into a new snapshot.
- On each save the server derives `blocks` (structured JSON, for fast reads) and `markdown` (for search,
  AI, export). Derived columns can always be rebuilt from the Yjs data.
- **Page history** (`page_versions`) keeps snapshots at meaningful points (on idle, before restore, daily).

### 6.4 Files and the blob store

**Upload path:**

1. The file is cut into **4 MiB chunks**.
2. Each chunk gets an ID: `HMAC-SHA256(workspace key, chunk bytes)`. Same bytes, same ID, so duplicates are
   stored once. The keyed hash means a chunk ID reveals nothing about the content.
3. Each new chunk is **encrypted** (AES-256-GCM, random nonce, with its ID as associated data) and written
   once to `blobs\<2 chars>\<2 chars>\<id>`, with an atomic write (temp file, then rename).
4. A `blobs` row is added or its `ref_count` raised: `id`, `size`, `stored_size`, `ref_count`, `created_at`.
5. The file's record (`file_info`) lists its chunks in order, plus `sha256` of the whole original (to check
   integrity end to end), `mime`, `size`.
6. An item of type `file` is created, or an existing one points to the new `file_info` (new version).

**Download path:** look up the item, check permission, read its chunk list, decrypt chunks in order, stream
them out with the item's current name. **Range requests** map to the chunks covering that range, so videos
start at once and skipping only reads the needed chunks.

**Delete path:** the item goes to trash (soft delete). After 30 days, or on "empty trash", the item is
removed and chunk `ref_count`s drop. A background **garbage collector** deletes chunks that reach zero and
are older than one hour (so an in-progress upload is never collected).

**Integrity:** a background **scrubber** re-reads chunks on a slow cycle and checks the encryption tag and
the whole-file `sha256`. A damaged chunk is restored from the latest backup and reported.

**Derived files:** thumbnails, page images of PDFs, smaller video versions. Stored as blobs too, marked
derived, and rebuilt on demand if missing.

### 6.5 Links

`links(from_item, to_item, kind)` with kinds `mention`, `embed`, `child`. Kept in step with page content on
every save. Gives backlinks for pages and files alike, and lets the garbage collector know what is still in
use.

### 6.6 Other tables

`databases` (columns, views), `workspaces`, `users`, `members` (role per workspace), `passkeys`,
`devices`, `sessions`, `login_requests`, `api_keys` (AI and other apps), `settings`, `jobs` (background
work queue), `audit_log` (logins, device changes, key changes), `migrations`.

### 6.7 Export and readable copy

- **Export (always available):** writes every page as markdown with its files under their real names, into
  a folder or `.zip`. This, the app, and the recovery tool (§13) are the only ways to get data out.
- **Readable copy (setting, off by default):** keeps every page as a plain `.md` file, updated after edits.
  Turning it on shows a warning that these copies are **not encrypted**.

### 6.8 Upgrades

`migrations` holds the number of the last script that ran. On start, the app runs any newer scripts inside
one transaction, after copying `notes.db` to `backups\` first. If a script fails, the copy is put back and
the app refuses to start with a clear message.

## 7. Devices and the local copy

### 7.1 Kinds of device

| | Trusted (your phone, your PC) | Borrowed |
|---|---|---|
| How it joins | QR code, approved on a trusted device with Face ID | same |
| Keeps a copy | yes | no, nothing after the tab closes |
| Stays logged in | yes | logs out after 30 min idle |
| Devices page | can see and change | can't see |

### 7.2 What a trusted device keeps (browser storage)

- Live-sync data for every page: open and edit offline. Today only opened pages are kept; self-host keeps
  all of them.
- The page list, so the sidebar shows instantly.
- Files you've opened, until space runs low. Big videos are not kept; they stream.
- Not kept: the markdown copy, the search index, backups, other devices' logins.

Edits made offline merge automatically when back online (Yjs handles this without conflicts).

### 7.3 Managing devices

A normal Devices page, trusted devices only: name, last used, trust / untrust, log out, remove, and "log
out everywhere". Trusting, removing and logging out everywhere also ask for Face ID.

A removed device loses its login at once and deletes its copy the next time it goes online. If it stays
offline, its copy is protected only by the device's own lock. This is the one known limit.

### 7.4 Locked out of everything

The PC running the app can show a one-time setup code that lets a new device in. Only someone at that PC
can get it.

## 8. Login

- Passkeys (Face ID / fingerprint) only, through `@simplewebauthn/server`. No passwords.
- Sessions are random tokens. Only a fingerprint (hash) of each is stored, and they expire.
- Every request checks the session, then the user's role in the page's workspace, in one shared function.

## 9. Security

### 9.1 What is protected, and how

| Threat | Protection |
|---|---|
| Someone listening between a device and the server | Cloudflare Tunnel (HTTPS) |
| Machine or folder stolen / copied | `notes.db` encrypted (SQLCipher, AES-256), every blob chunk encrypted (AES-256-GCM). Keys are not in the folder. |
| Phone stolen | iPhone passcode locks the stored copy; remove it on the Devices page |
| Google reading backups | backups are the same encrypted chunks and database; Google stores only ciphertext |
| Someone at a borrowed computer | nothing stored, idle logout, Devices page hidden |
| A leaked AI key | separate per app, read-only by default, revocable, every edit in page history |
| Someone at an unlocked trusted device | Face ID required for device changes, key changes and export |

### 9.2 Keys

- **Master key (KEK):** random 256-bit key, kept in the system key store (Windows Credential Manager,
  macOS Keychain, Linux Secret Service). Never written to the folder.
- **Data keys:** one for the database, one per workspace for blobs (encryption + chunk IDs). Stored in the
  database header area, **wrapped** (encrypted) by the master key. Swapping the master key only re-wraps
  these small keys; no data is re-encrypted.
- **Recovery key:** made at first setup, shown once as a 53-character code in 4-character groups (Crockford base32 with a check character). It also wraps the data keys, so a new
  machine can unlock everything with it. The setup screen makes the user save it (download, print or
  password manager) and type back part of it before continuing. It can be shown again from a trusted
  device after Face ID, and replaced.
- **If the recovery key and every machine are lost, the data cannot be opened.** The setup screen says so
  plainly.

### 9.3 Why not end-to-end encryption between devices

The server is the user's own machine and needs to read notes for search, AI access, sharing and previews.
Encryption at rest plus encrypted transport protects against theft, copying and the backup provider without
losing those features. The design leaves room for per-workspace end-to-end encryption later.

## 10. Built to grow (code structure only, invisible to the user)

1. **Workspaces and roles from day one.** One workspace, one user (owner) today. Adding a teammate later
   is adding rows.
2. **Database behind one layer** (`db/`): SQLite now, Postgres later by swapping the layer.
3. **Blob storage behind one layer** (`storage/`): local chunk store now, S3 / GCS later (same chunk IDs).
4. **Permissions in one place** (`auth/can.ts`). No route checks access by itself.
5. **Sync behind one layer**, so live editing can later move to its own servers (all editors of one page
   on one server, chosen by page ID).
6. **Settings choose the setup** (`DB=sqlite|postgres`, `STORAGE=disk|s3`). The same code runs on the PC,
   on Render / Railway / Fly.io (with a saved disk), or split across Vercel + Supabase + a sync server.

## 11. AI access (MCP)

A built-in MCP endpoint with actions: search, read page, read section, create page, edit page, list files.
Claude Desktop on the same PC can use it directly. Claude on the phone or web, and other AI apps, use the
secure link with their own key. Search uses the database index, so the AI gets only the matching parts.

## 12. Speed

| Area | How it stays fast |
|---|---|
| Opening pages | from the device's copy, synced in the background |
| Sidebar with thousands of items | load folders when opened, draw only rows on screen |
| Search | SQLite word index (FTS5) over titles and derived markdown |
| Files | chunk reads stream as they decrypt; range requests read only needed chunks; a small cache of recently used decrypted chunks in memory |
| Images | thumbnails made on upload, full size only when opened, load as you scroll |
| PDFs | draw only pages near the screen (**today every page is drawn at once — fix needed**) |
| Heavy work | background jobs on the server, web workers in the browser, so typing never stutters |

Checked with a test copy of 100,000 items and 10,000 files (50 GB). Any user action over 100 ms at the 95th
percentile fails the test.

## 13. Backup, restore, moving machines

- **Nightly, incremental:** a consistent copy of `notes.db` (SQLite backup API) plus only the **new blob
  chunks** since the last run are uploaded to Google Drive. Both are already encrypted, so nothing is
  re-locked. 7 daily and 4 weekly database copies are kept; chunks are kept while any kept copy uses them.
- **Local copies:** the same in `backups\` (last 7).
- **Restore:** first-start screen offers "Restore from backup", asks for the recovery key. At most one day
  is lost.
- **Recovery tool:** `tommyattic recover --key "<24 words>" --out <folder>` reads a data folder or backup
  without the app's server running and writes every page as markdown and every file under its real name.
  This is the rescue path if the app won't start.
- **Moving machines:** copy the folder and enter the recovery key once, or restore from Drive. Logins and
  passkeys live in the database, so every device keeps working. Stop the old machine's copy so two don't run
  at once.

## 14. Moving off Supabase

A one-time tool reads all notes, versions, databases, devices and files from the current Supabase project
and writes them into a fresh folder. It checks counts and fingerprints at the end and prints a report.
The Vercel site stays up until Tommy has used the self-host version and is happy. Then it is switched off.

## 15. How it's built and shipped

- Work happens on branches. Every change goes in as a pull request with a description. Nothing goes
  straight to `main`.
- Tests live in the repo and run on every change. Nothing merges if they fail:
  - unit tests (single functions),
  - API tests (the server),
  - browser tests at computer and phone sizes (Playwright), including the bugs found so far.
- Releases have version numbers and a change list. The previous `.exe` is kept so going back is one step.
- Error logs in `logs\`, plus a crash report screen in the app.

## 16. Build order

1. Tests in the repo, CI on every pull request, branch-and-review flow.
2. Data layer: items, page content, links, workspaces / users / roles, upgrade scripts.
3. Blob store: chunking, encryption, keys and recovery key, garbage collector, scrubber.
4. Login and devices (passkeys, sessions, Devices page, setup code).
5. App switched from Supabase to the local server (pages, files, databases, public pages).
6. Live sync and the trusted-device copy of all pages.
7. Search index, PDF page-by-page drawing, thumbnails.
8. Backups, restore, recovery tool, the Supabase move tool.
9. Packaging: Windows / macOS / Linux apps, Docker image, Cloudflare Tunnel setup.
10. MCP endpoint.
11. Load test at 100,000 items, then switch over.

## 17. Decisions

1. Platforms: Windows, macOS and Linux from the first release; Docker image from the same code.
2. Data model: everything is an item; page content as Yjs snapshots plus edits; files in a chunked,
   content-addressed, encrypted blob store; names only in the database.
3. Encryption at rest for the database and every blob chunk; master key in the system key store; 24-word
   recovery key shown once at setup with a save-and-confirm step.
4. Files and notes are managed only in the app. Getting data out: download, export, or the recovery tool.
5. Readable copy: off by default, with an unencrypted-copy warning when turned on.

## 18. Build status (2026-11-29)

| Step | State |
|---|---|
| 1. Tests + CI | done: 20 backend tests, browser tests at computer / phone / iPhone-WebKit, CI on every push |
| 2. Data layer | done: items model behind a `notes` view, workspaces / users / members, numbered upgrades, FTS5 search |
| 3. Blob store | done: 4 MiB HMAC-addressed AES-256-GCM chunks, ref counts, garbage collector, scrubber, OS key store, recovery key |
| 4. Login and devices | done: passkeys, sessions, setup link, QR approve, Devices in Settings |
| 5. App on the local server | done: `NEXT_PUBLIC_MODE=local` build, local auth + files client, signed file links with ranges |
| 6. Live sync / device copy | live sync done (`/sync`); trusted devices still keep only pages they opened (all-pages copy: next) |
| 7. Search, PDF, thumbnails | search index done; PDF draws every page at once still (page-by-page: next); thumbnails: next |
| 8. Backups / restore / tools | done: nightly incremental encrypted backups, Export, `--recover`, `--import-supabase` |
| 9. Packaging | done: Windows / macOS / Linux single executable + portable folder, Docker image, release workflow |
| 10. MCP | next |
| 11. Load test at 100k items | next |

Differences from the text above, on purpose:
- Page content is stored as the merged live-sync state (Hocuspocus saves the whole document); a separate
  edit log (`page_updates`) is not used yet. History comes from `note_versions` as before.
- Phone access is documented with Tailscale Serve (free HTTPS, no domain needed); Cloudflare Tunnel remains an
  option for people with their own domain.
- The website runs as a second process behind the app's port (Next.js standalone), invisible to the user.
