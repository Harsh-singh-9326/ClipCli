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
    IMAGE_TTL_SECONDS: '3600',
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
    expect(uploaded.deleteToken.length).toBeGreaterThanOrEqual(32);

    // Direct GET returns raw image bytes (not HTML) and strict security/no-cache headers
    const getRes = await app.fetch(new Request(uploaded.url), env);
    expect(getRes.status).toBe(200);
    expect(getRes.headers.get('Content-Type')).toBe('image/png');
    expect(getRes.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(getRes.headers.get('X-Robots-Tag')).toContain('noindex');
    expect(getRes.headers.get('Cache-Control')).toContain('no-store');
    expect(getRes.headers.get('Content-Security-Policy')).toContain('sandbox');
    expect(getRes.headers.get('X-Image-Width')).toBe('320');
    expect(getRes.headers.get('X-Image-Height')).toBe('180');

    const downloaded = new Uint8Array(await getRes.arrayBuffer());
    expect(downloaded.byteLength).toBe(uploaded.size);
    // Verify PNG signature on returned bytes
    expect(downloaded[0]).toBe(0x89);
    expect(downloaded[1]).toBe(0x50);

    // HEAD returns metadata without body
    const headRes = await app.fetch(new Request(uploaded.url, { method: 'HEAD' }), env);
    expect(headRes.status).toBe(200);
    expect(headRes.headers.get('Content-Type')).toBe('image/png');
    expect(headRes.headers.get('Content-Length')).toBe(String(uploaded.size));
    expect((await headRes.arrayBuffer()).byteLength).toBe(0);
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
});
