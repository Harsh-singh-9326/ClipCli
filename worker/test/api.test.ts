import { beforeEach, describe, expect, it } from 'vitest';
import type { DeleteResponse, HealthResponse, UploadResponse } from '../../shared/types';
import type { Env } from '../src/env';
import { createApp, resetFallbackRateLimiters } from '../src/index';
import { cleanupExpiredImages, imageObjectKey } from '../src/storage';
import { createTestJpeg, createTestPng, createTestWebp, MockR2Bucket } from './fixtures';

function makeEnv(bucket: MockR2Bucket, overrides?: Partial<Env>): Env {
  return {
    IMAGES_BUCKET: bucket as unknown as R2Bucket,
    ENVIRONMENT: 'test',
    UPLOADS_ENABLED: 'true',
    IMAGE_TTL_SECONDS: '18000',
    MAX_FILE_BYTES: String(10 * 1024 * 1024),
    MAX_STORAGE_BYTES: String(5 * 1024 * 1024 * 1024),
    MAX_ACTIVE_OBJECTS: '10000',
    ALLOWED_ORIGINS: 'https://clipcli.dev',
    ...overrides,
  };
}

describe('ClipCLI Worker API functional suite', () => {
  let bucket: MockR2Bucket;
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    bucket = new MockR2Bucket();
    app = createApp();
    resetFallbackRateLimiters();
  });

  it('serves health check without leaking secrets', async () => {
    const res = await app.fetch(
      new Request('https://clipcli.dev/api/v1/health'),
      makeEnv(bucket, { ABUSE_LOG_SALT: 'super-secret-salt' }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as HealthResponse;
    expect(body.status).toBe('ok');
    expect(body.service).toBe('clipcli');
    expect(body.uploadsEnabled).toBe(true);
    expect(JSON.stringify(body)).not.toContain('super-secret-salt');
  });

  it('uploads raw binary PNG, retrieves exact bytes via GET and metadata via HEAD', async () => {
    const env = makeEnv(bucket);
    const png = createTestPng({ width: 320, height: 180, includeTextChunk: true });

    const uploadRes = await app.fetch(
      new Request('https://clipcli.dev/api/v1/images', {
        method: 'POST',
        headers: {
          'Content-Type': 'image/png',
          'X-Filename': 'error-screenshot.png',
        },
        body: png,
      }),
      env,
    );

    expect(uploadRes.status).toBe(201);
    const uploaded = (await uploadRes.json()) as UploadResponse;
    expect(uploaded.id).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(uploaded.url).toBe(`https://clipcli.dev/i/${uploaded.id}`);
    expect(uploaded.mimeType).toBe('image/png');
    expect(uploaded.width).toBe(320);
    expect(uploaded.height).toBe(180);
    expect(uploaded.filename).toBe('error-screenshot.png');
    expect(uploaded.metadataStripped).toBe(true);
    expect(uploaded.oneTime).toBe(true);
    expect(uploaded.ttlHours).toBe(5);
    expect(uploaded.deleteToken.length).toBeGreaterThanOrEqual(32);

    // HEAD returns metadata without body AND does NOT consume a one-time link
    const headRes1 = await app.fetch(new Request(uploaded.url, { method: 'HEAD' }), env);
    expect(headRes1.status).toBe(200);
    expect(headRes1.headers.get('Content-Type')).toBe('image/png');
    expect(headRes1.headers.get('Content-Length')).toBe(String(uploaded.size));
    expect(headRes1.headers.get('X-Image-One-Time')).toBe('true');
    expect(headRes1.headers.get('CDN-Cache-Control')).toBe('no-store');
    expect((await headRes1.arrayBuffer()).byteLength).toBe(0);

    const headRes2 = await app.fetch(new Request(uploaded.url, { method: 'HEAD' }), env);
    expect(headRes2.status).toBe(200);

    // Direct GET returns raw image bytes (not HTML), strict no-cache headers, and consumes the one-time link
    const getRes = await app.fetch(new Request(uploaded.url), env);
    expect(getRes.status).toBe(200);
    expect(getRes.headers.get('Content-Type')).toBe('image/png');
    expect(getRes.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(getRes.headers.get('X-Robots-Tag')).toContain('noindex');
    expect(getRes.headers.get('Cache-Control')).toContain('no-store');
    expect(getRes.headers.get('CDN-Cache-Control')).toBe('no-store');
    expect(getRes.headers.get('Pragma')).toBe('no-cache');
    expect(getRes.headers.get('Expires')).toBe('0');
    expect(getRes.headers.get('Content-Security-Policy')).toContain('sandbox');
    expect(getRes.headers.get('X-Image-One-Time')).toBe('true');
    expect(getRes.headers.get('X-Image-Consumed')).toBe('true');
    expect(getRes.headers.get('X-Image-Width')).toBe('320');
    expect(getRes.headers.get('X-Image-Height')).toBe('180');

    const downloaded = new Uint8Array(await getRes.arrayBuffer());
    expect(downloaded.byteLength).toBe(uploaded.size);
    // Verify PNG signature on returned bytes
    expect(downloaded[0]).toBe(0x89);
    expect(downloaded[1]).toBe(0x50);

    // Second GET must fail because the one-time link was consumed and deleted from R2
    const secondGet = await app.fetch(new Request(uploaded.url), env);
    expect([404, 410]).toContain(secondGet.status);
    expect(bucket.store.has(imageObjectKey(uploaded.id))).toBe(false);
  });

  it('safely handles concurrent GETs on a one-time link so strictly one succeeds and aborted requests do not consume it', async () => {
    const env = makeEnv(bucket);
    const png = createTestPng({ width: 100, height: 100 });

    const uploadRes = await app.fetch(
      new Request('https://clipcli.dev/api/v1/images', {
        method: 'POST',
        headers: { 'Content-Type': 'image/png' },
        body: png,
      }),
      env,
    );
    const uploaded = (await uploadRes.json()) as UploadResponse;

    // Pre-aborted GET request must not consume the link
    const abortCtrl = new AbortController();
    abortCtrl.abort();
    const abortedRes = await app.fetch(
      new Request(uploaded.url, { signal: abortCtrl.signal }),
      env,
    );
    expect(abortedRes.status).toBe(499);
    expect(bucket.store.has(imageObjectKey(uploaded.id))).toBe(true);

    // Chat link-preview unfurlers & browser prefetches must be blocked (403) without consuming the link
    const slackPreview = await app.fetch(
      new Request(uploaded.url, {
        headers: { 'User-Agent': 'Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)' },
      }),
      env,
    );
    expect(slackPreview.status).toBe(403);
    expect(slackPreview.headers.get('X-ClipCLI-Preview-Blocked')).toBe('true');

    const prefetchRes = await app.fetch(
      new Request(uploaded.url, {
        headers: { 'User-Agent': 'Mozilla/5.0', 'Sec-Purpose': 'prefetch' },
      }),
      env,
    );
    expect(prefetchRes.status).toBe(403);
    expect(bucket.store.has(imageObjectKey(uploaded.id))).toBe(true);

    // 5 concurrent GET requests: strictly ONE gets 200, others get 404/410
    const responses = await Promise.all(
      Array.from({ length: 5 }, () => app.fetch(new Request(uploaded.url), env)),
    );
    const statuses = responses.map((r) => r.status);
    expect(statuses.filter((s) => s === 200)).toHaveLength(1);
    expect(statuses.filter((s) => s === 404 || s === 410)).toHaveLength(4);
    expect(bucket.store.has(imageObjectKey(uploaded.id))).toBe(false);
  });

  it('supports custom expiration mode (1h-5h) with repeated downloads and rejects invalid TTL values', async () => {
    const env = makeEnv(bucket);
    const png = createTestPng();

    // Invalid TTL rejected with 400
    for (const badTtl of ['0', '6', '24', 'abc']) {
      const badRes = await app.fetch(
        new Request('https://clipcli.dev/api/v1/images', {
          method: 'POST',
          headers: {
            'Content-Type': 'image/png',
            'X-One-Time': 'false',
            'X-TTL-Hours': badTtl,
          },
          body: png,
        }),
        env,
      );
      expect(badRes.status).toBe(400);
    }

    // Valid custom 2-hour timed link allows multiple downloads
    const uploadRes = await app.fetch(
      new Request('https://clipcli.dev/api/v1/images', {
        method: 'POST',
        headers: {
          'Content-Type': 'image/png',
          'X-One-Time': 'false',
          'X-TTL-Hours': '2',
        },
        body: png,
      }),
      env,
    );
    expect(uploadRes.status).toBe(201);
    const uploaded = (await uploadRes.json()) as UploadResponse;
    expect(uploaded.oneTime).toBe(false);
    expect(uploaded.ttlHours).toBe(2);

    const ttlMs = Date.parse(uploaded.expiresAt) - Date.parse(uploaded.createdAt);
    expect(ttlMs).toBe(2 * 3600 * 1000);

    const get1 = await app.fetch(new Request(uploaded.url), env);
    const get2 = await app.fetch(new Request(uploaded.url), env);
    expect(get1.status).toBe(200);
    expect(get2.status).toBe(200);
    expect(get1.headers.get('X-Image-One-Time')).toBe('false');
  });

  it('supports multipart/form-data upload and generates unique IDs for duplicate filenames', async () => {
    const env = makeEnv(bucket);
    const jpeg = createTestJpeg({ width: 400, height: 300 });
    const webp = createTestWebp({ width: 120, height: 90 });

    const form1 = new FormData();
    form1.append('file', new File([jpeg], 'screenshot.jpg', { type: 'image/jpeg' }));
    const res1 = await app.fetch(
      new Request('https://clipcli.dev/api/v1/images', { method: 'POST', body: form1 }),
      env,
    );
    expect(res1.status).toBe(201);
    const body1 = (await res1.json()) as UploadResponse;

    const form2 = new FormData();
    form2.append('file', new File([webp], 'screenshot.webp', { type: 'image/webp' }));
    const res2 = await app.fetch(
      new Request('https://clipcli.dev/api/v1/images', { method: 'POST', body: form2 }),
      env,
    );
    expect(res2.status).toBe(201);
    const body2 = (await res2.json()) as UploadResponse;

    expect(body1.id).not.toBe(body2.id);
    expect(body1.mimeType).toBe('image/jpeg');
    expect(body2.mimeType).toBe('image/webp');
  });

  it('deletes image with valid delete token and revokes access immediately', async () => {
    const env = makeEnv(bucket);
    const png = createTestPng();

    const uploadRes = await app.fetch(
      new Request('https://clipcli.dev/api/v1/images', {
        method: 'POST',
        headers: { 'Content-Type': 'image/png' },
        body: png,
      }),
      env,
    );
    const uploaded = (await uploadRes.json()) as UploadResponse;

    const delRes = await app.fetch(
      new Request(`https://clipcli.dev/api/v1/images/${uploaded.id}`, {
        method: 'DELETE',
        headers: { 'X-Delete-Token': uploaded.deleteToken },
      }),
      env,
    );
    expect(delRes.status).toBe(200);
    const delBody = (await delRes.json()) as DeleteResponse;
    expect(delBody).toEqual({ deleted: true, id: uploaded.id });

    // Immediate revocation
    const afterGet = await app.fetch(new Request(uploaded.url), env);
    expect(afterGet.status).toBe(404);
  });

  it('immediately blocks expired images even before scheduled cleanup runs', async () => {
    const env = makeEnv(bucket);
    const png = createTestPng();

    const uploadRes = await app.fetch(
      new Request('https://clipcli.dev/api/v1/images', {
        method: 'POST',
        headers: { 'Content-Type': 'image/png' },
        body: png,
      }),
      env,
    );
    const uploaded = (await uploadRes.json()) as UploadResponse;

    // Force object's expiresAtMs into the past
    const key = imageObjectKey(uploaded.id);
    const stored = bucket.store.get(key)!;
    stored.customMetadata = {
      ...stored.customMetadata,
      expiresAtMs: String(Date.now() - 10_000),
      expiresAt: new Date(Date.now() - 10_000).toISOString(),
    };

    const getRes = await app.fetch(new Request(uploaded.url), env);
    expect(getRes.status).toBe(410);
    expect(getRes.headers.get('Cache-Control')).toContain('no-store');
    // Lazy deletion removes it from R2
    expect(bucket.store.has(key)).toBe(false);
  });

  it('scheduled cleanup removes expired objects idempotently and updates stats', async () => {
    const env = makeEnv(bucket);
    const png = createTestPng();

    const upload1 = (await (
      await app.fetch(
        new Request('https://clipcli.dev/api/v1/images', {
          method: 'POST',
          headers: { 'Content-Type': 'image/png' },
          body: png,
        }),
        env,
      )
    ).json()) as UploadResponse;

    const upload2 = (await (
      await app.fetch(
        new Request('https://clipcli.dev/api/v1/images', {
          method: 'POST',
          headers: { 'Content-Type': 'image/png' },
          body: png,
        }),
        env,
      )
    ).json()) as UploadResponse;

    // Expire upload1, keep upload2 active
    const entry1 = bucket.store.get(imageObjectKey(upload1.id))!;
    entry1.customMetadata = {
      ...entry1.customMetadata,
      expiresAtMs: String(Date.now() - 5000),
    };

    const stats1 = await cleanupExpiredImages(env.IMAGES_BUCKET, 3600);
    expect(stats1.lastDeletedCount).toBe(1);
    expect(stats1.activeObjects).toBe(1);
    expect(bucket.store.has(imageObjectKey(upload1.id))).toBe(false);
    expect(bucket.store.has(imageObjectKey(upload2.id))).toBe(true);

    // Running cleanup a second time is idempotent
    const stats2 = await cleanupExpiredImages(env.IMAGES_BUCKET, 3600);
    expect(stats2.lastDeletedCount).toBe(0);
    expect(stats2.activeObjects).toBe(1);
  });

  it('rejects oversized streamed multipart uploads without Content-Length early', async () => {
    const env = makeEnv(bucket, { MAX_FILE_BYTES: '1024' });
    const boundary = '----ClipCLIWorkerBoundary';
    let chunksPulled = 0;

    const oversizedStream = new ReadableStream<Uint8Array>({
      pull(controller) {
        chunksPulled += 1;
        if (chunksPulled === 1) {
          controller.enqueue(
            new TextEncoder().encode(
              `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="big.png"\r\nContent-Type: image/png\r\n\r\n`,
            ),
          );
          return;
        }
        if (chunksPulled <= 100) {
          controller.enqueue(new Uint8Array(32 * 1024));
        } else {
          controller.close();
        }
      },
    });

    const res = await app.fetch(
      new Request('https://clipcli.dev/api/v1/images', {
        method: 'POST',
        headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` },
        body: oversizedStream,
        duplex: 'half',
      } as RequestInit),
      env,
    );

    expect(res.status).toBe(413);
    expect(chunksPulled).toBeLessThan(10);
  });
});
