# Self-hosted Tommy Attic in one image: website + API + live sync + encrypted storage.
#   docker compose up -d     (see compose.yaml)
FROM node:22-bookworm-slim AS build
WORKDIR /src
COPY backend/package.json backend/package-lock.json backend/
RUN cd backend && npm ci --ignore-scripts
COPY frontend/package.json frontend/package-lock.json frontend/
RUN cd frontend && npm ci
COPY backend backend
COPY frontend frontend
RUN cd frontend && NEXT_PUBLIC_MODE=local DOCKER_BUILD=1 NEXT_TELEMETRY_DISABLED=1 npx next build \
 && mkdir -p /app/web && cp -r .next/standalone/. /app/web/ && cp -r .next/static /app/web/.next/static \
 && (cp -r public /app/web/public || true)
RUN cd backend && npx esbuild src/index.ts --bundle --platform=node --target=node22 --format=cjs --outfile=/app/server.cjs --define:process.env.TA_VERSION=\"selfhost\" \
      --external:better-sqlite3-multiple-ciphers --define:import.meta.url=__ta_import_meta_url \
      --banner:js='const __ta_import_meta_url = require("node:url").pathToFileURL(__filename).href;' \
 && mkdir -p /app/node_modules && for p in better-sqlite3-multiple-ciphers bindings file-uri-to-path; do cp -r node_modules/$p /app/node_modules/; done \
 && rm -rf /app/node_modules/better-sqlite3-multiple-ciphers/deps /app/node_modules/better-sqlite3-multiple-ciphers/src

FROM node:22-bookworm-slim
WORKDIR /app
COPY --from=build /app /app
RUN mkdir -p /data /backups /keys /config && chown -R node:node /data /backups /keys /config
USER node
# Data and backups are encrypted. The key lives in /keys (keep that volume separate from backups),
# or pass TA_MASTER_KEY (64 hex characters) from a secret instead.
ENV DATA_DIR=/data BACKUP_DIR=/backups TA_HOME=/config TA_KEYSTORE=file XDG_CONFIG_HOME=/keys \
    TA_WEB_SERVER=/app/web/server.js PORT=8787 NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
VOLUME ["/data", "/backups", "/keys"]
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:8787/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "/app/server.cjs"]
