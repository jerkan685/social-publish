FROM node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS dependencies
RUN install -d -o node -g node /app/apps/api
WORKDIR /app/apps/api
COPY --chown=node:node apps/api/package.json apps/api/package-lock.json ./
USER node
RUN --mount=type=cache,id=social-npm-24,target=/home/node/.npm,uid=1000,gid=1000 npm ci --no-audit --no-fund

FROM dependencies AS builder
# Domain TS is ESM based on the monorepo package scope. Preserve that during compilation.
COPY package.json /app/package.json
COPY --chown=node:node apps/api/tsconfig.json ./
COPY --chown=node:node apps/api/src ./src
COPY packages/domain/src /app/packages/domain/src
RUN npm run build

FROM node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS production-dependencies
RUN install -d -o node -g node /app/apps/api
WORKDIR /app/apps/api
COPY --chown=node:node apps/api/package.json apps/api/package-lock.json ./
USER node
RUN --mount=type=cache,id=social-npm-24,target=/home/node/.npm,uid=1000,gid=1000 npm ci --omit=dev --no-audit --no-fund

FROM node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS runtime
WORKDIR /app/apps/api
ENV NODE_ENV=production PORT=3001
COPY --from=production-dependencies /app/apps/api/package.json ./package.json
COPY --from=production-dependencies /app/apps/api/node_modules ./node_modules
COPY --from=builder /app/apps/api/dist ./dist
COPY db/migrations /app/db/migrations
USER node
# Intentionally no EXPOSE or port publication: the simulated API defaults to loopback; optional gateway mode requires a mounted key.
CMD ["node", "dist/apps/api/src/main.js"]

FROM runtime AS runtime-media
USER root
RUN install -d -o node -g node -m 0710 /app/media && touch /app/media/.volume-init && chown node:node /app/media/.volume-init
USER node
