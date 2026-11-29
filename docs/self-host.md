# Tommy Attic — self-hosted

One Docker setup on your own computer, NAS or server. Your notes and files are stored encrypted in folders you own.

## Start

You need Docker (Docker Desktop on Windows / Mac, or Docker Engine on Linux).

1. Get the setup files: `compose.yaml` and `tailscale-serve.json` from the repository, in a folder like `TommyAttic`.
2. For phone access, make a free Tailscale account, then **Settings → Keys → Generate auth key** and save it in a file
   named `.env` next to `compose.yaml`:

   ```
   TS_AUTHKEY=tskey-auth-…
   ```

3. Run:

   ```
   docker compose up -d
   docker compose logs tommy-attic     # shows the first-start setup link
   ```

4. Open the setup link. Register Face ID / Touch ID / Windows Hello, then **save the recovery key** it shows once.

Addresses:
- on this machine: <http://localhost:8787>
- from your phone / other devices (with the Tailscale app, same account): `https://tommy-attic.<your-tailnet>.ts.net`
  — only your own devices can reach it; nothing is opened on your router.

## Folders

```
TommyAttic/
  compose.yaml, tailscale-serve.json, .env
  data/       notes and files, encrypted (notes.db, blobs/, keys.json)
  backups/    nightly encrypted copies
  keys/       the master key — keep it out of your backups
  tailscale/  Tailscale's own state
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
  docker compose run --rm tommy-attic node /app/server.cjs --recover --key "XXXX-XXXX-…" \
    --data /backups/2026-11-29 --blobs /backups/blobs --out /data/recovered
  ```

## Moving your notes from the hosted version

```
docker compose run --rm tommy-attic node /app/server.cjs --import-supabase \
  --url https://<project>.supabase.co --key <service role key>
```

Pages, their history, databases and every file are copied, and file links are rewritten. Running it again only adds
what is missing.
