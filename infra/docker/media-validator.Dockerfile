FROM node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/* && install -d -o node -g node -m 0710 /app/media && touch /app/media/.volume-init && chown node:node /app/media/.volume-init
WORKDIR /app
COPY --chown=node:node infra/media-validator.mjs ./infra/media-validator.mjs
COPY --chown=node:node packages/domain/src/media.ts ./packages/domain/src/media.ts
ENV SOCIAL_MEDIA_ROOT=/app/media
USER 1001:1000
CMD ["node","infra/media-validator.mjs"]
