# Tommy Attic — self-hosted

One Docker setup on your own computer, NAS or server. Your notes and files are stored encrypted in folders you own.

## Easiest: Docker Desktop's Run button

Images → `toy26zq/tommy-attic:edge` → Run → Optional settings:
- Host port `8787`
- Volumes: `C:\tommy-attic\data` → `/data`, `C:\tommy-attic\backups` → `/backups`, `C:\tommy-attic\keys` → `/keys`
- Environment variable `TUNNEL_TOKEN` = your Cloudflare tunnel token

Then open <https://tommyattic.dpdns.org>. Next time, just press ▶ on the container.

## Start

You need Docker (Docker Desktop on Windows / Mac, or Docker Engine on Linux).

1. Get the setup files: `compose.yaml` from the repository, in a folder like `TommyAttic`.
2. Copy the tunnel token from **Cloudflare → Zero Trust → Networks → Tunnels → tommy-attic** (the long text after
   `--token` in the install command) and save it in a file named `.env` next to `compose.yaml`:

   ```
   TUNNEL_TOKEN=eyJ…
   ```

3. Run:

   ```
   docker compose up -d
   docker compose logs tommy-attic     # shows the first-start setup link
   ```

4. Open the setup link. Register Face ID / Touch ID / Windows Hello, then **save the recovery key** it shows once.

Addresses:
- on this machine: <http://localhost:8787>
- from anywhere (phone, any computer): <https://tommyattic.dpdns.org>
  — through a Cloudflare tunnel; nothing is opened on your router. Your Face ID / QR login guards it.

## Folders

```
TommyAttic/
  compose.yaml, .env
  data/       notes and files, encrypted (notes.db, blobs/, keys.json)
  backups/    nightly encrypted copies
  keys/       the master key — keep it out of your backups
```

Nothing in `data/` or `backups/` can be read without the app and your key. Manage notes and files only in the app.

## Backups

Every night (and soon after start if the last one is older than a day) an encrypted copy goes to `backups/`.
Point that folder at a Google Drive / OneDrive / Dropbox synced folder (change `./backups` in `compose.yaml`) so the
copy leaves this machine; the provider only ever sees encrypted data. 7 daily and 4 weekly copies are kept.

## Update

```
docker compose pull && docker compose up -d
```

## Moving to a new machine

Copy the whole folder (or `data/` from a backup) and run `docker compose up -d`. If `keys/` didn't come along,
the app asks for your recovery key once.

## Getting everything out

- **Settings → Export everything**: a .zip with every page as a text file and every file under its real name.
- **If the app won't start**: the recovery tool reads a data folder or a backup with only the recovery key:

  ```
  docker compose run --rm tommy-attic node /app/server.mjs --recover --key "XXXX-XXXX-…" \
    --data /backups/2026-11-29 --blobs /backups/blobs --out /data/recovered
  ```

## Moving your notes from the hosted version

```
docker compose run --rm tommy-attic node /app/server.mjs --import-supabase \
  --url https://<project>.supabase.co --key <service role key>
```

Pages, their history, databases and every file are copied, and file links are rewritten. Running it again only adds
what is missing.
