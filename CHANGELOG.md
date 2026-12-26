# Changelog

All notable changes to **ClipCLI** are documented in this file.

## [2.0.0] — 2026-12-26

### Added — Local Image Editor, One-Time Access, Custom Expiration, Caching & SEO/AEO/GEO v2
- **100% Local Browser Image Editor (`src/lib/image-editor.ts`, `src/components/ImageEditor.tsx`):**
  - Pasted, dropped, or selected screenshots now stage locally before any bytes leave the browser.
  - Built-in HTML5 Canvas tools: solid redaction, deterministic RGBA mosaic pixelation, separable 2-pass RGBA box blur (Safari/WebKit-safe), interactive crop with rule-of-thirds overlay, freehand draw, directional arrows, and translucent highlighter.
  - Lightweight operation-stack history with `Undo` (`Ctrl+Z`/`⌘+Z`), `Redo` (`Ctrl+Y`/`⌘+Shift+Z`), `Reset`, desktop & touch pointer support, and 1-keystroke `Quick upload` (`Ctrl+Enter`/`⌘+Enter`). Lazy-loaded chunk adds only `6.83 KB` gzip.
- **One-Time Access — Default Mode (`server/src/db.ts`, `server/src/index.ts`, `worker/src/storage.ts`, `worker/src/index.ts`):**
  - New uploads default to `oneTime: true` (`X-One-Time: true`).
  - Production PostgreSQL backend uses atomic `DELETE FROM images WHERE id = $1 AND one_time = TRUE AND expires_at > NOW() RETURNING ...` so strictly one concurrent `GET /i/:id` request succeeds while others receive `404`/`410`, immediately unlinking the SSD backing file.
  - `HEAD /i/:id`, failed storage reads, and pre-aborted downloads never consume one-time links. Unused links expire automatically after 5 hours.
  - Client-side prompt builder (`shared/prompt.ts`) explicitly instructs AI agents to download one-time URLs strictly once into `.ai-images/` before inspecting; UI warns about chat app link previews consuming one-time links.
- **Custom Expiration Mode (`shared/constants.ts`, `src/components/ImageEditor.tsx`):**
  - Users can disable one-time access and choose a `1h`, `2h`, `3h`, `4h`, or `5h` (default) multi-use link via `X-One-Time: false` and `X-TTL-Hours: 1..5`. Invalid values are rejected with `400 INVALID_REQUEST`.
- **Browser & CDN Caching Strategy (`public/_headers`, `public/sw.js`, `src/main.tsx`, `functions/_proxy.ts`):**
  - Immutable 1-year caching for Vite content-hashed `/assets/*`; SWR edge caching for static guides, icons, `robots.txt`, `sitemap.xml`, and `llms.txt`; `max-age=0, must-revalidate` for `/sw.js`.
  - Versioned Service Worker (`clipcli-static-v2`) caches static assets only and strictly bypasses `/api/*`, `/i/*`, non-GET, and authenticated requests.
  - Hardened `Cache-Control: private, no-store, no-cache, must-revalidate, max-age=0`, `CDN-Cache-Control: no-store`, `Pragma: no-cache`, and `Expires: 0` across every `/i/*` and `/api/*` response.
- **Comprehensive SEO, AEO & GEO v2 (`index.html`, `scripts/build-seo-pages.mjs`, `scripts/verify-seo.mjs`, `scripts/ping-indexnow.mjs`):**
  - Added pre-rendered semantic HTML shell inside `index.html` `#root` for non-JS crawlers (Googlebot, Bingbot, OAI-SearchBot, PerplexityBot, Claude-SearchBot).
  - Added two high-value guide pages (`/one-time-image-links` and `/terminal-ai-visual-context` with a side-by-side workflow comparison table) and updated all 11 static guides, `sitemap.xml`, `robots.txt`, `llms.txt`, and JSON-LD `@graph` to v2.0.0.
  - Added IndexNow verification key file and automated `scripts/verify-seo.mjs` + `scripts/ping-indexnow.mjs`.

### Fixed
- Fixed Hono route ordering where `app.get('/i/:id', ...)` previously intercepted `HEAD /i/:id` requests; `handleDirectImage` now inspects `c.req.method === 'HEAD'` directly and registers `HEAD` ahead of `GET`.

## [1.2.0] — 2026-12-25

