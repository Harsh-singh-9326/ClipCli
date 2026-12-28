import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Pool } from 'pg';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestPng } from '../../shared/test-images';
import type { UploadResponse } from '../../shared/types';
import { DiskImageStore } from '../src/disk-storage';
import { createOriginApp, type ServerConfig } from '../src/index';

interface StoredRow {
  id: string;
  filename: string;
  mime_type: string;
  size_bytes: number;
  width: number;
  height: number;
  sha256: string;
  delete_token_hash: string;
  metadata_stripped: boolean;
  one_time: boolean;
  ttl_hours: number;
  created_at: Date;
  expires_at: Date;
}

class InMemoryPgPool {
  readonly rows = new Map<string, StoredRow>();
  readonly abuseReports: unknown[] = [];
  failNextInsert = false;

  async query(sql: string, params: unknown[] = []) {
    const normalized = sql.replace(/\s+/g, ' ').trim();

    if (normalized === 'SELECT 1') {
      return { rows: [{ '?column?': 1 }], rowCount: 1 };
    }

    if (normalized.startsWith('INSERT INTO images')) {
      if (this.failNextInsert) {
        this.failNextInsert = false;
        throw new Error('Simulated DB write failure');
      }
      const row: StoredRow = {
        id: params[0] as string,
        filename: params[1] as string,
        mime_type: params[2] as string,
        size_bytes: params[3] as number,
        width: params[4] as number,
        height: params[5] as number,
        sha256: params[6] as string,
        delete_token_hash: params[7] as string,
        metadata_stripped: params[8] as boolean,
        one_time: params[9] as boolean,
        ttl_hours: params[10] as number,
        created_at: params[11] as Date,
        expires_at: params[12] as Date,
      };
      this.rows.set(row.id, row);
      return { rows: [], rowCount: 1 };
    }

    if (normalized.startsWith('SELECT id, filename')) {
      const id = params[0] as string;
      const row = this.rows.get(id);
      return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
    }

    if (normalized.startsWith('DELETE FROM images WHERE id = $1 AND one_time = TRUE')) {
      const id = params[0] as string;
      const row = this.rows.get(id);
      if (!row || !row.one_time || row.expires_at.getTime() <= Date.now()) {
        return { rows: [], rowCount: 0 };
      }
      this.rows.delete(id);
      return { rows: [row], rowCount: 1 };
    }

    if (normalized.startsWith('DELETE FROM images WHERE id = $1')) {
      const id = params[0] as string;
      const existed = this.rows.delete(id);
      return { rows: [], rowCount: existed ? 1 : 0 };
    }

    if (normalized.startsWith('DELETE FROM images WHERE expires_at <= NOW()')) {
      const now = Date.now();
      const expired: { id: string }[] = [];
      for (const [id, row] of this.rows) {
        if (row.expires_at.getTime() <= now) {
          this.rows.delete(id);
          expired.push({ id });
        }
      }
      return { rows: expired, rowCount: expired.length };
    }

    if (normalized.startsWith('SELECT id FROM images WHERE expires_at > NOW()')) {
      const now = Date.now();
      const active = Array.from(this.rows.values())
        .filter((r) => r.expires_at.getTime() > now)
        .map((r) => ({ id: r.id }));
      return { rows: active, rowCount: active.length };
    }

    if (normalized.startsWith('SELECT COUNT(*)::text AS active_objects')) {
      const now = Date.now();
      let count = 0;
      let total = 0;
      for (const r of this.rows.values()) {
        if (r.expires_at.getTime() > now) {
          count += 1;
          total += r.size_bytes;
        }
      }
      return {
        rows: [{ active_objects: String(count), total_bytes: String(total) }],
        rowCount: 1,
      };
    }

    if (normalized.startsWith('INSERT INTO abuse_reports')) {
      this.abuseReports.push(params);
      return { rows: [], rowCount: 1 };
    }

    if (
      normalized.startsWith('INSERT INTO daily_visits') ||
      normalized.startsWith('INSERT INTO daily_stats')
    ) {
      return { rows: [], rowCount: 1 };
    }

    if (normalized.includes('FROM daily_stats')) {
      return { rows: [], rowCount: 0 };
    }

    throw new Error(`Unhandled mock SQL: ${normalized}`);
  }
}

const TEST_SECRET = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

