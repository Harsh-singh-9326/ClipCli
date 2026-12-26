# ClipCLI Architecture

ClipCLI is a lightweight, serverless developer utility designed to transfer visual context (screenshots, diagrams, UI states, terminal errors) from a local clipboard to terminal-based AI coding agents with zero accounts, zero LLM API dependencies, and minimal infrastructure cost.

---

## 1. System Overview

```
Browser (React + Vite + Tailwind CSS)
  │
  ├── Static Assets (HTML/JS/CSS/SVG) ──▶ Cloudflare Workers Static Assets (Free & Unlimited)
  │
  ├── POST /api/v1/images ──────────────▶ Cloudflare Worker (Hono)
  │                                          ├── Kill switch & rate limiting (burst + sustained)
  │                                          ├── Storage guardrail check (_meta/stats.json)
  │                                          ├── Bounded stream reader (10 MiB max)
  │                                          ├── Binary validator + lossless metadata stripper
  │                                          └── R2 PutObject (images/<192-bit-id>) + customMetadata
  │
  ├── Client-side Prompt Builder ───────▶ Never sends optional user instructions to backend
  │
  ├── DELETE /api/v1/images/:id ────────▶ Constant-time SHA-256 deleteToken verification → R2 Delete
  │
  └── Terminal AI Agent (curl / wget)
        └── GET / HEAD /i/:id ──────────▶ Cloudflare Worker
                                             ├── Strict ID validation + download rate limit
                                             ├── R2 GetObject / HeadObject
                                             ├── Immediate expiration enforcement (410 Gone + lazy delete)
                                             └── Raw validated image bytes (no-store, noindex, sandbox CSP)

Scheduled Cleanup (Cloudflare Cron Trigger: every 15 minutes)
  └── Lists images/ prefix in R2 → batch deletes expired objects → updates _meta/stats.json
Secondary Safety Net: R2 Object Lifecycle Rule (delete objects under images/ after 1 day)
```

---

## 2. Key Architectural Decisions & Reasoning

### Decision 1: Single Unified Cloudflare Worker + Workers Static Assets (instead of separate Pages + Workers)
- **Why:** Serving the SPA via `assets` binding with `run_worker_first: ["/api/*", "/i/*"]` keeps frontend and API on the exact same origin, eliminates cross-origin CORS preflight latency, simplifies security headers and CSP, and uses Cloudflare's free and unlimited static asset serving.
- **Benefit:** Single `wrangler deploy` command, single domain, zero cold-start penalty for static assets.

### Decision 2: R2 Custom Metadata Only — No D1 Database in V1
- **Evaluated alternative:** Cloudflare D1 (SQLite) for tracking image metadata, expirations, and deletion tokens.
- **Why R2-only won:**
  1. **Zero consistency drift / orphan records:** Object bytes and metadata (`expiresAtMs`, `deleteTokenHash`, `width`, `height`, `mimeType`, `filename`, `sha256`) live atomically on the same R2 object.
  2. **Strong single-key consistency:** R2 guarantees read-after-write and read-after-delete consistency for individual object keys, preventing stale reads after manual deletion.
  3. **Lower latency & cost:** Eliminates a D1 round-trip on every upload, download, and deletion, and removes database migrations from operations.
  4. **Efficient cleanup:** Scheduled Workers run every 15 minutes to batch-delete expired objects (up to 500 keys per R2 delete call; R2 deletes are free) and write a tiny `_meta/stats.json` snapshot for global storage guardrails.
- **When to revisit D1:** Only if a future version introduces multi-image albums, user accounts, or fine-grained per-tenant analytics.

### Decision 3: Zero-Dependency Binary Image Parser & Lossless Metadata Stripper
- **Evaluated alternative:** Full WASM image decoding/re-encoding (e.g., libvips/Photon/Squoosh).
- **Why binary structural parsing + lossless chunk/segment stripping won:**
  1. **Fits Cloudflare Workers Free Tier CPU budget (10 ms):** Validates PNG/JPEG/WebP structure, CRC32 checksums (PNG), exact pixel dimensions, and trailing polyglot bytes in ~1–3 ms.
  2. **Preserves pixel-exact screenshot readability:** Avoids lossy re-compression that blurs crisp monospace terminal text and code screenshots.
  3. **Removes sensitive metadata automatically:** Losslessly strips EXIF (GPS, device info), XMP, IPTC, JPEG `COM` comments, and PNG `tEXt`/`zTXt`/`iTXt`/`eXIf`/`tIME` chunks.
  4. **Protects against decompression bombs:** Rejects images above `8192 × 8192` px or `32 megapixels` (`33,554,432` decoded pixels).

