import { Hono, type Context } from 'hono';
import {
  APP_VERSION,
  IMAGE_ID_REGEX,
  parseUploadAccessOptions,
} from '../../shared/constants';
import type {
  ApiErrorBody,
  ApiErrorCode,
  DeleteResponse,
  HealthResponse,
  UploadResponse,
} from '../../shared/types';
import { recordAbuseReport } from './abuse';
import { getRuntimeConfig, type Env } from './env';
import {
  ImageValidationError,
  validateAndSanitizeImage,
} from './image-validator';
import { checkRateLimit, InMemoryRateLimiter } from './rate-limit';
import {
  buildSecurityHeaders,
  generateDeleteToken,
  generateSecureId,
  getClientIp,
  hasDisallowedExtension,
  isLinkPreviewBot,
  isPrefetchRequest,
  resolveCorsOrigin,
  sanitizeDisplayFilename,
  sha256Hex,
} from './security';
import {
  checkStorageGuardrail,
  cleanupExpiredImages,
  deleteImageWithToken,
  getValidImage,
  headValidImage,
  imageObjectKey,
  storeImage,
} from './storage';

const fallbackUploadLimiter = new InMemoryRateLimiter(50, 60);
const fallbackUploadBurstLimiter = new InMemoryRateLimiter(10, 10);
const fallbackDownloadLimiter = new InMemoryRateLimiter(240, 60);
const fallbackDeleteLimiter = new InMemoryRateLimiter(30, 60);
const fallbackAbuseLimiter = new InMemoryRateLimiter(5, 60);

/**
 * In-isolate synchronous claim guard for one-time R2 image links.
 * Prevents two concurrent GET requests in the same Worker isolate from both reading the same one-time object.
 */
const claimedOneTimeIds = new Map<string, number>();

function claimOneTimeIdInIsolate(id: string): boolean {
  const now = Date.now();
  if (claimedOneTimeIds.size > 2048) {
    for (const [k, ts] of claimedOneTimeIds) {
      if (now - ts > 60_000) claimedOneTimeIds.delete(k);
    }
  }
  if (claimedOneTimeIds.has(id)) {
    return false;
  }
  claimedOneTimeIds.set(id, now);
  return true;
}

export function resetFallbackRateLimiters(): void {
  fallbackUploadLimiter.reset();
  fallbackUploadBurstLimiter.reset();
  fallbackDownloadLimiter.reset();
  fallbackDeleteLimiter.reset();
  fallbackAbuseLimiter.reset();
  claimedOneTimeIds.clear();
}

function applyHeaders(c: Context<{ Bindings: Env }>, headers: Record<string, string>): void {
  for (const [k, v] of Object.entries(headers)) {
    c.header(k, v);
  }
}

function jsonError(
  c: Context<{ Bindings: Env }>,
  status: 400 | 401 | 403 | 404 | 410 | 413 | 415 | 422 | 429 | 500 | 503,
  code: ApiErrorCode,
  message: string,
  retryAfterSeconds?: number,
) {
  if (retryAfterSeconds !== undefined) {
    c.header('Retry-After', String(retryAfterSeconds));
  }
  const body: ApiErrorBody = {
    error: {
      code,
      message,
      ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
    },
  };
  return c.json(body, status);
}

/**
 * Reads a ReadableStream up to maxBytes + 1 to enforce size caps strictly before buffering huge payloads.
 */
async function readBoundedStream(
  stream: ReadableStream<Uint8Array>,
  maxBytes: number,
): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new ImageValidationError(
          'FILE_TOO_LARGE',
          `Image exceeds the ${Math.round((maxBytes / (1024 * 1024)) * 10) / 10} MB size limit.`,
          413,
        );
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

function resolvePublicOrigin(request: Request, configuredOrigin?: string): string {
  if (configuredOrigin) {
    try {
      return new URL(configuredOrigin).origin;
    } catch {
      // Fall back to request origin
    }
  }
  return new URL(request.url).origin;
}

