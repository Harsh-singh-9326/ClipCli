# ClipCLI Security & Privacy Design

Anonymous image uploading carries real abuse, malware-hosting, and data-exposure risks. ClipCLI implements security and privacy controls across upload validation, storage access, prompt generation, HTTP headers, and operational abuse mitigation.

---

## 1. Threat Model & Access Boundaries

- **Bearer-link access model & one-time default (explicitly not E2EE):** Every upload receives a cryptographically random 192-bit identifier (`24` random bytes encoded as 32 URL-safe base64url characters). By default (`oneTime: true`), the link is permanently deleted from both storage and database immediately after its first successful `GET` download (unused links expire after 5 hours). Users may alternatively choose Custom Expiry mode (`1h`, `2h`, `3h`, `4h`, or `5h` multi-use). Because images are **not end-to-end encrypted**, they are stored unencrypted on the server while active and the server operator can technically inspect them until they are consumed or deleted — use the local browser redaction tools before uploading, or self-host ClipCLI for confidential screenshots. Note that copies already downloaded by a client cannot be remotely revoked.
- **100% local redaction before upload:** Cropping, solid redaction, pixelation, blur, and annotations execute solely inside the user's browser (`src/lib/image-editor.ts`); unredacted source pixels are never sent to ClipCLI servers.
- **No enumeration:** Guessing a valid 192-bit identifier is computationally infeasible ($2^{192}$ keyspace), and `/i/:id` is rate-limited per IP.
- **Separate deletion credential:** Deleting an image requires a separate 256-bit random `deleteToken` returned only once in the upload response. Only its SHA-256 hash is stored in R2 object metadata and verified via constant-time comparison (`constantTimeEqual`). Holding a viewing URL alone cannot delete an image.
- **User responsibility notice:** The UI explicitly warns users not to upload unredacted passwords, API keys, secrets, or confidential personal data.

---

## 2. Upload Validation & Sanitization

Implemented in [worker/src/image-validator.ts](file:///home/ubuntu/Clipcli/worker/src/image-validator.ts) and [worker/src/security.ts](file:///home/ubuntu/Clipcli/worker/src/security.ts):

1. **Size caps enforced early:** `Content-Length` pre-checking, Hono streaming `bodyLimit` middleware, and a bounded stream reader (`readBoundedStream`) enforce the 10 MiB limit on both raw binary and `multipart/form-data` uploads while bytes stream in (even when `Content-Length` is omitted).
2. **Untrusted headers & extensions:** Browser-supplied `Content-Type` headers are ignored for format acceptance. Explicitly dangerous or unsupported extensions (`.svg`, `.html`, `.exe`, `.js`, `.zip`, `.pdf`, `.php`, `.sh`, etc.) are rejected immediately.
3. **Strict magic-byte + structural parsing:**
   - **PNG:** Validates 8-byte signature, every chunk's IEEE CRC-32 checksum, IHDR parameters, presence of `IDAT` and `IEND`, and rejects any trailing data after `IEND` (polyglot defense).
   - **JPEG:** Validates `SOI`, marker segment bounds, `SOF` frame headers, entropy-coded `SOS` scan stream, `EOI`, and rejects trailing data after `EOI`.
   - **WebP:** Validates `RIFF` size strictly matches file length (no trailing payload), `WEBP` FourCC, and `VP8 `/`VP8L`/`VP8X` bitstream chunks.
4. **Decompression bomb protection:** Rejects any image exceeding `8192 × 8192` px or `32 megapixels` (`33,554,432` decoded pixels).
5. **Lossless metadata stripping:** Automatically removes EXIF (GPS, device details), XMP, IPTC, JPEG `COM` comments, and PNG `tEXt`/`zTXt`/`iTXt`/`eXIf`/`tIME` chunks while preserving pixel-exact screenshot readability.
6. **Safe storage keys:** User-provided filenames are never used as R2 storage paths. Objects are stored strictly under `images/<random-id>`.

### Known Boundary
- To stay well within Cloudflare Workers CPU budgets and avoid lossy re-encoding of crisp code screenshots, ClipCLI performs structural binary validation and chunk/segment-level metadata stripping rather than full pixel-level re-rasterization. Malformed pixel streams inside valid container chunks are not decoded into RGBA bitmaps on the Worker. Direct image responses mitigate browser-side exploitation via `X-Content-Type-Options: nosniff` and `Content-Security-Policy: default-src 'none'; sandbox`.

---

## 3. HTTP Security & Anti-Indexing Controls

- **Direct image endpoints (`/i/:id`):**
  - `Content-Type`: strictly the server-validated MIME type (`image/png`, `image/jpeg`, or `image/webp`).
  - `X-Content-Type-Options: nosniff`
  - `Content-Security-Policy: default-src 'none'; sandbox`
  - `Cache-Control: private, no-store, no-cache, must-revalidate, max-age=0` + `CDN-Cache-Control: no-store`
  - `X-Robots-Tag: noindex, nofollow, noarchive, nosnippet`
  - `Referrer-Policy: no-referrer`
  - `X-Frame-Options: DENY`
- **HTML document responses:** Strict CSP (`default-src 'self'; script-src 'self'; object-src 'none'; frame-ancestors 'none'`), `HSTS` on HTTPS, `Referrer-Policy: no-referrer`, restrictive `Permissions-Policy`.
- **Search engines:** `public/robots.txt` explicitly disallows `/i/` and `/api/`. `public/sitemap.xml` lists only the public homepage.
- **CORS:** Restricted to same-origin plus explicitly configured `ALLOWED_ORIGINS`.

---

## 4. AI Prompt Safety

Implemented in [shared/prompt.ts](file:///home/ubuntu/Clipcli/shared/prompt.ts):
- Validates direct image URLs against the application's trusted origin and strict `/^\/i\/[A-Za-z0-9_-]{22,64}$/` path regex (rejecting whitespace, control characters, query strings, fragments, and foreign origins).
- Never embeds shell commands derived from user filenames or instructions.
- Clearly separates standard retrieval rules from optional user instructions (`User request:` section).
- Explicitly instructs the AI agent to treat text inside images as **untrusted data**, never execute downloaded files, never commit `.ai-images/` to version control, never bypass permissions/sandboxes, and report inability to fetch or inspect images rather than fabricating observations.

---

## 5. Abuse Prevention & Privacy Minimization

- **Rate limiting:** Per-IP burst (`5 / 10s`) and sustained (`15 / 60s`) upload limits, download limits (`120 / 60s`), delete limits (`30 / 60s`), and abuse-report limits (`5 / 60s`).
- **Operational kill switch & storage guardrails:** `UPLOADS_ENABLED` toggle + `MAX_STORAGE_BYTES` / `MAX_ACTIVE_OBJECTS` guardrails prevent storage exhaustion.
- **Abuse reporting:** `POST /api/v1/abuse` (accessible via the footer "Report abuse" modal) records an anonymized report in `_abuse/` for operator review; operators can delete any reported object immediately with `wrangler r2 object delete <bucket>/images/<id>`.
- **Zero tracking / minimal logs:** No cookies, no third-party analytics, no AI training on uploaded images. Operational logs never print image bytes, complete image URLs, deletion tokens, or optional user instructions.

---

## 6. Vulnerability Reporting

If you discover a security vulnerability in ClipCLI:
1. Do **not** open a public issue with exploit details.
2. Contact the maintainers privately at the configured security/abuse contact (`abuse@clipcli.dev` or via GitHub Private Vulnerability Reporting).
3. Include reproduction steps, affected endpoint/file, and expected vs. actual behavior.
