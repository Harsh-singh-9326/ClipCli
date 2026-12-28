import { serve } from '@hono/node-server';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import fs from 'node:fs/promises';
import type { Server as HttpServer } from 'node:http';
import path from 'node:path';
import type { Pool } from 'pg';
import {
  APP_VERSION,
  DEFAULT_MAX_FILE_BYTES,
  DEFAULT_TTL_SECONDS,
  IMAGE_ID_REGEX,
  parseUploadAccessOptions,
} from '../../shared/constants';
import type {
  AbuseReportRequest,
  AbuseReportResponse,
  ApiErrorBody,
  ApiErrorCode,
  DeleteResponse,
  HealthResponse,
  UploadResponse,
} from '../../shared/types';
import {
  ImageValidationError,
  validateAndSanitizeImage,
} from '../../worker/src/image-validator';
import { InMemoryRateLimiter } from '../../worker/src/rate-limit';
import {
  buildSecurityHeaders,
  constantTimeEqual,
  generateDeleteToken,
  generateSecureId,
  hasDisallowedExtension,
  hashForOperationalLog,
  isLinkPreviewBot,
  isPrefetchRequest,
  resolveCorsOrigin,
  sanitizeDisplayFilename,
  sha256Hex,
} from '../../worker/src/security';
import {
  consumeOneTimeImageRecord,
  createDbPool,
  deleteExpiredRecords,
  deleteImageRecord,
  getActiveImageIds,
  getAnalyticsSummary,
  getImageRecord,
  getStorageTotals,
  incrementDailyCounter,
  initDatabaseSchema,
  insertAbuseReport,
  insertImageRecord,
  recordDailyVisit,
} from './db';
import { DiskImageStore } from './disk-storage';

export interface ServerConfig {
  host: string;
  port: number;
  environment: string;
  databaseUrl: string;
  storageDir: string;
  originSecret: string;
  requireOriginSecret?: boolean;
  staticDir?: string;
  publicBaseUrl: string;
  allowedOrigins: string[];
  uploadsEnabled: boolean;
  ttlSeconds: number;
  maxFileBytes: number;
  maxStorageBytes: number;
  maxActiveObjects: number;
  maxConcurrentUploadsPerIp: number;
  maxConcurrentUploadsGlobal: number;
  abuseLogSalt: string;
}

const STATIC_MIME_MAP: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
};

function parseIntEnv(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function loadConfig(): ServerConfig {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    throw new Error('DATABASE_URL environment variable is required.');
  }
  const requireOriginSecret =
    (process.env.REQUIRE_ORIGIN_SECRET ?? 'true').toLowerCase() !== 'false';
  const originSecret = process.env.ORIGIN_SECRET?.trim() ?? '';
  if (requireOriginSecret && originSecret.length < 32) {
    throw new Error('ORIGIN_SECRET environment variable (>= 32 chars) is required.');
  }

  return {
    host: process.env.HOST?.trim() || '127.0.0.1',
    port: parseIntEnv(process.env.PORT, 8788),
    environment: process.env.ENVIRONMENT?.trim() || 'production',
    databaseUrl,
    storageDir: process.env.STORAGE_DIR?.trim() || '/var/lib/clipcli/images',
    originSecret,
    requireOriginSecret,
    staticDir: process.env.STATIC_DIR?.trim() || undefined,
    publicBaseUrl: (process.env.PUBLIC_BASE_URL?.trim() || 'https://clipcli.pages.dev').replace(
      /\/+$/,
      '',
    ),
    allowedOrigins: (process.env.ALLOWED_ORIGINS ?? 'https://clipcli.pages.dev')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    uploadsEnabled: (process.env.UPLOADS_ENABLED ?? 'true').toLowerCase() !== 'false',
    ttlSeconds: parseIntEnv(process.env.IMAGE_TTL_SECONDS, DEFAULT_TTL_SECONDS),
    maxFileBytes: parseIntEnv(process.env.MAX_FILE_BYTES, DEFAULT_MAX_FILE_BYTES),
    maxStorageBytes: parseIntEnv(process.env.MAX_STORAGE_BYTES, 5 * 1024 * 1024 * 1024),
    maxActiveObjects: parseIntEnv(process.env.MAX_ACTIVE_OBJECTS, 10_000),
    maxConcurrentUploadsPerIp: parseIntEnv(process.env.MAX_CONCURRENT_UPLOADS_PER_IP, 3),
    maxConcurrentUploadsGlobal: parseIntEnv(process.env.MAX_CONCURRENT_UPLOADS_GLOBAL, 20),
    abuseLogSalt: process.env.ABUSE_LOG_SALT?.trim() || 'clipcli-origin-salt',
  };
}