describe('ClipCLI Origin Server (PostgreSQL + SSD) security, expiration & recovery', () => {
  let tmpDir: string;
  let pool: InMemoryPgPool;
  let store: DiskImageStore;

  const makeConfig = (overrides?: Partial<ServerConfig>): ServerConfig => ({
    host: '127.0.0.1',
    port: 8788,
    environment: 'production',
    databaseUrl: 'postgres://mock',
    storageDir: tmpDir,
    originSecret: TEST_SECRET,
    publicBaseUrl: 'https://clipcli.pages.dev',
    allowedOrigins: ['https://clipcli.pages.dev'],
    uploadsEnabled: true,
    ttlSeconds: 18000,
    maxFileBytes: 10 * 1024 * 1024,
    maxStorageBytes: 5 * 1024 * 1024 * 1024,
    maxActiveObjects: 10_000,
    maxConcurrentUploadsPerIp: 3,
    maxConcurrentUploadsGlobal: 20,
    abuseLogSalt: 'test-salt',
    ...overrides,
  });

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'clipcli-origin-test-'));
    pool = new InMemoryPgPool();
    store = new DiskImageStore(tmpDir);
    await store.ensureDirectory();
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('rejects requests without valid X-ClipCLI-Origin-Secret', async () => {
    const { app } = createOriginApp(makeConfig(), {
      pool: pool as unknown as Pool,
      store,
    });

    const missing = await app.fetch(new Request('https://origin.local/api/v1/health'));
    expect(missing.status).toBe(403);

    const wrong = await app.fetch(
      new Request('https://origin.local/api/v1/health', {
        headers: { 'X-ClipCLI-Origin-Secret': 'wrong-secret' },
      }),
    );
    expect(wrong.status).toBe(403);

    const ok = await app.fetch(
      new Request('https://origin.local/api/v1/health', {
        headers: { 'X-ClipCLI-Origin-Secret': TEST_SECRET },
      }),
    );
    expect(ok.status).toBe(200);
  });

  it('ignores untrusted X-Forwarded-For spoofing in production rate limiting', async () => {
    const { app } = createOriginApp(makeConfig(), {
      pool: pool as unknown as Pool,
      store,
    });
    const png = createTestPng();

    // Attacker sends rotating X-Forwarded-For values while CF-Connecting-IP is absent -> falls back to single key and trips 10/10s burst limit
    for (let i = 0; i < 10; i += 1) {
      const res = await app.fetch(
        new Request('https://origin.local/api/v1/images', {
          method: 'POST',
          headers: {
            'X-ClipCLI-Origin-Secret': TEST_SECRET,
            'Content-Type': 'image/png',
            'X-Forwarded-For': `203.0.113.${i + 1}`,
          },
          body: png,
        }),
      );
      expect(res.status).toBe(201);
    }

    const blocked = await app.fetch(
      new Request('https://origin.local/api/v1/images', {
        method: 'POST',
        headers: {
          'X-ClipCLI-Origin-Secret': TEST_SECRET,
          'Content-Type': 'image/png',
          'X-Forwarded-For': '203.0.113.99',
        },
        body: png,
      }),
    );
    expect(blocked.status).toBe(429);
  });

  it('enforces short-lived TTL expiration immediately and cleans up orphaned files', async () => {
    const { app, runCleanup } = createOriginApp(makeConfig({ ttlSeconds: 1 }), {
      pool: pool as unknown as Pool,
      store,
    });
    const png = createTestPng();

    const upRes = await app.fetch(
      new Request('https://origin.local/api/v1/images', {
        method: 'POST',
        headers: {
          'X-ClipCLI-Origin-Secret': TEST_SECRET,
          'X-ClipCLI-Client-IP': '198.51.100.10',
          'Content-Type': 'image/png',
        },
        body: png,
      }),
    );
    expect(upRes.status).toBe(201);
    const uploaded = (await upRes.json()) as UploadResponse;

    // Create an orphaned file on disk that has no DB row
    const orphanId = 'OrphanFileId0123456789abcdefghij';
    await fs.writeFile(path.join(tmpDir, orphanId), png);

    // Wait past 1-second TTL
    await new Promise((r) => setTimeout(r, 1100));

    // Immediate expiration enforcement -> 410 Gone
    const expiredGet = await app.fetch(
      new Request(`https://origin.local/i/${uploaded.id}`, {
        headers: { 'X-ClipCLI-Origin-Secret': TEST_SECRET },
      }),
    );
    expect(expiredGet.status).toBe(410);

    // Cleanup sweeps orphan file and is idempotent
    const stats1 = await runCleanup();
    expect(stats1.orphansRemoved).toBeGreaterThanOrEqual(1);
    await expect(fs.access(path.join(tmpDir, orphanId))).rejects.toThrow();

    const stats2 = await runCleanup();
    expect(stats2.expiredDeleted).toBe(0);
    expect(stats2.orphansRemoved).toBe(0);
  });

  it('rolls back SSD file cleanly when DB metadata insert fails (no orphan leak)', async () => {
    const { app } = createOriginApp(makeConfig(), {
      pool: pool as unknown as Pool,
      store,
    });
    pool.failNextInsert = true;

    const res = await app.fetch(
      new Request('https://origin.local/api/v1/images', {
        method: 'POST',
        headers: {
          'X-ClipCLI-Origin-Secret': TEST_SECRET,
          'Content-Type': 'image/png',
        },
        body: createTestPng(),
      }),
    );
    expect(res.status).toBe(503);

    const remainingFiles = await fs.readdir(tmpDir);
    expect(remainingFiles).toHaveLength(0);
  });

  it('handles simultaneous concurrent retrieval and deletion safely and rejects >8KB abuse payloads', async () => {
    const { app } = createOriginApp(makeConfig(), {
      pool: pool as unknown as Pool,
      store,
    });

    const upRes = await app.fetch(
      new Request('https://origin.local/api/v1/images', {
        method: 'POST',
        headers: {
          'X-ClipCLI-Origin-Secret': TEST_SECRET,
          'Content-Type': 'image/png',
        },
        body: createTestPng(),
      }),
    );
    const uploaded = (await upRes.json()) as UploadResponse;

    // Concurrent GETs and DELETE must never throw 500
    const results = await Promise.all([
      app.fetch(
        new Request(`https://origin.local/i/${uploaded.id}`, {
          headers: { 'X-ClipCLI-Origin-Secret': TEST_SECRET },
        }),
      ),
      app.fetch(
        new Request(`https://origin.local/api/v1/images/${uploaded.id}`, {
          method: 'DELETE',
          headers: {
            'X-ClipCLI-Origin-Secret': TEST_SECRET,
            'X-Delete-Token': uploaded.deleteToken,
          },
        }),
      ),
      app.fetch(
        new Request(`https://origin.local/i/${uploaded.id}`, {
          headers: { 'X-ClipCLI-Origin-Secret': TEST_SECRET },
        }),
      ),
    ]);

    for (const r of results) {
      expect([200, 404, 410]).toContain(r.status);
    }

    // Oversized abuse payload rejected with 413
    const hugeAbuse = await app.fetch(
      new Request('https://origin.local/api/v1/abuse', {
        method: 'POST',
        headers: {
          'X-ClipCLI-Origin-Secret': TEST_SECRET,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          imageUrlOrId: uploaded.id,
          reason: 'spam_abuse',
          details: 'x'.repeat(10_000),
        }),
      }),
    );
    expect(hugeAbuse.status).toBe(413);
  });

  it('enforces atomic one-time consumption on PostgreSQL + SSD, ignores HEAD, and preserves link on failed read', async () => {
    const { app } = createOriginApp(makeConfig(), {
      pool: pool as unknown as Pool,
      store,
    });
    const png = createTestPng();

    const upRes = await app.fetch(
      new Request('https://origin.local/api/v1/images', {
        method: 'POST',
        headers: {
          'X-ClipCLI-Origin-Secret': TEST_SECRET,
          'Content-Type': 'image/png',
        },
        body: png,
      }),
    );
    expect(upRes.status).toBe(201);
    const uploaded = (await upRes.json()) as UploadResponse;
    expect(uploaded.oneTime).toBe(true);
    expect(uploaded.ttlHours).toBe(5);

    // HEAD requests must NOT consume the one-time link
    const head1 = await app.fetch(
      new Request(`https://origin.local/i/${uploaded.id}`, {
        method: 'HEAD',
        headers: { 'X-ClipCLI-Origin-Secret': TEST_SECRET },
      }),
    );
    expect(head1.status).toBe(200);
    expect(head1.headers.get('X-Image-One-Time')).toBe('true');
    expect(pool.rows.has(uploaded.id)).toBe(true);

    // Link-preview bots (Slack, Discord, WhatsApp) and prefetches must NOT consume the one-time link
    for (const ua of [
      'Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)',
      'Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)',
      'WhatsApp/2.23.20.0 A',
    ]) {
      const botRes = await app.fetch(
        new Request(`https://origin.local/i/${uploaded.id}`, {
          headers: { 'X-ClipCLI-Origin-Secret': TEST_SECRET, 'User-Agent': ua },
        }),
      );
      expect(botRes.status).toBe(403);
      expect(botRes.headers.get('X-ClipCLI-Preview-Blocked')).toBe('true');
      expect(pool.rows.has(uploaded.id)).toBe(true);
    }

    // Simulated disk read failure must NOT consume the DB record
    const originalRead = store.readImage.bind(store);
    store.readImage = async () => {
      throw new Error('Simulated transient disk I/O error');
    };
    const failedGet = await app.fetch(
      new Request(`https://origin.local/i/${uploaded.id}`, {
        headers: { 'X-ClipCLI-Origin-Secret': TEST_SECRET },
      }),
    );
    expect(failedGet.status).toBe(503);
    expect(pool.rows.has(uploaded.id)).toBe(true);
    store.readImage = originalRead;

    // 6 concurrent GETs: strictly ONE succeeds (200), all others get 404 or 410, and both DB + SSD are cleaned
    const concurrent = await Promise.all(
      Array.from({ length: 6 }, () =>
        app.fetch(
          new Request(`https://origin.local/i/${uploaded.id}`, {
            headers: { 'X-ClipCLI-Origin-Secret': TEST_SECRET },
          }),
        ),
      ),
    );
    const statuses = concurrent.map((r) => r.status);
    expect(statuses.filter((s) => s === 200)).toHaveLength(1);
    expect(statuses.filter((s) => s === 404 || s === 410)).toHaveLength(5);
    expect(pool.rows.has(uploaded.id)).toBe(false);
    expect(await store.exists(uploaded.id)).toBe(false);
  });

  it('supports custom 1h-5h expiration mode when one-time is disabled and rejects invalid TTLs', async () => {
    const { app } = createOriginApp(makeConfig(), {
      pool: pool as unknown as Pool,
      store,
    });
    const png = createTestPng();

    const bad = await app.fetch(
      new Request('https://origin.local/api/v1/images', {
        method: 'POST',
        headers: {
          'X-ClipCLI-Origin-Secret': TEST_SECRET,
          'Content-Type': 'image/png',
          'X-One-Time': 'false',
          'X-TTL-Hours': '9',
        },
        body: png,
      }),
    );
    expect(bad.status).toBe(400);

    const ok = await app.fetch(
      new Request('https://origin.local/api/v1/images', {
        method: 'POST',
        headers: {
          'X-ClipCLI-Origin-Secret': TEST_SECRET,
          'Content-Type': 'image/png',
          'X-One-Time': 'false',
          'X-TTL-Hours': '3',
        },
        body: png,
      }),
    );
    expect(ok.status).toBe(201);
    const uploaded = (await ok.json()) as UploadResponse;
    expect(uploaded.oneTime).toBe(false);
    expect(uploaded.ttlHours).toBe(3);
    expect(Date.parse(uploaded.expiresAt) - Date.parse(uploaded.createdAt)).toBe(3 * 3600 * 1000);

    // Repeated GETs succeed
    const g1 = await app.fetch(
      new Request(`https://origin.local/i/${uploaded.id}`, {
        headers: { 'X-ClipCLI-Origin-Secret': TEST_SECRET },
      }),
    );
    const g2 = await app.fetch(
      new Request(`https://origin.local/i/${uploaded.id}`, {
        headers: { 'X-ClipCLI-Origin-Secret': TEST_SECRET },
      }),
    );
    expect(g1.status).toBe(200);
    expect(g2.status).toBe(200);
  });

  it('supports standalone Docker mode (REQUIRE_ORIGIN_SECRET=false + STATIC_DIR) without path traversal', async () => {
    const staticDir = await fs.mkdtemp(path.join(os.tmpdir(), 'clipcli-static-test-'));
    try {
      await fs.writeFile(path.join(staticDir, 'index.html'), '<h1>ClipCLI Self-Hosted</h1>');
      const { app } = createOriginApp(
        makeConfig({
          requireOriginSecret: false,
          staticDir,
          publicBaseUrl: 'http://localhost:8788',
        }),
        { pool: pool as unknown as Pool, store },
      );

      const health = await app.fetch(new Request('http://localhost:8788/api/v1/health'));
      expect(health.status).toBe(200);

      const home = await app.fetch(new Request('http://localhost:8788/'));
      expect(home.status).toBe(200);
      expect(await home.text()).toContain('ClipCLI Self-Hosted');

      // Path traversal must never escape staticDir
      const traversal = await app.fetch(new Request('http://localhost:8788/../../etc/passwd'));
      expect(traversal.status).toBe(200);
      expect(await traversal.text()).toContain('ClipCLI Self-Hosted');

      // /internal/stats must stay locked down when no ORIGIN_SECRET is configured
      const unauthStats = await app.fetch(new Request('http://localhost:8788/internal/stats'));
      expect(unauthStats.status).toBe(403);
    } finally {
      await fs.rm(staticDir, { recursive: true, force: true });
    }
  });

  it('requires X-ClipCLI-Origin-Secret on /internal/stats while keeping /internal/healthz accessible', async () => {
    const { app } = createOriginApp(makeConfig(), {
      pool: pool as unknown as Pool,
      store,
    });

    const healthz = await app.fetch(new Request('http://127.0.0.1:8788/internal/healthz'));
    expect(healthz.status).toBe(200);

    const noSecret = await app.fetch(new Request('http://127.0.0.1:8788/internal/stats'));
    expect(noSecret.status).toBe(403);

    const wrongSecret = await app.fetch(
      new Request('http://127.0.0.1:8788/internal/stats', {
        headers: { 'X-ClipCLI-Origin-Secret': 'wrong-secret' },
      }),
    );
    expect(wrongSecret.status).toBe(403);

    const validSecret = await app.fetch(
      new Request('http://127.0.0.1:8788/internal/stats', {
        headers: { 'X-ClipCLI-Origin-Secret': TEST_SECRET },
      }),
    );
    expect(validSecret.status).toBe(200);
    expect(validSecret.headers.get('cache-control')).toContain('no-store');
    const body = (await validSecret.json()) as { activeImages: number };
    expect(body.activeImages).toBe(0);
  });

  it('enforces streaming body limit on multipart uploads without Content-Length and accepts valid streamed multipart', async () => {
    const { app } = createOriginApp(makeConfig({ maxFileBytes: 1024 }), {
      pool: pool as unknown as Pool,
      store,
    });

    const boundary = '----ClipCLITestBoundary';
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
        // Emit 32 KB chunks up to 100 chunks (3.2 MB) — must be cut off long before finishing
        if (chunksPulled <= 100) {
          controller.enqueue(new Uint8Array(32 * 1024));
        } else {
          controller.close();
        }
      },
    });

    const oversizedReq = new Request('https://origin.local/api/v1/images', {
      method: 'POST',
      headers: {
        'X-ClipCLI-Origin-Secret': TEST_SECRET,
        'Content-Type': `multipart/form-data; boundary=${boundary}`,
      },
      body: oversizedStream,
      duplex: 'half',
    } as RequestInit);

    const rejected = await app.fetch(oversizedReq);
    expect(rejected.status).toBe(413);
    const errJson = (await rejected.json()) as { error: { code: string } };
    expect(errJson.error.code).toBe('FILE_TOO_LARGE');
    // Limit is 1024 + 65536 = 66560 bytes -> should stop after ~4 chunks, never pulling all 100 chunks
    expect(chunksPulled).toBeLessThan(10);

    // Valid small streamed multipart upload without Content-Length still succeeds
    const png = createTestPng();
    const prefix = new TextEncoder().encode(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="ok.png"\r\nContent-Type: image/png\r\n\r\n`,
    );
    const suffix = new TextEncoder().encode(`\r\n--${boundary}--\r\n`);
    const validStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(prefix);
        controller.enqueue(png);
        controller.enqueue(suffix);
        controller.close();
      },
    });

    const validReq = new Request('https://origin.local/api/v1/images', {
      method: 'POST',
      headers: {
        'X-ClipCLI-Origin-Secret': TEST_SECRET,
        'Content-Type': `multipart/form-data; boundary=${boundary}`,
      },
      body: validStream,
      duplex: 'half',
    } as RequestInit);

    const accepted = await app.fetch(validReq);
    expect(accepted.status).toBe(201);
  });
});
