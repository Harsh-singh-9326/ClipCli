# Changelog

All notable changes to **ClipCLI** are documented in this file.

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
