# Design: Tommy Attic self-host

Status: draft for review · Author: Claude, for Tommy · Date: 2026-11-29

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
  notes.db                all pages and app data (SQLite, one file)
  files\                  big uploads, one folder per file
    01HZX3…\report.pdf
    01HZX4…\image.png
  backups\                local nightly copies (last 7 kept)
  settings.json           port, backup choices, the secure-link key
  logs\                   error logs (last 14 days)
```

- **Portable:** the program finds its data next to itself. Move the folder and everything moves.
- **The only thing that doesn't travel** is "start with Windows". The app asks once on each PC.
- **Linux** gets the same layout as a `.deb`; Docker is an extra option for servers and NAS boxes.

## 6. How data is stored

### 6.1 Rules

1. Every item has exactly one source of truth. Copies (markdown, search index, device caches) can always
   be rebuilt from it.
2. IDs are long random codes (ULIDs), never 1, 2, 3. They sort by time and never clash across devices or
   servers.
3. Every format change goes through a numbered upgrade script (§6.5). Old data is never left behind.
4. Pages point to files by ID, never by path.

### 6.2 Pages (`notes.db`)

| Field | Meaning |
|---|---|
| `id` | random code |
| `workspace_id` | which space it belongs to (one today, see §10) |
| `parent_id`, `position` | where it sits in the sidebar |
| `title`, `icon`, `cover`, `wide`, `pinned` | how it looks |
| `ydoc` | **live-sync data: the real content** |
| `content` | the same content as blocks, for the app to read fast |
| `markdown` | the same content as plain text, for search, AI and the readable copy |
| `database_id`, `properties` | when the page is a row of a database |
| `is_public`, `slug`, `published_at` | sharing |
| `created_by`, `created_at`, `updated_at`, `deleted_at` | history and trash |
| `schema_version` | which format this row is in |

`content` and `markdown` are derived from `ydoc` on every save, so they can't drift.

Other tables: `note_versions` (page history), `databases` (database blocks), `users`, `workspaces`,
`members`, `passkeys`, `devices`, `sessions`, `login_requests`, `files`, `settings`, `api_keys` (AI and
other apps), `migrations`.

### 6.3 Files

- The real file sits in `files\<id>\<real name>`: you can see and open it, and two files with the same name
  never clash. The layout matches cloud storage keys (`<id>/<name>`), so moving to the cloud later needs no
  renaming.
- The `files` table keeps one record per file: `id`, `workspace_id`, `name`, `type`, `size`, `sha256`
  (fingerprint, to spot duplicates and damage), `page_id`, `created_by`, `created_at`, `deleted_at`.
- Small things (thumbnails, icons, under about 100 KB) go inside `notes.db`, where they are faster.
- **Rule:** manage files in the app. Explorer is for opening, copying and emergencies. On start, the app
  checks every record against the folder and lists anything missing or changed. Nothing fails silently.
- Videos stream (range requests), so playback starts at once and skipping works.

### 6.4 Readable copy (optional, off by default)

When turned on, every page is also written as `Readable\<page path>.md`, updated a few seconds after each
edit. Read-only. Deleting it loses nothing.

### 6.5 Upgrades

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

| Threat | Protection |
|---|---|
| Someone listening between phone and PC | Cloudflare Tunnel (HTTPS) |
| PC stolen | BitLocker on the disk (set up by Tommy) |
| Phone stolen | iPhone passcode locks the stored copy, plus remove it from the Devices page |
| Google reading backups | backups locked (encrypted) before upload, key kept in the folder and printed once for Tommy to store |
| Someone at a borrowed computer | nothing stored, idle logout, Devices page hidden |
| A leaked AI key | each key is separate, read-only by default, can be turned off, all edits go to page history |

**Why not full end-to-end encryption:** the server is Tommy's own PC, so it mostly protects him from
himself. It would cost server search, AI access, sharing and link previews, and a lost key would lose
every note. Disk lock plus locked backups give nearly the same protection without those losses.

## 10. Built to grow (code structure only, invisible to the user)

1. **Workspaces and roles from day one.** One workspace, one user (owner) today. Adding a teammate later
   is adding rows.
2. **Database behind one layer** (`db/`): SQLite now, Postgres later by swapping the layer.
3. **File storage behind one layer** (`storage/`): folder now, S3 / Supabase Storage later.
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
| Sidebar with thousands of pages | load folders when opened, draw only rows on screen |
| Search | SQLite word index (FTS5) |
| Images | small preview made on upload, full size only when opened, load as you scroll |
| PDFs | draw only pages near the screen (**today every page is drawn at once — fix needed**) |
| Heavy work | runs in the background (web workers), so typing never stutters |

Checked with a test copy of 100,000 notes and 10,000 files. Any action over 100 ms fails the test.

## 13. Backup, restore, moving PCs

- **Nightly:** `notes.db` copied safely while running (SQLite backup), plus files added since the last run,
  locked and uploaded to Google Drive. 7 local copies kept in `backups\`.
- **Restore:** first-start screen offers "Restore from backup". At most one day is lost.
- **Moving PCs:** copy the folder, or restore from Drive. Logins and passkeys live in `notes.db`, so every
  device keeps working. Turn the old PC's copy off so two don't run at once.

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

1. Test setup and pull-request flow.
2. Data layer: schema with workspaces / users / roles, upgrade scripts, file storage layer.
3. Login and devices (passkeys, sessions, Devices page, setup code).
4. App switched from Supabase to the local server (pages, files, databases, public pages).
5. Live sync and the trusted-device copy of all pages.
6. Search index, PDF page-by-page drawing, image previews.
7. Backups, restore, the Supabase move tool.
8. Packaging: `.exe`, `.deb`, Docker image, Cloudflare Tunnel setup.
9. MCP endpoint.
10. Load test at 100,000 notes, then switch over.

## 17. Open questions for Tommy

1. Windows only, or Linux too, for the first release?
2. Readable markdown copy: on or off by default?
3. Where to store the backup key: printed once, or also in a password manager?