const ALLOWED_ABUSE_REASONS = new Set<AbuseReportRequest['reason']>([
  'malware',
  'illegal_content',
  'personal_data',
  'spam_abuse',
  'other',
]);

function extractReportedImageId(input: string): string | null {
  const trimmed = input.trim();
  if (IMAGE_ID_REGEX.test(trimmed)) return trimmed;
  try {
    const parsed = new URL(trimmed);
    const match = parsed.pathname.match(/^\/i\/([A-Za-z0-9_-]{22,64})$/);
    return match?.[1] ?? null;
  } catch {
    return null;
  }
}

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
          `Payload exceeds the ${Math.round((maxBytes / (1024 * 1024)) * 10) / 10} MB size limit.`,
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

/**
 * Only trusts Cloudflare-authenticated headers forwarded by Pages Functions (never raw X-Forwarded-For in prod).
 */
function getTrustedClientIp(request: Request, environment: string): string {
  const proxyIp = request.headers.get('X-ClipCLI-Client-IP')?.trim();
  if (proxyIp) return proxyIp;
  const cfIp = request.headers.get('CF-Connecting-IP')?.trim();
  if (cfIp) return cfIp;
  if (environment !== 'production') {
    const xff = request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim();
    if (xff) return xff;
  }
  return '127.0.0.1';
}