### Changed — Complete Creative UI/UX Redesign (Swiss Architectural Workbench)
- **Original Visual Identity:** Replaced generic dark-slate/emerald card styling with a warm carbon (`#111110`) dark theme, warm archival paper (`#F5F4F0`) light theme, Signal Vermilion (`#C43C14` / `#F0764F`) hardware accent, crisp 1px architectural grid hairlines, and custom viewfinder-bracket (`┌ ┐ └ ┘`) geometric ClipCLI logo & favicon.
- **Anti-Card Layout Architecture:** Redesigned the empty state into an asymmetric editorial split canvas (left typographic specification ledger + right interactive viewfinder capture stage) and the uploaded state into a borderless two-pane workbench (unified top control bar with 2px live TTL progress bar, left specimen light-table with click-to-inspect lightbox, right editorial prompt composer + borderless output console).
- **Power-User Workflows:** Added global `Ctrl+Enter` / `⌘+Enter` shortcut to copy the AI prompt immediately and a local-only session switcher (`#1`–`#5` in memory) to revisit or delete earlier screenshots from the same tab without losing work.
- **Accessibility Verified:** Passed automated `axe-core` WCAG 2.2 AA scans (0 violations) across dark & light modes, modals, and desktop/mobile viewports (`320px–1920px`).

## [1.1.0] — 2026-12-25

### Added
- **Hybrid Production Deployment (`https://clipcli.pages.dev`):** Cloudflare Pages static frontend + Pages Functions proxy (`functions/`) forwarding `/api/*` and `/i/*` over Let's Encrypt TLS 1.3 + 256-bit shared origin secret to a hardened Node/Hono origin server (`server/src/`) backed by PostgreSQL 18 and local SSD storage with **5-hour** automatic expiration and 5-minute cleanup sweeps.
- **Premium UI/UX Polish:** Balanced 2-column desktop workspace on upload, click-to-inspect full-size image lightbox modal, auto-resizing optional instructions field, expandable prompt preview, subtle toast notifications, mobile-native touch upload copy, and refined light/dark obsidian-slate design tokens.
- **Audit, Accessibility & CI/CD:** Added `AUDIT_REPORT.md`, ESLint 9 + React 19 hooks config (`eslint.config.js`), `@axe-core/playwright` WCAG 2.2 AA automated scans, 320px–1920px responsive overflow verification, origin server security/expiration/concurrency test suite (`server/test/origin.test.ts`), and GitHub Actions CI (`.github/workflows/ci.yml`).

### Security
- Fixed WebP `VP8X` inner bitstream dimension validation bypass and capped PNG `iCCP` chunk retention at 256 KB.
- Hardened origin IP extraction (`X-ClipCLI-Client-IP` / `CF-Connecting-IP` only in production) to prevent `X-Forwarded-For` rate-limit spoofing.
- Added per-IP and global in-flight upload concurrency limits, HTTP request/header timeouts, 8 KB body cap on `/api/v1/abuse`, defense-in-depth `Content-Disposition` sanitization, and edge `_headers` CSP.
- Upgraded color contrast tokens and modal `<pre>` focusability to pass automated WCAG 2.2 AA `axe-core` scans with zero violations.

## [1.0.0] — 2026-12-25

### Added
- **Core clipboard-to-CLI workflow:** Zero-signup homepage supporting global `Ctrl+V` / `⌘+V` screenshot paste (while preserving normal text paste in inputs), drag-and-drop, manual file browsing, and Clipboard API button fallback.
- **Cloudflare Workers + Hono API (`worker/src/`):**
  - `POST /api/v1/images` supporting both raw binary and `multipart/form-data` uploads.
  - `GET /i/:id` and `HEAD /i/:id` returning validated raw image bytes and metadata headers for `curl`, `wget`, and terminal agents without cookies or JavaScript.
  - `DELETE /api/v1/images/:id` secured with separate 256-bit SHA-256-hashed deletion tokens verified in constant time.
  - `GET /api/v1/health` health & runtime configuration endpoint.
  - `POST /api/v1/abuse` anonymized abuse reporting endpoint.
- **Zero-dependency binary image validator & lossless sanitizer (`worker/src/image-validator.ts`):**
  - Magic-byte and structural verification for PNG (with IEEE CRC-32), JPEG, and WebP.
  - Polyglot trailing-data rejection, 8192×8192 px and 32 MP decompression-bomb protection, and lossless stripping of EXIF, XMP, JPEG comments, and PNG text/EXIF chunks.
- **R2-only temporary storage & expiration (`worker/src/storage.ts`):**
  - 192-bit CSPRNG image IDs, immediate application-level expiration enforcement (`410 Gone` + lazy delete), 15-minute scheduled cron cleanup, and configurable global storage/object count guardrails.
- **Client-side universal AI prompt engine (`shared/prompt.ts`):**
  - Dynamic live prompt generation with `.ai-images/` reuse rules, untrusted-image safety boundaries, neutral default inspection mode, and strict trusted-origin URL validation.
  - Optional persistent setup snippets for `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, and `.gitignore`.
- **UI/UX, Accessibility & SEO:**
  - Minimal terminal-inspired design system with light/dark mode and system theme detection, custom ClipCLI clipboard+terminal SVG mark, lazy-loaded modals, edge `_headers` CSP, `robots.txt`, `sitemap.xml`, and `WebApplication` JSON-LD metadata.
- **Automated testing & build checks:**
  - Vitest unit, security, validation, prompt, and React Testing Library UI suites, Playwright desktop/mobile E2E suite, and client bundle size check script.
