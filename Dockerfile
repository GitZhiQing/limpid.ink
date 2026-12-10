# Uses Docker's built-in Dockerfile frontend; no extra frontend image is required.
ARG NODE_IMAGE=node:22.23.4-bookworm-slim@sha256:5ec23b7c622b00547753bc6ffd78085dd868a68aeb41c8e0a1418f033e13d96d
FROM ${NODE_IMAGE} AS dependencies
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

FROM dependencies AS builder
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1 LIMPID_DOCKER=1
RUN npm run typecheck && npm run build && npm run build:ops

FROM dependencies AS production-dependencies
# Optional test/tool peers must not ship. Locked platform-native packages are copied
# separately below so omitting optional peers does not remove Sharp/SWC support.
RUN npm prune --omit=dev --omit=peer --omit=optional --no-audit --no-fund

FROM ${NODE_IMAGE} AS runner
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000 LIMPID_LOCK_FILE=/app/data/.app.lock
WORKDIR /app
COPY --from=builder --chown=node:node /app/.next/standalone/server.js ./server.js
COPY --from=builder --chown=node:node /app/.next/standalone/.next ./.next
COPY --from=production-dependencies --chown=node:node /app/node_modules ./node_modules
COPY --from=dependencies --chown=node:node /app/node_modules/@img ./node_modules/@img
COPY --from=dependencies --chown=node:node /app/node_modules/@next ./node_modules/@next
COPY --from=builder --chown=node:node /app/.next/static ./.next/static
COPY --from=builder --chown=node:node /app/public ./public
COPY --from=builder --chown=node:node /app/ops ./ops
COPY --from=builder --chown=node:node /app/drizzle ./drizzle
COPY --from=builder --chown=node:node /app/package.json /app/package-lock.json /app/next.config.ts ./
COPY --chown=node:node deploy/entrypoint.sh /app/entrypoint.sh
RUN mkdir -p /app/data/current /app/backups /app/.next/cache && chown -R node:node /app/data /app/backups /app/.next && chmod 700 /app/data /app/backups && chmod 755 /app/entrypoint.sh
USER node
EXPOSE 3000
ENTRYPOINT ["/app/entrypoint.sh"]
# Last, so a new commit only changes metadata and never invalidates the layers above.
# Release builds pass both; a local build can pass LIMPID_REVISION=$(git rev-parse HEAD).
ARG LIMPID_VERSION=""
ARG LIMPID_REVISION=""
LABEL org.opencontainers.image.title="Limpid.Ink" \
      org.opencontainers.image.source="https://github.com/GitZhiQing/limpid.ink" \
      org.opencontainers.image.licenses="MIT" \
      org.opencontainers.image.version="${LIMPID_VERSION}" \
      org.opencontainers.image.revision="${LIMPID_REVISION}"
ENV LIMPID_REVISION="${LIMPID_REVISION}"
