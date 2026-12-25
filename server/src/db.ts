import { Pool } from 'pg';
import type { SupportedMimeType } from '../../shared/constants';

export interface DbImageRow {
  id: string;
  filename: string;
  mime_type: SupportedMimeType;
  size_bytes: number;
  width: number;
  height: number;
  sha256: string;
  delete_token_hash: string;
  metadata_stripped: boolean;
  created_at: Date;
  expires_at: Date;
}

export interface InsertImageParams {
  id: string;
  filename: string;
  mimeType: SupportedMimeType;
  sizeBytes: number;
  width: number;
  height: number;
  sha256: string;
  deleteTokenHash: string;
  metadataStripped: boolean;
  createdAt: Date;
  expiresAt: Date;
}

export function createDbPool(databaseUrl: string): Pool {
  return new Pool({
    connectionString: databaseUrl,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  });
}

export async function initDatabaseSchema(pool: Pool): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS images (
      id VARCHAR(64) PRIMARY KEY,
      filename VARCHAR(160) NOT NULL,
      mime_type VARCHAR(32) NOT NULL,
      size_bytes INTEGER NOT NULL,
      width INTEGER NOT NULL,
      height INTEGER NOT NULL,
      sha256 CHAR(64) NOT NULL,
      delete_token_hash CHAR(64) NOT NULL,
      metadata_stripped BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      expires_at TIMESTAMPTZ NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_images_expires_at ON images (expires_at);

    CREATE TABLE IF NOT EXISTS abuse_reports (
      report_id VARCHAR(64) PRIMARY KEY,
      image_id VARCHAR(64) NOT NULL,
      reason VARCHAR(32) NOT NULL,
      details TEXT,
      reporter_hash VARCHAR(32) NOT NULL,
      reported_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
}

export async function insertImageRecord(pool: Pool, params: InsertImageParams): Promise<void> {
  await pool.query(
    `
      INSERT INTO images (
        id, filename, mime_type, size_bytes, width, height,
        sha256, delete_token_hash, metadata_stripped, created_at, expires_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
    `,
    [
      params.id,
      params.filename,
      params.mimeType,
      params.sizeBytes,
      params.width,
      params.height,
      params.sha256,
      params.deleteTokenHash,
      params.metadataStripped,
      params.createdAt,
      params.expiresAt,
    ],
  );
}

export async function getImageRecord(pool: Pool, id: string): Promise<DbImageRow | null> {
  const result = await pool.query<DbImageRow>(
    `SELECT id, filename, mime_type, size_bytes, width, height, sha256, delete_token_hash, metadata_stripped, created_at, expires_at
     FROM images
     WHERE id = $1`,
    [id],
  );
  return result.rows[0] ?? null;
}

export async function deleteImageRecord(pool: Pool, id: string): Promise<boolean> {
  const result = await pool.query(`DELETE FROM images WHERE id = $1`, [id]);
  return (result.rowCount ?? 0) > 0;
}

export async function deleteExpiredRecords(pool: Pool): Promise<string[]> {
  const result = await pool.query<{ id: string }>(
    `DELETE FROM images WHERE expires_at <= NOW() RETURNING id`,
  );
  return result.rows.map((row) => row.id);
}

export async function getActiveImageIds(pool: Pool): Promise<Set<string>> {
  const result = await pool.query<{ id: string }>(
    `SELECT id FROM images WHERE expires_at > NOW()`,
  );
  return new Set(result.rows.map((row) => row.id));
}

export async function getStorageTotals(
  pool: Pool,
): Promise<{ activeObjects: number; totalBytes: number }> {
  const result = await pool.query<{ active_objects: string; total_bytes: string }>(
    `SELECT COUNT(*)::text AS active_objects, COALESCE(SUM(size_bytes), 0)::text AS total_bytes
     FROM images
     WHERE expires_at > NOW()`,
  );
  const row = result.rows[0];
  return {
    activeObjects: Number.parseInt(row?.active_objects ?? '0', 10) || 0,
    totalBytes: Number.parseInt(row?.total_bytes ?? '0', 10) || 0,
  };
}

export async function insertAbuseReport(
  pool: Pool,
  report: {
    reportId: string;
    imageId: string;
    reason: string;
    details?: string;
    reporterHash: string;
  },
): Promise<void> {
  await pool.query(
    `INSERT INTO abuse_reports (report_id, image_id, reason, details, reporter_hash)
     VALUES ($1, $2, $3, $4, $5)`,
    [
      report.reportId,
      report.imageId,
      report.reason,
      report.details ?? null,
      report.reporterHash,
    ],
  );
}