function jsonError(
  c: Context,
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

export interface OriginAppDeps {
  pool: Pool;
  store: DiskImageStore;
}

export function createOriginApp(config: ServerConfig, deps: OriginAppDeps) {
  const { pool, store } = deps;

  const uploadBurstLimiter = new InMemoryRateLimiter(10, 10);
  const uploadLimiter = new InMemoryRateLimiter(50, 60);
  const downloadLimiter = new InMemoryRateLimiter(240, 60);
  const deleteLimiter = new InMemoryRateLimiter(30, 60);
  const abuseLimiter = new InMemoryRateLimiter(5, 60);

  let activeUploadsGlobal = 0;
  const activeUploadsByIp = new Map<string, number>();

  const runCleanup = async () => {
    const expiredIds = await deleteExpiredRecords(pool);
    for (const id of expiredIds) {
      await store.deleteImage(id);
    }
    const activeIds = await getActiveImageIds(pool);
    const orphansRemoved = await store.sweepOrphans(activeIds);
    const totals = await getStorageTotals(pool);
    return {
      expiredDeleted: expiredIds.length,
      orphansRemoved,
      activeObjects: totals.activeObjects,
      totalBytes: totals.totalBytes,
    };
  };

  const app = new Hono();

  // Internal localhost-only liveness probe (never proxied publicly; returns only { ok })
  app.get('/internal/healthz', async (c) => {
    try {
      await pool.query('SELECT 1');
      return c.json({ ok: true }, 200);
    } catch {
      return c.json({ ok: false }, 503);
    }
  });

  // Strict origin-secret authentication on all non-healthz routes (optional in standalone Docker mode)
  app.use('*', async (c, next) => {
    if (c.req.path === '/internal/healthz') {
      return next();
    }
    if (config.requireOriginSecret === false) {
      return next();
    }
    const providedSecret = c.req.header('X-ClipCLI-Origin-Secret') ?? '';
    if (!providedSecret || !constantTimeEqual(providedSecret, config.originSecret)) {
      return c.text('Forbidden', 403);
    }
    return next();
  });

  // Internal anonymous analytics summary — always requires a configured origin secret
  app.get('/internal/stats', async (c) => {
    const providedSecret = c.req.header('X-ClipCLI-Origin-Secret') ?? '';
    if (
      config.originSecret.length < 32 ||
      !providedSecret ||
      !constantTimeEqual(providedSecret, config.originSecret)
    ) {
      return c.text('Forbidden', 403);
    }
    try {
      const [summary, storage] = await Promise.all([
        getAnalyticsSummary(pool),
        getStorageTotals(pool),
      ]);
      for (const [k, v] of Object.entries(buildSecurityHeaders('api', true))) {
        c.header(k, v);
      }
      return c.json(
        { ...summary, activeImages: storage.activeObjects, activeBytes: storage.totalBytes },
        200,
      );
    } catch {
      return c.json({ error: 'Stats unavailable' }, 503);
    }
  });

  // API security headers & CORS
  app.use('/api/*', async (c, next) => {
    const corsOrigin = resolveCorsOrigin(c.req.raw, config.allowedOrigins);
    if (c.req.method === 'OPTIONS') {
      const resHeaders: Record<string, string> = {
        ...buildSecurityHeaders('api', true),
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
    for (const [k, v] of Object.entries(buildSecurityHeaders('api', true))) {
      c.header(k, v);
    }
    if (corsOrigin) {
      c.header('Access-Control-Allow-Origin', corsOrigin);
      c.header('Vary', 'Origin');
    }
  });

  // Health endpoint
  app.get('/api/v1/health', async (c) => {
    let dbOk = true;
    try {
      await pool.query('SELECT 1');
    } catch {
      dbOk = false;
    }

    const response: HealthResponse = {
      status: dbOk && config.uploadsEnabled ? 'ok' : 'degraded',
      service: 'clipcli',
      version: APP_VERSION,
      environment: config.environment,
      uploadsEnabled: dbOk && config.uploadsEnabled,
      maxFileBytes: config.maxFileBytes,
      ttlSeconds: config.ttlSeconds,
      timestamp: new Date().toISOString(),
    };
    return c.json(response, dbOk ? 200 : 503);
  });

  // Upload endpoint with streaming body limit (protects against chunked uploads without Content-Length)
  app.post(
    '/api/v1/images',
    bodyLimit({
      maxSize: config.maxFileBytes + 65_536,
      onError: (c) =>
        jsonError(
          c,
          413,
          'FILE_TOO_LARGE',
          `Image exceeds the ${Math.round((config.maxFileBytes / (1024 * 1024)) * 10) / 10} MB size limit.`,
        ),
    }),
    async (c) => {
    if (!config.uploadsEnabled) {
      return jsonError(
        c,
        503,
        'UPLOADS_DISABLED',
        'Uploads are temporarily paused for maintenance. Please try again later.',
      );
    }

    const clientIp = getTrustedClientIp(c.req.raw, config.environment);

    // Concurrency protection per IP and globally
    const currentIpUploads = activeUploadsByIp.get(clientIp) ?? 0;
    if (
      currentIpUploads >= config.maxConcurrentUploadsPerIp ||
      activeUploadsGlobal >= config.maxConcurrentUploadsGlobal
    ) {
      return jsonError(
        c,
        429,
        'RATE_LIMITED',
        'Too many concurrent uploads in progress. Please wait a few seconds and try again.',
        5,
      );
    }

    activeUploadsGlobal += 1;
    activeUploadsByIp.set(clientIp, currentIpUploads + 1);

    try {
      const burst = await uploadBurstLimiter.limit({ key: `burst:${clientIp}` });
      if (!burst.success) {
        return jsonError(
          c,
          429,
          'RATE_LIMITED',
          'Too many uploads in a short burst. Please wait a few seconds and try again.',
          10,
        );
      }

      const sustained = await uploadLimiter.limit({ key: `upload:${clientIp}` });
      if (!sustained.success) {
        return jsonError(
          c,
          429,
          'RATE_LIMITED',
          'Upload rate limit reached. Please wait a minute before uploading another image.',
          60,
        );
      }

      // SSD storage guardrail check via PostgreSQL totals
      const totals = await getStorageTotals(pool);
      if (
        totals.totalBytes >= config.maxStorageBytes ||
        totals.activeObjects >= config.maxActiveObjects
      ) {
        return jsonError(
          c,
          503,
          'STORAGE_LIMIT_REACHED',
          'Temporary storage capacity is currently full. Please try again shortly as older images expire.',
          60,
        );
      }

      const contentLengthHeader = c.req.header('Content-Length');
      const rawContentType = c.req.header('Content-Type') ?? '';
      const contentTypeHeader = rawContentType.toLowerCase();
      const isMultipart = contentTypeHeader.startsWith('multipart/form-data');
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
      let rawFilename: string | null = null;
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

      const id = generateSecureId(24);
      const deleteToken = generateDeleteToken(32);
      const deleteTokenHash = await sha256Hex(deleteToken);
      const sha256 = await sha256Hex(validated.bytes);
      const filename = sanitizeDisplayFilename(rawFilename, validated.mimeType);
      const createdAt = new Date();
      const effectiveTtlSeconds = Math.min(accessOptions.ttlHours * 3600, config.ttlSeconds);
      const expiresAt = new Date(createdAt.getTime() + effectiveTtlSeconds * 1000);

      try {
        await store.writeImage(id, validated.bytes);
        await insertImageRecord(pool, {
          id,
          filename,
          mimeType: validated.mimeType,
          sizeBytes: validated.size,
          width: validated.width,
          height: validated.height,
          sha256,
          deleteTokenHash,
          metadataStripped: validated.metadataStripped,
          oneTime: accessOptions.oneTime,
          ttlHours: accessOptions.ttlHours,
          createdAt,
          expiresAt,
        });
      } catch {
        await store.deleteImage(id).catch(() => {});
        return jsonError(
          c,
          503,
          'INTERNAL_ERROR',
          'Temporary image storage is currently unavailable. Please retry.',
        );
      }

      const payload: UploadResponse = {
        id,
        url: `${config.publicBaseUrl}/i/${id}`,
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

      void incrementDailyCounter(pool, 'uploads_count').catch(() => {});
      return c.json(payload, 201);
    } finally {
      activeUploadsGlobal = Math.max(0, activeUploadsGlobal - 1);
      const remaining = (activeUploadsByIp.get(clientIp) ?? 1) - 1;
      if (remaining <= 0) {
        activeUploadsByIp.delete(clientIp);
      } else {
        activeUploadsByIp.set(clientIp, remaining);
      }
    }
    },
  );

  // Delete image endpoint
  app.delete('/api/v1/images/:id', async (c) => {
    const clientIp = getTrustedClientIp(c.req.raw, config.environment);
    const rate = await deleteLimiter.limit({ key: `delete:${clientIp}` });
    if (!rate.success) {
      return jsonError(
        c,
        429,
        'RATE_LIMITED',
        'Too many delete requests. Please wait a moment and try again.',
        60,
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

    const row = await getImageRecord(pool, id);
    if (!row) {
      return jsonError(c, 404, 'NOT_FOUND', 'Image not found or already deleted.');
    }

    const providedHash = await sha256Hex(token);
    if (!constantTimeEqual(providedHash, row.delete_token_hash)) {
      return jsonError(c, 403, 'UNAUTHORIZED', 'Invalid deletion token.');
    }

    await deleteImageRecord(pool, id);
    await store.deleteImage(id);

    const response: DeleteResponse = { deleted: true, id };
    return c.json(response, 200);
  });

  // Abuse report endpoint with streaming 8 KB body limit
  app.post(
    '/api/v1/abuse',
    bodyLimit({
      maxSize: 8192,
      onError: (c) =>
        jsonError(c, 413, 'FILE_TOO_LARGE', 'Abuse report payload is too large.'),
    }),
    async (c) => {
    const clientIp = getTrustedClientIp(c.req.raw, config.environment);
    const rate = await abuseLimiter.limit({ key: `abuse:${clientIp}` });
    if (!rate.success) {
      return jsonError(
        c,
        429,
        'RATE_LIMITED',
        'Too many reports submitted. Please wait a minute before trying again.',
        60,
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

    const candidate = (body ?? {}) as Partial<AbuseReportRequest>;
    const imageId =
      typeof candidate.imageUrlOrId === 'string'
        ? extractReportedImageId(candidate.imageUrlOrId)
        : null;
    if (!imageId) {
      return jsonError(
        c,
        400,
        'INVALID_REQUEST',
        'Could not recognize a valid ClipCLI image URL or identifier.',
      );
    }
    if (
      typeof candidate.reason !== 'string' ||
      !ALLOWED_ABUSE_REASONS.has(candidate.reason as AbuseReportRequest['reason'])
    ) {
      return jsonError(c, 400, 'INVALID_REQUEST', 'Please select a valid report reason.');
    }

    const reportId = generateSecureId(12);
    const reporterHash = await hashForOperationalLog(clientIp, config.abuseLogSalt);
    const details =
      typeof candidate.details === 'string' ? candidate.details.trim().slice(0, 500) : undefined;

    await insertAbuseReport(pool, {
      reportId,
      imageId,
      reason: candidate.reason,
      details,
      reporterHash,
    });

    const response: AbuseReportResponse = {
      received: true,
      reportId,
      message:
        'Thank you. Your report has been recorded for review. Temporary images also expire automatically within 5 hours.',
    };
    return c.json(response, 202);
    },
  );

  // Anonymous daily unique-visit counter (daily-rotated salted hash, zero PII/cookies)
  app.post('/api/v1/visit', async (c) => {
    const clientIp = getTrustedClientIp(c.req.raw, config.environment);
    const ua = (c.req.header('User-Agent') ?? '').slice(0, 120);
    const today = new Date().toISOString().slice(0, 10);
    const visitorHash = await sha256Hex(`${today}:${config.abuseLogSalt}:${clientIp}:${ua}`);
    await recordDailyVisit(pool, visitorHash).catch(() => {});
    return new Response(null, { status: 204 });
  });

  // Direct image retrieval (GET & HEAD)
  const handleDirectImage = async (c: Context) => {
    const isHead = c.req.method.toUpperCase() === 'HEAD';
    const securityHeaders = buildSecurityHeaders('image', true);
    const clientIp = getTrustedClientIp(c.req.raw, config.environment);
    const rate = await downloadLimiter.limit({ key: `download:${clientIp}` });

    if (!rate.success) {
      return new Response('Rate limit exceeded', {
        status: 429,
        headers: {
          ...securityHeaders,
          'Content-Type': 'text/plain; charset=utf-8',
          'Retry-After': '60',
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

    const row = await getImageRecord(pool, id);
    if (!row) {
      return new Response('Image not found', {
        status: 404,
        headers: {
          ...securityHeaders,
          'Content-Type': 'text/plain; charset=utf-8',
        },
      });
    }

    if (Date.now() >= row.expires_at.getTime()) {
      void deleteImageRecord(pool, id)
        .then(() => store.deleteImage(id))
        .catch(() => {});
      return new Response(isHead ? null : 'Image has expired', {
        status: 410,
        headers: {
          ...securityHeaders,
          'Content-Type': 'text/plain; charset=utf-8',
        },
      });
    }

    const safeHeaderFilename = row.filename.replace(/[^A-Za-z0-9._-]/g, '_');

    if (isHead) {
      const exists = await store.exists(id);
      if (!exists) {
        return new Response(null, { status: 404, headers: securityHeaders });
      }
      // HEAD never consumes one-time links
      return new Response(null, {
        status: 200,
        headers: {
          ...securityHeaders,
          'Content-Type': row.mime_type,
          'Content-Length': String(row.size_bytes),
          'Content-Disposition': `inline; filename="${safeHeaderFilename}"`,
          'X-Image-Expires-At': row.expires_at.toISOString(),
          'X-Image-One-Time': row.one_time ? 'true' : 'false',
          'X-Image-Width': String(row.width),
          'X-Image-Height': String(row.height),
        },
      });
    }

    // Protect one-time links from automated link-preview unfurlers (Slack, Discord, WhatsApp, etc.) and browser prefetches
    if (
      row.one_time &&
      (isLinkPreviewBot(c.req.header('User-Agent')) || isPrefetchRequest(c.req.raw))
    ) {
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

    // Read image bytes BEFORE claiming a one-time link so a missing/corrupted disk read never consumes it
    let bytes: Buffer | null;
    try {
      bytes = await store.readImage(id);
    } catch {
      return new Response('Image storage temporarily unavailable', {
        status: 503,
        headers: {
          ...securityHeaders,
          'Content-Type': 'text/plain; charset=utf-8',
        },
      });
    }

    if (!bytes) {
      return new Response('Image not found', {
        status: 404,
        headers: {
          ...securityHeaders,
          'Content-Type': 'text/plain; charset=utf-8',
        },
      });
    }

    // If the client already aborted before retrieval completed, do not consume the one-time link
    if (c.req.raw.signal?.aborted) {
      return new Response(null, { status: 499, headers: securityHeaders });
    }

    if (row.one_time) {
      // Atomic PostgreSQL DELETE ... RETURNING guarantees strictly one concurrent GET wins
      const claimed = await consumeOneTimeImageRecord(pool, id);
      if (!claimed) {
        return new Response('This one-time image link has already been accessed or has expired.', {
          status: 410,
          headers: {
            ...securityHeaders,
            'Content-Type': 'text/plain; charset=utf-8',
          },
        });
      }

      // Immediately delete backing file on SSD after winning the atomic DB claim
      await store.deleteImage(id).catch(() => {});
    }

    void incrementDailyCounter(pool, 'downloads_count').catch(() => {});
    return new Response(new Uint8Array(bytes), {
      status: 200,
      headers: {
        ...securityHeaders,
        'Content-Type': row.mime_type,
        'Content-Length': String(bytes.byteLength),
        'Content-Disposition': `inline; filename="${safeHeaderFilename}"`,
        'X-Image-Expires-At': row.expires_at.toISOString(),
        'X-Image-One-Time': row.one_time ? 'true' : 'false',
        ...(row.one_time ? { 'X-Image-Consumed': 'true' } : {}),
        'X-Image-Width': String(row.width),
        'X-Image-Height': String(row.height),
      },
    });
  };

  app.on('HEAD', '/i/:id', (c) => handleDirectImage(c));
  app.get('/i/:id', (c) => handleDirectImage(c));

  app.all('/i/*', () => {
    return new Response('Image not found', {
      status: 404,
      headers: {
        ...buildSecurityHeaders('image', true),
        'Content-Type': 'text/plain; charset=utf-8',
      },
    });
  });

  app.all('/api/*', (c) => jsonError(c, 404, 'NOT_FOUND', 'API endpoint not found.'));

  // Optional static frontend serving for standalone self-hosted Docker deployments (STATIC_DIR)
  const resolvedStaticRoot = config.staticDir ? path.resolve(config.staticDir) : null;
  app.get('*', async (c) => {
    if (!resolvedStaticRoot) {
      return c.text('Not found', 404);
    }

    const reqPath = c.req.path === '/' ? '/index.html' : c.req.path;
    const candidates = reqPath.endsWith('.html')
      ? [reqPath]
      : [reqPath, `${reqPath}.html`, '/index.html'];

    for (const rel of candidates) {
      const safeRel = rel.replace(/^\/+/, '');
      const fullPath = path.resolve(resolvedStaticRoot, safeRel);
      if (fullPath !== resolvedStaticRoot && !fullPath.startsWith(`${resolvedStaticRoot}${path.sep}`)) {
        continue;
      }
      try {
        const stat = await fs.stat(fullPath);
        if (!stat.isFile()) continue;
        const body = await fs.readFile(fullPath);
        const ext = path.extname(fullPath).toLowerCase();
        const contentType = STATIC_MIME_MAP[ext] ?? 'application/octet-stream';
        const isHttps = new URL(c.req.url).protocol === 'https:';
        const headers: Record<string, string> = {
          'Content-Type': contentType,
          'Content-Length': String(body.byteLength),
          ...(ext === '.html' ? buildSecurityHeaders('html', isHttps) : {}),
          'Cache-Control': reqPath.startsWith('/assets/')
            ? 'public, max-age=31536000, immutable'
            : ext === '.html'
              ? 'public, max-age=300'
              : 'public, max-age=86400',
        };
        return new Response(new Uint8Array(body), { status: 200, headers });
      } catch {
        // Try next candidate
      }
    }

    return c.text('Not found', 404);
  });

  app.all('*', (c) => c.text('Not found', 404));

  return { app, runCleanup };
}

async function main() {
  const config = loadConfig();
  const pool = createDbPool(config.databaseUrl);
  const store = new DiskImageStore(config.storageDir);

  await store.ensureDirectory();
  await initDatabaseSchema(pool);

  const { app, runCleanup } = createOriginApp(config, { pool, store });

  const logCleanup = async () => {
    try {
      const stats = await runCleanup();
      console.log(
        JSON.stringify({
          event: 'scheduled_cleanup',
          ...stats,
          timestamp: new Date().toISOString(),
        }),
      );
    } catch (err) {
      console.error(
        JSON.stringify({
          event: 'scheduled_cleanup_error',
          message: err instanceof Error ? err.message : 'unknown error',
          timestamp: new Date().toISOString(),
        }),
      );
    }
  };

  await logCleanup();
  const cleanupTimer = setInterval(() => {
    void logCleanup();
  }, 5 * 60 * 1000);

  const server = serve({
    fetch: app.fetch,
    hostname: config.host,
    port: config.port,
  }) as unknown as HttpServer;

  // Enforce strict HTTP timeouts to resist slow-loris attacks
  if (typeof server.requestTimeout === 'number') {
    server.requestTimeout = 30_000;
  }
  if (typeof server.headersTimeout === 'number') {
    server.headersTimeout = 10_000;
  }

  console.log(
    JSON.stringify({
      event: 'server_started',
      host: config.host,
      port: config.port,
      ttlSeconds: config.ttlSeconds,
      storageDir: config.storageDir,
      publicBaseUrl: config.publicBaseUrl,
    }),
  );

  const shutdown = () => {
    clearInterval(cleanupTimer);
    server.close(() => {
      void pool.end().finally(() => process.exit(0));
    });
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

// Start HTTP server only when executed as entry module (not when imported by Vitest)
const isDirectRun =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  (process.argv[1].endsWith('index.mjs') || process.argv[1].endsWith('server/src/index.ts'));

if (isDirectRun) {
  main().catch((err) => {
    console.error('Fatal ClipCLI server startup error:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