### Decision 4: 100% Client-Side Prompt Generation & Local Browser Image Editing (v2.0)
- Optional user instructions are combined with the trusted direct image URL purely inside the browser (`shared/prompt.ts`).
- The local image editor (`src/lib/image-editor.ts`, `src/components/ImageEditor.tsx`) runs crop, solid redaction, deterministic RGBA pixelation, separable 2-pass RGBA box blur, freehand drawing, arrows, and highlighting entirely on an in-browser HTML5 Canvas before upload. Only the final exported image is transmitted.
- Zero LLM API calls, zero external AI provider keys, and instantaneous live updates while typing.

### Decision 5: Atomic One-Time Access & Hybrid Caching Boundaries (v2.0)
- **Production Origin (`server/src/`):** Uses PostgreSQL 18 row-level locking via `DELETE FROM images WHERE id = $1 AND one_time = TRUE AND expires_at > NOW() RETURNING ...` after reading the SSD file bytes into memory. This ensures:
  1. Strictly one concurrent `GET /i/:id` wins under race conditions.
  2. Failed disk reads or aborted connections never consume the link.
  3. `HEAD /i/:id` only inspects metadata and never consumes the link.
- **Cloudflare Worker + R2 Alternative (`worker/src/`):** Mirrors the full v2 API contract with an in-isolate synchronous claim guard (`claimedOneTimeIds`) and immediate `bucket.delete(key)` after buffering bytes. Note: R2 alone does not provide cross-PoP atomic GET-and-DELETE; for strict multi-region atomicity on pure Workers, add a Cloudflare Durable Object or use the PostgreSQL origin server (`server/src/`).
- **Caching Boundary (`public/_headers` + `public/sw.js` + `functions/_proxy.ts`):** Static content-hashed `/assets/*` are cached for 1 year (`immutable`) and static guides use edge SWR (`max-age=3600, stale-while-revalidate=86400`), while `/i/*` and `/api/*` emit `Cache-Control: private, no-store, no-cache, must-revalidate, max-age=0`, `CDN-Cache-Control: no-store`, `Pragma: no-cache`, and `Expires: 0` and are explicitly bypassed by the versioned Service Worker (`clipcli-static-v2`).

---

## 3. API Specification

| Endpoint | Method | Purpose | Auth / Guards |
| --- | --- | --- | --- |
| `/api/v1/health` | `GET` | Service health & public limits | None |
| `/api/v1/images` | `POST` | Upload PNG, JPEG, or WebP (raw binary or `multipart/form-data`) | Burst (5/10s) & sustained (15/60s) rate limits, kill switch, storage guardrail, 10 MiB max |
| `/i/:id` | `GET` | Retrieve raw validated image bytes | Download rate limit (120/60s), strict ID regex, immediate expiration check |
| `/i/:id` | `HEAD` | Retrieve image metadata headers (`Content-Type`, `Content-Length`, `X-Image-*`) | Download rate limit (120/60s), immediate expiration check |
| `/api/v1/images/:id` | `DELETE` | Immediately revoke and delete image | Requires `X-Delete-Token` (or `Authorization: Bearer <token>`) verified via constant-time SHA-256 comparison |
| `/api/v1/abuse` | `POST` | Submit an abuse / accidental-secret takedown report | Rate limited (5/60s), stores anonymized report record in R2 `_abuse/` |

All API errors follow a consistent JSON structure:
```json
{
  "error": {
    "code": "FILE_TOO_LARGE",
    "message": "Image exceeds the 10 MB size limit.",
    "retryAfterSeconds": 60
  }
}
```

---

## 4. Expiration, Cleanup & Race-Condition Handling

