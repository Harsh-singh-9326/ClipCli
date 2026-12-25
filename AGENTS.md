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
1. **Strict client/worker type boundary:** Keep `shared/` free of DOM-only and Cloudflare-Workers-only globals so both `tsconfig.client.json` and `tsconfig.worker.json` compile cleanly.
2. **Never log sensitive fields:** Never log image bytes, full `/i/:id` URLs, `deleteToken`, or optional user instructions on the backend.
3. **Prompt safety:** All AI prompt generation happens client-side in `shared/prompt.ts`. Never embed raw shell commands or user filenames into generated prompts.
4. **R2-only state:** Image metadata and `deleteTokenHash` live in R2 `customMetadata` under `images/<id>`. Always check `expiresAtMs` before serving bytes and return `Cache-Control: private, no-store, ...`.
5. **Do not commit `.ai-images/`:** `.ai-images/` is gitignored for local visual debugging sessions.
