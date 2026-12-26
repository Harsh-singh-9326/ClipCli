# AGENTS.md — ClipCLI Repository Guide

## Stack & Commands
- **Frontend:** React 19 + TypeScript + Vite 6 + Tailwind CSS v4 (`src/`)
- **Backend:** Cloudflare Workers + Hono + R2 (`worker/src/`)
- **Shared contracts & prompt builder:** `shared/`
- **Package manager:** `npm` (Node 22+)

### Core Commands
- `npm run typecheck` — Type-check both client (`tsconfig.client.json`) and worker (`tsconfig.worker.json`)
- `npm test` — Run all Vitest unit, security, and UI tests
- `npm run build` — Type-check + build client (`dist/client`) + dry-run worker bundle (`dist/worker`)
- `npm run check:bundle` — Verify client bundle raw & gzip sizes
- `npm run dev:full` — Build client and start local Cloudflare Worker (`http://127.0.0.1:8787`)
- `npm run test:e2e` — Run Playwright end-to-end tests against local Wrangler dev server

## Non-Obvious Conventions
1. **Strict client/worker/server type boundary:** Keep `shared/` free of DOM-only and Cloudflare-Workers-only globals so `tsconfig.client.json`, `tsconfig.worker.json`, and `tsconfig.server.json` all compile cleanly.
2. **Never log sensitive fields:** Never log image bytes, full `/i/:id` URLs, `deleteToken`, or optional user instructions on the backend.
3. **Prompt safety:** All AI prompt generation happens client-side in `shared/prompt.ts`. Never embed raw shell commands or user filenames into generated prompts. Default one-time links must instruct agents to download the URL strictly once.
4. **One-time access & dual-backend parity:** Both `server/src/` (Node + PostgreSQL + SSD) and `worker/src/` (Cloudflare Workers + R2) enforce `oneTime` (default `true`) and `ttlHours` (`1..5`, default `5`). Always inspect `c.req.method === 'HEAD'` so `HEAD /i/:id` never consumes one-time links, buffer/read bytes before claiming consumption, and return `Cache-Control: private, no-store, no-cache, must-revalidate, max-age=0` + `CDN-Cache-Control: no-store`.
5. **Caching & Service Worker safety:** `public/sw.js` must ONLY cache static shell/assets and strictly bypass `/api/*` and `/i/*`. Never allow uploaded images or API responses into browser, CDN, or Service Worker caches.
6. **Do not commit `.ai-images/`:** `.ai-images/` is gitignored for local visual debugging sessions.