1. **Application-level enforcement (immediate):** Every `GET /i/:id` and `HEAD /i/:id` checks `Date.now() >= Number(customMetadata.expiresAtMs)` before serving bytes. Expired objects immediately return `410 Gone` and trigger an asynchronous `ctx.waitUntil(bucket.delete(key))`.
2. **Cache prevention:** All `/i/:id` responses send `Cache-Control: private, no-store, no-cache, must-revalidate, max-age=0` and `CDN-Cache-Control: no-store`, ensuring neither Cloudflare's CDN nor browser caches serve deleted or expired images.
3. **Scheduled cleanup (every 15 minutes):** The Worker's `scheduled` handler iterates `images/` in R2, deletes expired objects in idempotent batches of 500, and updates `_meta/stats.json`.
4. **R2 Lifecycle Rule (secondary safety net):** Production R2 buckets should include a 1-day expiration rule on prefix `images/` (and 30-day rule on `_abuse/`) so objects cannot linger even if a scheduled trigger fails.
5. **Collision & race safety:** `storeImage` uses a 192-bit CSPRNG ID (`24` bytes base64url) plus `onlyIf: { etagDoesNotMatch: '*' }` so an upload can never overwrite an existing object.

---

## 5. Cost Optimization & Scalability Analysis

### Verified Cloudflare Pricing Baseline
- **Workers Static Assets:** Free and unlimited requests & storage.
- **Workers Free Tier:** 100,000 dynamic requests/day, 10 ms CPU/invocation.
- **Workers Paid Plan:** $5.00/month base (includes 10M requests + 30M CPU ms/month; $0.30 per additional 1M requests).
- **Cloudflare R2 Free Tier (monthly):** 10 GB-month Standard storage, 1M Class A ops (PUT/LIST), 10M Class B ops (GET/HEAD), **$0 egress**.
- **Cloudflare R2 Paid Overage:** $0.0185/GB-month storage, $4.50/M Class A ops, $0.36/M Class B ops, **$0 egress**, **$0 delete ops**.

### Assumptions
- Average screenshot size: **400 KB**
- TTL: **1 hour** (steady-state storage ≈ `(daily_uploads / 24) × 400 KB`)
- Traffic per upload: `1` upload (`POST` + 1 R2 PUT + 1 R2 GET guardrail) + `2` downloads (`GET` + 2 R2 GETs) = `3` dynamic Worker requests, `1` R2 Class A op, `3` R2 Class B ops.
- Cron overhead: 96 runs/day (~2,880/month) ≈ ~6,000 R2 Class A ops/month (LIST + PUT stats).

### Monthly Operating Cost Estimates

| Daily Uploads | Monthly Uploads | Dynamic Worker Reqs/Mo | Steady R2 Storage | R2 Class A / Mo | R2 Class B / Mo | Estimated Monthly Cost |
| ---: | ---: | ---: | ---: | ---: | ---: | --- |
| **100** | 3,000 | ~9,000 | ~0.002 GB | ~9,000 | ~9,000 | **$0.00** (100% Free Tier) |
| **1,000** | 30,000 | ~90,000 | ~0.02 GB | ~36,000 | ~90,000 | **$0.00** (100% Free Tier) |
| **10,000** | 300,000 | ~900,000 | ~0.17 GB | ~306,000 | ~900,000 | **$0.00** (Free Tier) / **$5.00** (Workers Paid recommended) |
| **100,000** | 3,000,000 | ~9,000,000 | ~1.67 GB | ~3,010,000 | ~9,000,000 | **~$14.05** ($5 Workers Paid + ~$9.05 R2 Class A; $0 egress) |

### Cost Safeguards Built In
- `UPLOADS_ENABLED=false` emergency kill switch (instant toggle via `wrangler.jsonc` / dashboard).
- `MAX_STORAGE_BYTES` (default 5 GiB — half of R2's 10 GiB free tier) and `MAX_ACTIVE_OBJECTS` (default 10,000) soft guardrails enforced via `_meta/stats.json`.
- Per-IP burst (`5 / 10s`) and sustained (`15 / 60s`) upload rate limits via Cloudflare's native `ratelimits` bindings.

---

## 6. Future Roadmap Readiness (Not Implemented in V1)

The modular separation between `shared/prompt.ts`, `worker/src/storage.ts`, and `src/hooks/useUpload.ts` is structured so future additions do not require rewriting core storage or API contracts:
- Multi-image batches & multi-URL prompts (extend `UploadResponse[]` and `buildAiPrompt` array overload).
- Client-side cropping, annotations, and sensitive-info redaction canvas prior to calling `startUpload()`.
- Configurable TTL tiers (already parameterized via `IMAGE_TTL_SECONDS` and per-object `expiresAtMs`).
- Optional CLI wrapper, browser extension, or MCP server calling the versioned `/api/v1/images` endpoint directly.