export function createApp() {
  const app = new Hono<{ Bindings: Env }>();

  // API middleware: strict headers + CORS allowlist
  app.use('/api/*', async (c, next) => {
    const config = getRuntimeConfig(c.env);
    const isHttps = new URL(c.req.url).protocol === 'https:';
    const corsOrigin = resolveCorsOrigin(c.req.raw, config.allowedOrigins);

    if (c.req.method === 'OPTIONS') {
      const resHeaders: Record<string, string> = {
        ...buildSecurityHeaders('api', isHttps),
        Vary: 'Origin',
      };
      if (corsOrigin) {
        resHeaders['Access-Control-Allow-Origin'] = corsOrigin;
        resHeaders['Access-Control-Allow-Methods'] = 'GET, POST, DELETE, OPTIONS';
        resHeaders['Access-Control-Allow-Headers'] =
          'Content-Type, X-Filename, X-Delete-Token, X-One-Time, X-TTL-Hours, Authorization';
        resHeaders['Access-Control-Max-Age'] = '600';
      }
      return new Response(null, { status: 204, headers: resHeaders });
    }

    await next();

    applyHeaders(c, buildSecurityHeaders('api', isHttps));
    if (corsOrigin) {
      c.header('Access-Control-Allow-Origin', corsOrigin);
      c.header('Vary', 'Origin');
    }
  });

  // Health check
  app.get('/api/v1/health', (c) => {
    const config = getRuntimeConfig(c.env);
    const response: HealthResponse = {
      status: config.uploadsEnabled ? 'ok' : 'degraded',
      service: 'clipcli',
      version: APP_VERSION,
      environment: config.environment,
      uploadsEnabled: config.uploadsEnabled,
      maxFileBytes: config.maxFileBytes,
      ttlSeconds: config.ttlSeconds,
      timestamp: new Date().toISOString(),
    };
    return c.json(response, 200);
  });

  // Upload endpoint: accepts raw binary body OR multipart/form-data (field "file")
  app.post('/api/v1/images', async (c) => {
    const config = getRuntimeConfig(c.env);

    if (!config.uploadsEnabled) {
      return jsonError(
        c,
        503,
        'UPLOADS_DISABLED',
        'Uploads are temporarily paused for maintenance. Please try again later.',
      );
    }

    const clientIp = getClientIp(c.req.raw, config.environment);

    // Burst rate limit (5 / 10s) and sustained rate limit (15 / 60s)
    const burstCheck = await checkRateLimit(
      c.env.UPLOAD_BURST_LIMITER,
      fallbackUploadBurstLimiter,
      `upload-burst:${clientIp}`,
      10,
    );
    if (!burstCheck.allowed) {
      return jsonError(
        c,
        429,
        'RATE_LIMITED',
        'Too many uploads in a short burst. Please wait a few seconds and try again.',
        burstCheck.retryAfterSeconds,
      );
    }

    const rateCheck = await checkRateLimit(
      c.env.UPLOAD_RATE_LIMITER,
      fallbackUploadLimiter,
      `upload:${clientIp}`,
      60,
    );
    if (!rateCheck.allowed) {
      return jsonError(
        c,
        429,
        'RATE_LIMITED',
        'Upload rate limit reached. Please wait a minute before uploading another image.',
        rateCheck.retryAfterSeconds,
      );
    }

    // Global storage guardrail check
    const guardrail = await checkStorageGuardrail(c.env.IMAGES_BUCKET, config);
    if (!guardrail.ok) {
      return jsonError(
        c,
        503,
        'STORAGE_LIMIT_REACHED',
        'Temporary storage capacity is currently full. Please try again shortly as older images expire.',
        60,
      );
    }

    // Pre-check Content-Length header before reading payload
    const contentLengthHeader = c.req.header('Content-Length');
    const rawContentType = c.req.header('Content-Type') ?? '';
    const contentTypeHeader = rawContentType.toLowerCase();
    const isMultipart = contentTypeHeader.startsWith('multipart/form-data');
    // Allow minor overhead (64 KB) for multipart boundary/headers
    const maxBodyBytes = isMultipart ? config.maxFileBytes + 65_536 : config.maxFileBytes;

    if (contentLengthHeader) {
      const declaredLength = Number.parseInt(contentLengthHeader, 10);
      if (Number.isFinite(declaredLength) && declaredLength > maxBodyBytes) {
        return jsonError(
          c,
          413,
          'FILE_TOO_LARGE',
          `Image exceeds the ${Math.round((config.maxFileBytes / (1024 * 1024)) * 10) / 10} MB size limit.`,
        );
      }
    }

    let rawBytes: Uint8Array;
    let rawFilename: string | null;
    let rawOneTime: string | null = c.req.header('X-One-Time') ?? null;
    let rawTtlHours: string | null = c.req.header('X-TTL-Hours') ?? null;

    try {
      if (isMultipart) {
        if (!c.req.raw.body) {
          return jsonError(c, 400, 'EMPTY_BODY', 'Request body is empty.');
        }
        const boundedMultipartBytes = await readBoundedStream(c.req.raw.body, maxBodyBytes);
        const formData = await new Response(new Uint8Array(boundedMultipartBytes), {
          headers: { 'Content-Type': rawContentType },
        }).formData();
        const fileEntry = formData.get('file') as File | string | null;
        if (!fileEntry || typeof fileEntry === 'string') {
          return jsonError(
            c,
            400,
            'EMPTY_BODY',
            'Multipart upload must include a binary image in the "file" field.',
          );
        }
        if (fileEntry.size > config.maxFileBytes) {
          return jsonError(
            c,
            413,
            'FILE_TOO_LARGE',
            `Image exceeds the ${Math.round((config.maxFileBytes / (1024 * 1024)) * 10) / 10} MB size limit.`,
          );
        }
        const formOneTime = formData.get('oneTime');
        if (typeof formOneTime === 'string' && !rawOneTime) {
          rawOneTime = formOneTime;
        }
        const formTtl = formData.get('ttlHours');
        if (typeof formTtl === 'string' && !rawTtlHours) {
          rawTtlHours = formTtl;
        }
        rawFilename = fileEntry.name || null;
        rawBytes = new Uint8Array(await fileEntry.arrayBuffer());
      } else {
        rawFilename = c.req.header('X-Filename') ?? null;
        if (!c.req.raw.body) {
          return jsonError(c, 400, 'EMPTY_BODY', 'Request body is empty.');
        }
        rawBytes = await readBoundedStream(c.req.raw.body, config.maxFileBytes);
      }
    } catch (err) {
      if (err instanceof ImageValidationError) {
        return jsonError(c, err.status, err.code, err.message);
      }
      return jsonError(c, 400, 'INVALID_REQUEST', 'Could not read the uploaded image payload.');
    }

    const accessOptions = parseUploadAccessOptions(rawOneTime, rawTtlHours);
    if (!accessOptions.ok) {
      return jsonError(c, 400, 'INVALID_REQUEST', accessOptions.message);
    }

    // Reject obviously spoofed/dangerous extensions before deep parsing
    if (hasDisallowedExtension(rawFilename)) {
      return jsonError(
        c,
        415,
        'INVALID_FILE_TYPE',
        'Unsupported file extension. Only PNG, JPEG, and WebP images are accepted.',
      );
    }

    let validated;
    try {
      validated = validateAndSanitizeImage(rawBytes, config.maxFileBytes);
    } catch (err) {
      if (err instanceof ImageValidationError) {
        return jsonError(c, err.status, err.code, err.message);
      }
      return jsonError(c, 422, 'MALFORMED_IMAGE', 'Image could not be validated.');
    }

    const id = generateSecureId(24); // 192 bits entropy
    const deleteToken = generateDeleteToken(32); // 256 bits entropy
    const deleteTokenHash = await sha256Hex(deleteToken);
    const filename = sanitizeDisplayFilename(rawFilename, validated.mimeType);
    const createdAt = new Date();
    const effectiveTtlSeconds = Math.min(accessOptions.ttlHours * 3600, config.ttlSeconds);
    const expiresAt = new Date(createdAt.getTime() + effectiveTtlSeconds * 1000);

    try {
      await storeImage(c.env.IMAGES_BUCKET, {
        id,
        bytes: validated.bytes,
        mimeType: validated.mimeType,
        filename,
        width: validated.width,
        height: validated.height,
        createdAt,
        expiresAt,
        deleteTokenHash,
        oneTime: accessOptions.oneTime,
        ttlHours: accessOptions.ttlHours,
      });
    } catch {
      return jsonError(
        c,
        503,
        'INTERNAL_ERROR',
        'Temporary image storage is currently unavailable. Please retry.',
      );
    }

    const publicOrigin = resolvePublicOrigin(c.req.raw, config.publicBaseUrl);
    const payload: UploadResponse = {
      id,
      url: `${publicOrigin}/i/${id}`,
      filename,
      mimeType: validated.mimeType,
      size: validated.size,
      width: validated.width,
      height: validated.height,
      createdAt: createdAt.toISOString(),
      expiresAt: expiresAt.toISOString(),
      deleteToken,
      metadataStripped: validated.metadataStripped,
      oneTime: accessOptions.oneTime,
      ttlHours: accessOptions.ttlHours,
    };

    return c.json(payload, 201);
  });

  // Delete image endpoint: requires separate deletion credential (never URL-only)
  app.delete('/api/v1/images/:id', async (c) => {
    const config = getRuntimeConfig(c.env);
    const clientIp = getClientIp(c.req.raw, config.environment);

    const rateCheck = await checkRateLimit(
      c.env.DELETE_RATE_LIMITER,
      fallbackDeleteLimiter,
      `delete:${clientIp}`,
      60,
    );
    if (!rateCheck.allowed) {
      return jsonError(
        c,
        429,
        'RATE_LIMITED',
        'Too many delete requests. Please wait a moment and try again.',
        rateCheck.retryAfterSeconds,
      );
    }

    const id = c.req.param('id');
    if (!IMAGE_ID_REGEX.test(id)) {
      return jsonError(c, 404, 'NOT_FOUND', 'Image not found.');
    }

    const headerToken = c.req.header('X-Delete-Token')?.trim();
    const authHeader = c.req.header('Authorization')?.trim();
    const bearerToken = authHeader?.toLowerCase().startsWith('bearer ')
      ? authHeader.slice(7).trim()
      : undefined;
    const token = headerToken || bearerToken;

    if (!token || token.length < 16 || token.length > 256) {
      return jsonError(
        c,
        401,
        'UNAUTHORIZED',
        'A valid deletion token is required to delete this image.',
      );
    }

    const result = await deleteImageWithToken(c.env.IMAGES_BUCKET, id, token);
    if (result === 'not_found') {
      return jsonError(c, 404, 'NOT_FOUND', 'Image not found or already deleted.');
    }
    if (result === 'unauthorized') {
      return jsonError(c, 403, 'UNAUTHORIZED', 'Invalid deletion token.');
    }

    const response: DeleteResponse = { deleted: true, id };
    return c.json(response, 200);
  });

  // Abuse reporting endpoint
  app.post('/api/v1/abuse', async (c) => {
    const config = getRuntimeConfig(c.env);
    const clientIp = getClientIp(c.req.raw, config.environment);

    const rateCheck = await checkRateLimit(
      undefined,
      fallbackAbuseLimiter,
      `abuse:${clientIp}`,
      60,
    );
    if (!rateCheck.allowed) {
      return jsonError(
        c,
        429,
        'RATE_LIMITED',
        'Too many reports submitted. Please wait a minute before trying again.',
        rateCheck.retryAfterSeconds,
      );
    }

    let body: unknown;
    try {
      if (!c.req.raw.body) {
        return jsonError(c, 400, 'INVALID_REQUEST', 'Request body must be valid JSON.');
      }
      const rawText = new TextDecoder().decode(await readBoundedStream(c.req.raw.body, 8192));
      body = JSON.parse(rawText);
    } catch (err) {
      if (err instanceof ImageValidationError && err.code === 'FILE_TOO_LARGE') {
        return jsonError(c, 413, 'FILE_TOO_LARGE', 'Abuse report payload is too large.');
      }
      return jsonError(c, 400, 'INVALID_REQUEST', 'Request body must be valid JSON.');
    }

    const outcome = await recordAbuseReport(
      c.env.IMAGES_BUCKET,
      body,
      clientIp,
      c.env.ABUSE_LOG_SALT,
    );
    if (outcome.status === 400) {
      return jsonError(c, 400, 'INVALID_REQUEST', outcome.message);
    }
    return c.json(outcome.response, 202);
  });

  // Lightweight visit ping parity endpoint for local Worker / E2E
  app.post('/api/v1/visit', () => new Response(null, { status: 204 }));

  // Direct image retrieval (GET & HEAD) — raw image bytes, no cookies/JS needed
  const handleDirectImage = async (c: Context<{ Bindings: Env }>) => {
    const isHead = c.req.method.toUpperCase() === 'HEAD';
    const config = getRuntimeConfig(c.env);
    const isHttps = new URL(c.req.url).protocol === 'https:';
    const securityHeaders = buildSecurityHeaders('image', isHttps);
    const clientIp = getClientIp(c.req.raw, config.environment);

    const rateCheck = await checkRateLimit(
      c.env.DOWNLOAD_RATE_LIMITER,
      fallbackDownloadLimiter,
      `download:${clientIp}`,
      60,
    );
    if (!rateCheck.allowed) {
      return new Response('Rate limit exceeded', {
        status: 429,
        headers: {
          ...securityHeaders,
          'Content-Type': 'text/plain; charset=utf-8',
          'Retry-After': String(rateCheck.retryAfterSeconds ?? 60),
        },
      });
    }

    const id = c.req.param('id');
    if (!id || !IMAGE_ID_REGEX.test(id)) {
      return new Response('Image not found', {
        status: 404,
        headers: {
          ...securityHeaders,
          'Content-Type': 'text/plain; charset=utf-8',
        },
      });
    }

    if (isHead) {
      const result = await headValidImage(c.env.IMAGES_BUCKET, id);
      if (result.status === 'not_found') {
        return new Response(null, { status: 404, headers: securityHeaders });
      }
      if (result.status === 'expired') {
        try {
          c.executionCtx.waitUntil(c.env.IMAGES_BUCKET.delete(result.key));
        } catch {
          await c.env.IMAGES_BUCKET.delete(result.key);
        }
        return new Response(null, { status: 410, headers: securityHeaders });
      }

      const safeHeaderFilename = result.metadata.filename.replace(/[^A-Za-z0-9._-]/g, '_');
      return new Response(null, {
        status: 200,
        headers: {
          ...securityHeaders,
          'Content-Type': result.metadata.mimeType,
          'Content-Length': String(result.object.size),
          'Content-Disposition': `inline; filename="${safeHeaderFilename}"`,
          'X-Image-Expires-At': result.metadata.expiresAt,
          'X-Image-One-Time': result.metadata.oneTime ? 'true' : 'false',
          'X-Image-Width': String(result.metadata.width),
          'X-Image-Height': String(result.metadata.height),
        },
      });
    }

    const result = await getValidImage(c.env.IMAGES_BUCKET, id);
    if (result.status === 'not_found') {
      return new Response('Image not found', {
        status: 404,
        headers: {
          ...securityHeaders,
          'Content-Type': 'text/plain; charset=utf-8',
        },
      });
    }
    if (result.status === 'expired') {
      try {
        c.executionCtx.waitUntil(c.env.IMAGES_BUCKET.delete(result.key));
      } catch {
        await c.env.IMAGES_BUCKET.delete(result.key);
      }
      return new Response('Image has expired', {
        status: 410,
        headers: {
          ...securityHeaders,
          'Content-Type': 'text/plain; charset=utf-8',
        },
      });
    }

    const safeHeaderFilename = result.metadata.filename.replace(/[^A-Za-z0-9._-]/g, '_');

    if (result.metadata.oneTime) {
      // Protect one-time links from automated link-preview unfurlers (Slack, Discord, WhatsApp, etc.) and browser prefetches
      if (isLinkPreviewBot(c.req.header('User-Agent')) || isPrefetchRequest(c.req.raw)) {
        return new Response(
          'Link preview bots and speculative prefetches are blocked on one-time ClipCLI links.',
          {
            status: 403,
            headers: {
              ...securityHeaders,
              'Content-Type': 'text/plain; charset=utf-8',
              'X-Image-One-Time': 'true',
              'X-ClipCLI-Preview-Blocked': 'true',
            },
          },
        );
      }

      // Buffer full payload before deleting so a failed read never consumes the link
      let bodyBytes: ArrayBuffer;
      try {
        bodyBytes = await result.object.arrayBuffer();
      } catch {
        return new Response('Image storage temporarily unavailable', {
          status: 503,
          headers: {
            ...securityHeaders,
            'Content-Type': 'text/plain; charset=utf-8',
          },
        });
      }

      if (c.req.raw.signal?.aborted) {
        return new Response(null, { status: 499, headers: securityHeaders });
      }

      if (!claimOneTimeIdInIsolate(id)) {
        return new Response('This one-time image link has already been accessed or has expired.', {
          status: 410,
          headers: {
            ...securityHeaders,
            'Content-Type': 'text/plain; charset=utf-8',
          },
        });
      }

      await c.env.IMAGES_BUCKET.delete(imageObjectKey(id));

      return new Response(bodyBytes, {
        status: 200,
        headers: {
          ...securityHeaders,
          'Content-Type': result.metadata.mimeType,
          'Content-Length': String(bodyBytes.byteLength),
          'Content-Disposition': `inline; filename="${safeHeaderFilename}"`,
          'X-Image-Expires-At': result.metadata.expiresAt,
          'X-Image-One-Time': 'true',
          'X-Image-Consumed': 'true',
          'X-Image-Width': String(result.metadata.width),
          'X-Image-Height': String(result.metadata.height),
        },
      });
    }

    return new Response(result.object.body, {
      status: 200,
      headers: {
        ...securityHeaders,
        'Content-Type': result.metadata.mimeType,
        'Content-Length': String(result.object.size),
        'Content-Disposition': `inline; filename="${safeHeaderFilename}"`,
        'X-Image-Expires-At': result.metadata.expiresAt,
        'X-Image-One-Time': 'false',
        'X-Image-Width': String(result.metadata.width),
        'X-Image-Height': String(result.metadata.height),
      },
    });
  };

  app.on('HEAD', '/i/:id', (c) => handleDirectImage(c));
  app.get('/i/:id', (c) => handleDirectImage(c));

  // Catch-all for unknown /i/* or /api/* paths (prevents SPA fallback from returning HTML for broken image URLs!)
  app.all('/i/*', (c) => {
    const isHttps = new URL(c.req.url).protocol === 'https:';
    return new Response('Image not found', {
      status: 404,
      headers: {
        ...buildSecurityHeaders('image', isHttps),
        'Content-Type': 'text/plain; charset=utf-8',
      },
    });
  });

  app.all('/api/*', (c) => {
    return jsonError(c, 404, 'NOT_FOUND', 'API endpoint not found.');
  });

  // Serve static frontend assets if ASSETS binding is configured
  app.all('*', async (c) => {
    if (!c.env.ASSETS) {
      return c.text('Not found', 404);
    }

    const assetResponse = await c.env.ASSETS.fetch(c.req.raw);
    const contentType = assetResponse.headers.get('Content-Type') ?? '';
    if (contentType.includes('text/html')) {
      const isHttps = new URL(c.req.url).protocol === 'https:';
      const headers = new Headers(assetResponse.headers);
      for (const [k, v] of Object.entries(buildSecurityHeaders('html', isHttps))) {
        headers.set(k, v);
      }
      return new Response(assetResponse.body, {
        status: assetResponse.status,
        statusText: assetResponse.statusText,
        headers,
      });
    }

    return assetResponse;
  });

  return app;
}

const app = createApp();

export default {
  fetch: app.fetch,
  async scheduled(_event: ScheduledEvent, env: Env, ctx: ExecutionContext): Promise<void> {
    const config = getRuntimeConfig(env);
    ctx.waitUntil(
      cleanupExpiredImages(env.IMAGES_BUCKET, config.ttlSeconds).then((stats) => {
        // Structured operational metrics log (never logs image URLs, contents, or tokens)
        console.log(
          JSON.stringify({
            event: 'scheduled_cleanup',
            environment: config.environment,
            deletedCount: stats.lastDeletedCount,
            activeObjects: stats.activeObjects,
            totalBytes: stats.totalBytes,
            timestamp: stats.lastCleanupAt,
          }),
        );
      }),
    );
  },
};
