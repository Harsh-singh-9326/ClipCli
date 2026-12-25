# ClipCLI

**From clipboard to command line.**  
*Paste an image. Copy a prompt. Let your AI see.*

ClipCLI is a lightweight, zero-signup web utility that bridges your local clipboard and terminal-based AI coding agents (such as Codex CLI, Claude Code, Gemini CLI, and other vision-capable agents)—especially when working over SSH, tmux, remote servers, or virtual machines.

---

## Core Workflow

1. **Take a screenshot** on Windows, macOS, Linux, Android, or iOS.
2. **Paste anywhere** on ClipCLI (`Ctrl + V` / `⌘ + V`), drag-and-drop, or select a file.
3. **Automatic upload** validates the image, strips EXIF/metadata losslessly, stores it privately on SSD with PostgreSQL metadata for 5 hours, and returns a 192-bit direct image URL (`https://clipcli.pages.dev/i/<id>`).
4. **Optionally type instructions** (kept 100% client-side in your browser; never sent to the backend).
5. **Copy the AI-ready prompt** (or copy only the raw URL) and paste it into your terminal coding agent.

No accounts, no login, no cookies, no third-party trackers, and no LLM API keys.

---

## Architecture & Tech Stack

- **Frontend:** React 19, TypeScript, Vite 6, Tailwind CSS v4 (light & dark mode, WCAG 2.2 AA accessible, minimal JS bundle).
- **Production Deployment:** Live at **`https://clipcli.pages.dev`** (Cloudflare Pages + Pages Functions proxy in `functions/`) forwarding `/api/*` and `/i/*` over TLS 1.3 + shared 256-bit origin secret to the host's hardened Node/Hono server (`server/src/index.ts`, `clipcli-server.service`), backed by **PostgreSQL 18** (`clipcli` DB) and **local SSD** (`/var/lib/clipcli/images/`) with automatic 5-hour expiration and 5-minute cleanup sweeps.
- **Alternative Cloudflare-Only Deployment:** A standalone Cloudflare Worker + R2 implementation is also included in `worker/src/` and `wrangler.jsonc`.
- **Security:** Binary magic-byte & structural PNG/JPEG/WebP parser, CRC-32 validation, 32 MP decompression-bomb limits, polyglot rejection, lossless EXIF/XMP/comment stripping, separate 256-bit hashed deletion tokens, native Cloudflare Rate Limiting bindings, and strict CSP/no-cache/no-index headers.

See [ARCHITECTURE.md](ARCHITECTURE.md) and [SECURITY.md](SECURITY.md) for deep dives, threat model, and verified cost estimates from 100 to 100,000 daily uploads.

---

## Local Development

### Prerequisites
- Node.js 22+
- npm 9+

### Setup & Run
```bash
npm install
npm run build:client
npm run dev:worker
```
Open `http://127.0.0.1:8787` in your browser. Wrangler automatically emulates Cloudflare R2, rate limiting, and Workers Static Assets locally.

For hot-reloading frontend development with API proxy to the local Worker:
```bash
# Terminal 1
npm run dev:worker

# Terminal 2
npm run dev
```

### Scripts
| Command | Description |
| --- | --- |
| `npm run typecheck` | Type-check client and worker TypeScript projects |
| `npm test` | Run Vitest unit, security, validation, prompt, and UI tests |
| `npm run build` | Type-check, build client bundle, and validate Worker bundle via Wrangler dry-run |
| `npm run check:bundle` | Print raw and gzipped frontend asset sizes |
| `npm run test:e2e` | Run Playwright desktop & mobile E2E tests against local Wrangler |
| `npm run deploy:dev` | Build client and deploy to development Cloudflare Worker |
| `npm run deploy:prod` | Build client and deploy to production (`--env production`) |

---

## Deploying to Cloudflare Production

1. Authenticate Wrangler (or set `CLOUDFLARE_API_TOKEN` & `CLOUDFLARE_ACCOUNT_ID` in CI):
   ```bash
   npx wrangler login
   ```
2. Create private R2 buckets for development and production:
   ```bash
   npx wrangler r2 bucket create clipcli-images-dev
   npx wrangler r2 bucket create clipcli-images-prod
   ```
3. Configure the secondary 1-day R2 lifecycle rule on `clipcli-images-prod` (in Cloudflare Dashboard → R2 → `clipcli-images-prod` → Settings → Object lifecycle rules):
   - Prefix `images/`: delete after **1 day** (belt-and-suspenders safety net behind the 15-minute scheduled Worker).
   - Prefix `_abuse/`: delete after **30 days**.
4. Set the optional operational log hashing salt secret:
   ```bash
   npx wrangler secret put ABUSE_LOG_SALT --env production
   ```
5. Update `PUBLIC_BASE_URL`, `ALLOWED_ORIGINS`, and custom domain/route in `wrangler.jsonc` (and canonical domain in `index.html`, `public/robots.txt`, and `public/sitemap.xml`) if deploying on a domain other than `https://clipcli.dev`.
6. Deploy to production:
   ```bash
   npm run deploy:prod
   ```
7. Verify health & rollback readiness:
   ```bash
   curl -fsS https://your-domain.example/api/v1/health
   # Instant rollback to previous deployment version if needed:
   npx wrangler rollback --env production
   ```
8. Emergency upload kill switch: set `"UPLOADS_ENABLED": "false"` in `wrangler.jsonc` (or Cloudflare Dashboard → Worker Settings → Variables) to immediately pause uploads with HTTP `503` while existing unexpired links continue working.

---

## Persistent AI Agent Integration (Optional)

Click **Agent setup** in the ClipCLI header to copy ready-to-paste instructions for:
- `AGENTS.md` (OpenAI Codex CLI and universal `AGENTS.md`-compatible agents)
- `CLAUDE.md` (Anthropic Claude Code)
- `GEMINI.md` (Google Gemini CLI)
- `.gitignore` snippet (`.ai-images/`)

Once added, you can paste raw ClipCLI image URLs directly into your terminal agent.

> **Compatibility note:** Direct HTTP download (`curl` / `wget`) and universal prompt generation are verified end-to-end. Agent instruction files follow each tool's documented markdown configuration conventions (`AGENTS.md`, `CLAUDE.md`, `GEMINI.md`). ClipCLI is an independent developer tool and is not officially affiliated with OpenAI, Anthropic, or Google.
