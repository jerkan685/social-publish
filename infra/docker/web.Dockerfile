# Node 24 LTS official Debian slim multi-architecture manifest; update intentionally.
FROM node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS dependencies
RUN install -d -o node -g node /app
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --chown=node:node apps/web/package.json apps/web/package-lock.json ./
USER node
RUN --mount=type=cache,id=social-npm-24,target=/home/node/.npm,uid=1000,gid=1000 npm ci --no-audit --no-fund

FROM dependencies AS source
COPY --chown=node:node apps/web/next.config.mjs apps/web/tsconfig.json ./
COPY --chown=node:node apps/web/app ./app
COPY --chown=node:node apps/web/lib ./lib
COPY --chown=node:node apps/web/public ./public

FROM source AS development
ENV NODE_ENV=development HOSTNAME=0.0.0.0 PORT=3000
# Pre-create the parent as node before Compose mounts the cache tmpfs.
RUN mkdir -p .next/cache
EXPOSE 3000
CMD ["node", "node_modules/next/dist/bin/next", "dev", "--hostname", "0.0.0.0", "--port", "3000"]

FROM source AS builder
ENV SOCIAL_DOCKER_STANDALONE=1
RUN npm run build

FROM node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS runtime
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
# Only Next's traced runtime and emitted assets, not build dependencies or source.
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/public ./public
USER node
EXPOSE 3000
CMD ["node", "server.js"]
