# Multi-stage production Dockerfile for self-hosting ClipCLI
# Includes React frontend, local browser image editor, Node/Hono API, and PostgreSQL integration.

FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build:client && npm run build:server

FROM node:22-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8788 \
    STATIC_DIR=/app/dist/client \
    STORAGE_DIR=/data/images \
    REQUIRE_ORIGIN_SECRET=false

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && mkdir -p /data/images && chown -R node:node /app /data

COPY --from=builder --chown=node:node /app/dist/client ./dist/client
COPY --from=builder --chown=node:node /app/dist/server ./dist/server

USER node
EXPOSE 8788

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8788/internal/healthz || exit 1

CMD ["node", "dist/server/index.mjs"]
