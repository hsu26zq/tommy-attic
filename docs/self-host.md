# Tommy Attic — self-hosted

One program on your own computer. Your notes and files are stored encrypted in a folder you own.

## Start

1. Download the build for your computer: `TommyAttic-windows-x64.zip`, `TommyAttic-macos-arm64.tar.gz` or
   `TommyAttic-linux-x64.tar.gz` (GitHub → Actions → Release, or the Releases page for tagged versions).
2. Unzip it anywhere, e.g. `Documents\TommyAttic`.
3. Double-click `TommyAttic` (`TommyAttic.exe` on Windows). Keep its window open while you use the app.
4. The first start opens the setup page in your browser:
   - register Face ID / Touch ID / Windows Hello,
   - **save the recovery key** (download, print or copy into a password manager) and type its last 4 characters.

The app runs at <http://localhost:8787>.

> macOS: the build isn't signed by Apple yet. The first time, right-click → Open. Windows SmartScreen may ask
> "Run anyway" for the same reason.

## The folder

```
TommyAttic\
  TommyAttic.exe    the program
  app\              the program's parts (replaced on update)
  data\             your notes and files, encrypted (notes.db, blobs\, keys.json)
  backups\          nightly encrypted copies
  settings.json     optional: { "port": 8787, "backupDir": "G:\\My Drive\\TommyAttic backups" }
```

Nothing in `data\` or `backups\` can be read without the app and your key. Manage notes and files only in the app.

## Using it from your phone

Face ID on a phone needs an HTTPS address. The simplest free way is Tailscale:

1. Install Tailscale on the computer and on the phone, sign in to both with the same account.
2. On the computer run once: `tailscale serve --bg 8787`
3. Open the address it prints (like `https://my-pc.tailnet-name.ts.net`) on your phone.
4. Log in by scanning the QR code shown on the computer, or add Face ID on the phone from a setup link.

Set `PUBLIC_URL` to that address if you want the setup link printed with it.

With your own domain you can use a Cloudflare Tunnel instead (`cloudflared tunnel …` pointing at
`http://localhost:8787`).

## Backups

Every night (and soon after start if the last one is older than a day) the app writes an encrypted copy to
the backup folder. In **Settings → Backups** pick a Google Drive / OneDrive / Dropbox folder so the copy leaves
this computer; Google only ever sees encrypted data. 7 daily and 4 weekly copies are kept.

## Moving to a new computer

Copy the whole `TommyAttic` folder (or restore `data\` from a backup) and start the app. It asks for your
recovery key once, because the computer's key store doesn't travel. Your devices and Face ID keep working.

## Getting everything out

- **Settings → Export everything**: a .zip with every page as a text file and every file under its real name.
- **If the app won't start**: the recovery tool reads a data folder or a backup with only the recovery key:

  ```
  TommyAttic --recover --key "XXXX-XXXX-…" --data backups\2026-11-29 --blobs backups\blobs --out recovered
  ```

## Moving your notes from the hosted version

Run once, with the app closed (the service role key is in Supabase → Project settings → API):

```
TommyAttic --import-supabase --url https://<project>.supabase.co --key <service role key>
```

Pages, their history, databases and every file are copied and file links are rewritten. Running it again only
adds what is missing.

## Server / NAS (Docker)

```
docker compose up -d        # uses compose.yaml in the repository
docker compose logs         # shows the first-start setup link
```

Volumes: `data` (notes), `backups`, `keys` (the master key — keep it out of your backups, or pass
`TA_MASTER_KEY`).
