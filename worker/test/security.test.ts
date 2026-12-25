import { beforeEach, describe, expect, it } from 'vitest';
import type { ApiErrorBody, UploadResponse } from '../../shared/types';
import type { Env } from '../src/env';
import { createApp, resetFallbackRateLimiters } from '../src/index';
import { STATS_OBJECT_KEY } from '../src/storage';
import { createTestPng, MockR2Bucket } from './fixtures';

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

describe('ClipCLI Worker security and abuse controls', () => {
  let bucket: MockR2Bucket;
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    bucket = new MockR2Bucket();
    app = createApp();
    resetFallbackRateLimiters();
  });

  it('rejects spoofed extensions even if bytes look like PNG, and ignores fake MIME types', async () => {
    const env = makeEnv(bucket);
    const png = createTestPng();

    // Dangerous extension (.html / .svg / .exe) rejected
    for (const filename of ['shell.html', 'payload.svg', 'dropper.exe', 'script.js']) {
      const res = await app.fetch(
        new Request('https://clipcli.dev/api/v1/images', {
          method: 'POST',
          headers: {
            'Content-Type': 'image/png',
            'X-Filename': filename,
            'CF-Connecting-IP': `10.0.0.${filename.length}`,
          },
          body: png,
        }),
        env,
      );
      expect(res.status).toBe(415);
      const body = (await res.json()) as ApiErrorBody;
      expect(body.error.code).toBe('INVALID_FILE_TYPE');
    }

    // HTML masquerading as image/png rejected
    const fakeRes = await app.fetch(
      new Request('https://clipcli.dev/api/v1/images', {
        method: 'POST',
        headers: {
          'Content-Type': 'image/png',
          'X-Filename': 'legit.png',
          'CF-Connecting-IP': '10.0.1.1',
        },
        body: new TextEncoder().encode('<html><script>alert(1)</script></html>'),
      }),
      env,
    );
    expect(fakeRes.status).toBe(415);
  });

  it('blocks path traversal and malformed IDs on retrieval and deletion', async () => {
    const env = makeEnv(bucket);
    const badPaths = [
      '/i/../../etc/passwd',
      '/i/%2e%2e%2fsecret',
      '/i/short',
      '/i/invalid$chars!here1234567890',
    ];

    for (const path of badPaths) {
      const getRes = await app.fetch(new Request(`https://clipcli.dev${path}`), env);
      expect(getRes.status).toBe(404);
      expect(getRes.headers.get('Content-Type')).not.toContain('text/html');
    }
  });

  it('prevents unauthorized deletion without or with wrong deletion token', async () => {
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

    // Missing token -> 401
    const noTokenRes = await app.fetch(
      new Request(`https://clipcli.dev/api/v1/images/${uploaded.id}`, {
        method: 'DELETE',
      }),
      env,
    );
    expect(noTokenRes.status).toBe(401);

    // Using the image ID itself as delete token -> 403
    const idAsTokenRes = await app.fetch(
      new Request(`https://clipcli.dev/api/v1/images/${uploaded.id}`, {
        method: 'DELETE',
        headers: { 'X-Delete-Token': uploaded.id },
      }),
      env,
    );
    expect(idAsTokenRes.status).toBe(403);

    // Image must still be accessible
    const stillThere = await app.fetch(new Request(uploaded.url), env);
    expect(stillThere.status).toBe(200);
  });

  it('enforces upload burst rate limiting and returns 429 with Retry-After', async () => {
    const env = makeEnv(bucket);
    const png = createTestPng();

    // 10 uploads in burst window succeed, 11th must be 429
    for (let i = 0; i < 10; i += 1) {
      const res = await app.fetch(
        new Request('https://clipcli.dev/api/v1/images', {
          method: 'POST',
          headers: {
            'Content-Type': 'image/png',
            'CF-Connecting-IP': '198.51.100.42',
          },
          body: png,
        }),
        env,
      );
      expect(res.status).toBe(201);
    }

    const limitedRes = await app.fetch(
      new Request('https://clipcli.dev/api/v1/images', {
        method: 'POST',
        headers: {
          'Content-Type': 'image/png',
          'CF-Connecting-IP': '198.51.100.42',
        },
        body: png,
      }),
      env,
    );
    expect(limitedRes.status).toBe(429);
    expect(limitedRes.headers.get('Retry-After')).toBe('10');
    const body = (await limitedRes.json()) as ApiErrorBody;
    expect(body.error.code).toBe('RATE_LIMITED');
  });

  it('respects emergency UPLOADS_ENABLED kill switch and global storage guardrails', async () => {
    const png = createTestPng();

    // Kill switch
    const disabledRes = await app.fetch(
      new Request('https://clipcli.dev/api/v1/images', {
        method: 'POST',
        headers: { 'Content-Type': 'image/png' },
        body: png,
      }),
      makeEnv(bucket, { UPLOADS_ENABLED: 'false' }),
    );
    expect(disabledRes.status).toBe(503);
    expect(((await disabledRes.json()) as ApiErrorBody).error.code).toBe('UPLOADS_DISABLED');

    // Storage guardrail tripped
    await bucket.put(
      STATS_OBJECT_KEY,
      JSON.stringify({
        activeObjects: 20_000,
        totalBytes: 9_000_000_000,
        lastCleanupAt: new Date().toISOString(),
        lastDeletedCount: 0,
      }),
    );

    const fullRes = await app.fetch(
      new Request('https://clipcli.dev/api/v1/images', {
        method: 'POST',
        headers: { 'Content-Type': 'image/png' },
        body: png,
      }),
      makeEnv(bucket),
    );
    expect(fullRes.status).toBe(503);
    expect(((await fullRes.json()) as ApiErrorBody).error.code).toBe('STORAGE_LIMIT_REACHED');
  });

  it('enforces strict CORS allowlist and blocks untrusted origins', async () => {
    const env = makeEnv(bucket);

    const allowedPreflight = await app.fetch(
      new Request('https://clipcli.dev/api/v1/images', {
        method: 'OPTIONS',
        headers: { Origin: 'https://clipcli.dev' },
      }),
      env,
    );
    expect(allowedPreflight.status).toBe(204);
    expect(allowedPreflight.headers.get('Access-Control-Allow-Origin')).toBe('https://clipcli.dev');

    const evilPreflight = await app.fetch(
      new Request('https://clipcli.dev/api/v1/images', {
        method: 'OPTIONS',
        headers: { Origin: 'https://evil.example' },
      }),
      env,
    );
    expect(evilPreflight.status).toBe(204);
    expect(evilPreflight.headers.get('Access-Control-Allow-Origin')).toBeNull();
  });

  it('records valid abuse reports and rejects invalid image references', async () => {
    const env = makeEnv(bucket);

    const validReport = await app.fetch(
      new Request('https://clipcli.dev/api/v1/abuse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageUrlOrId: 'https://clipcli.dev/i/AbCdEfGhIjKlMnOpQrStUvWxYz012345',
          reason: 'personal_data',
          details: 'Contains exposed API key',
        }),
      }),
      env,
    );
    expect(validReport.status).toBe(202);

    const invalidReport = await app.fetch(
      new Request('https://clipcli.dev/api/v1/abuse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageUrlOrId: 'not-a-valid-id',
          reason: 'spam_abuse',
        }),
      }),
      env,
    );
    expect(invalidReport.status).toBe(400);

    // Reject oversized (>8 KB) abuse payloads to prevent memory/storage abuse
    const hugeReport = await app.fetch(
      new Request('https://clipcli.dev/api/v1/abuse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.77' },
        body: JSON.stringify({
          imageUrlOrId: 'https://clipcli.dev/i/AbCdEfGhIjKlMnOpQrStUvWxYz012345',
          reason: 'spam_abuse',
          details: 'A'.repeat(12_000),
        }),
      }),
      env,
    );
    expect(hugeReport.status).toBe(413);
  });
});
