import {
  DEFAULT_TTL_HOURS,
  isAllowedTtlHours,
  isSupportedMimeType,
  type SupportedMimeType,
  type TtlHours,
} from '../../shared/constants';
import type { RuntimeConfig } from './env';
import { constantTimeEqual, sha256Hex } from './security';

export const IMAGE_KEY_PREFIX = 'images/';
export const STATS_OBJECT_KEY = '_meta/stats.json';

export interface StoredImageMetadata {
  createdAt: string;
  expiresAt: string;
  expiresAtMs: number;
  filename: string;
  mimeType: SupportedMimeType;
  width: number;
  height: number;
  sha256: string;
  deleteTokenHash: string;
  oneTime: boolean;
  ttlHours: TtlHours;
}

export interface StorageStats {
  activeObjects: number;
  totalBytes: number;
  lastCleanupAt: string;
  lastDeletedCount: number;
}

export interface StoreImageInput {
  id: string;
  bytes: Uint8Array;
  mimeType: SupportedMimeType;
  filename: string;
  width: number;
  height: number;
  createdAt: Date;
  expiresAt: Date;
  deleteTokenHash: string;
  oneTime: boolean;
  ttlHours: TtlHours;
}

export function imageObjectKey(id: string): string {
  return `${IMAGE_KEY_PREFIX}${id}`;
}

export async function storeImage(
  bucket: R2Bucket,
  input: StoreImageInput,
): Promise<{ sha256: string }> {
  const sha256 = await sha256Hex(input.bytes);
  const key = imageObjectKey(input.id);

  const putResult = await bucket.put(key, input.bytes, {
    onlyIf: { etagDoesNotMatch: '*' },
    httpMetadata: {
      contentType: input.mimeType,
      cacheControl: 'private, no-store, max-age=0',
    },
    customMetadata: {
      createdAt: input.createdAt.toISOString(),
      expiresAt: input.expiresAt.toISOString(),
      expiresAtMs: String(input.expiresAt.getTime()),
      filename: input.filename,
      mimeType: input.mimeType,
      width: String(input.width),
      height: String(input.height),
      sha256,
      deleteTokenHash: input.deleteTokenHash,
      oneTime: input.oneTime ? 'true' : 'false',
      ttlHours: String(input.ttlHours),
    },
  });

  if (putResult === null) {
    throw new Error('Object collision detected during storage.');
  }

  return { sha256 };
}

function parseMetadata(
  obj: R2Object,
): StoredImageMetadata | null {
  const meta = obj.customMetadata;
  if (!meta) return null;

  const expiresAtMs = Number(meta.expiresAtMs);
  const mimeType = meta.mimeType ?? obj.httpMetadata?.contentType ?? '';
  if (!Number.isFinite(expiresAtMs) || !isSupportedMimeType(mimeType)) {
    return null;
  }

  const parsedTtl = Number.parseInt(meta.ttlHours ?? String(DEFAULT_TTL_HOURS), 10);
  const ttlHours: TtlHours = isAllowedTtlHours(parsedTtl) ? parsedTtl : DEFAULT_TTL_HOURS;

  return {
    createdAt: meta.createdAt ?? obj.uploaded.toISOString(),
    expiresAt: meta.expiresAt ?? new Date(expiresAtMs).toISOString(),
    expiresAtMs,
    filename: meta.filename ?? 'image',
    mimeType,
    width: Number.parseInt(meta.width ?? '0', 10) || 0,
    height: Number.parseInt(meta.height ?? '0', 10) || 0,
    sha256: meta.sha256 ?? '',
    deleteTokenHash: meta.deleteTokenHash ?? '',
    oneTime: meta.oneTime !== 'false',
    ttlHours,
  };
}

export type ImageLookupResult =
  | { status: 'ok'; object: R2ObjectBody; metadata: StoredImageMetadata }
  | { status: 'expired'; key: string }
  | { status: 'not_found' };

export type ImageHeadResult =
  | { status: 'ok'; object: R2Object; metadata: StoredImageMetadata }
  | { status: 'expired'; key: string }
  | { status: 'not_found' };

export async function getValidImage(
  bucket: R2Bucket,
  id: string,
  nowMs = Date.now(),
): Promise<ImageLookupResult> {
  const key = imageObjectKey(id);
  const object = await bucket.get(key);
  if (!object) return { status: 'not_found' };

  const metadata = parseMetadata(object);
  if (!metadata || nowMs >= metadata.expiresAtMs) {
    return { status: 'expired', key };
  }

  return { status: 'ok', object, metadata };
}

export async function headValidImage(
  bucket: R2Bucket,
  id: string,
  nowMs = Date.now(),
): Promise<ImageHeadResult> {
  const key = imageObjectKey(id);
  const object = await bucket.head(key);
  if (!object) return { status: 'not_found' };

  const metadata = parseMetadata(object);
  if (!metadata || nowMs >= metadata.expiresAtMs) {
    return { status: 'expired', key };
  }

  return { status: 'ok', object, metadata };
}

export type DeleteImageResult = 'deleted' | 'not_found' | 'unauthorized';

export async function deleteImageWithToken(
  bucket: R2Bucket,
  id: string,
  token: string,
): Promise<DeleteImageResult> {
  const key = imageObjectKey(id);
  const object = await bucket.head(key);
  if (!object) return 'not_found';

  const expectedHash = object.customMetadata?.deleteTokenHash;
  if (!expectedHash) return 'unauthorized';

  const providedHash = await sha256Hex(token);
  if (!constantTimeEqual(providedHash, expectedHash)) {
    return 'unauthorized';
  }

  await bucket.delete(key);
  return 'deleted';
}

export async function checkStorageGuardrail(
  bucket: R2Bucket,
  config: RuntimeConfig,
): Promise<{ ok: boolean; stats?: StorageStats }> {
  try {
    const obj = await bucket.get(STATS_OBJECT_KEY);
    if (!obj) return { ok: true };
    const stats = (await obj.json()) as StorageStats;
    if (
      stats.totalBytes >= config.maxStorageBytes ||
      stats.activeObjects >= config.maxActiveObjects
    ) {
      return { ok: false, stats };
    }
    return { ok: true, stats };
  } catch {
    // Fail open if stats snapshot is absent or malformed so transient metadata issues do not break uploads
    return { ok: true };
  }
}

/**
 * Idempotent scheduled cleanup of expired R2 image objects.
 * Also refreshes the lightweight storage stats snapshot used for global abuse guardrails.
 */
export async function cleanupExpiredImages(
  bucket: R2Bucket,
  ttlSeconds: number,
  nowMs = Date.now(),
): Promise<StorageStats> {
  let cursor: string | undefined;
  let deletedCount = 0;
  let activeObjects = 0;
  let totalBytes = 0;
  const toDelete: string[] = [];

  do {
    const listOptions = {
      prefix: IMAGE_KEY_PREFIX,
      cursor,
      limit: 500,
      include: ['customMetadata'],
    } as R2ListOptions;
    const page = await bucket.list(listOptions);

    for (const obj of page.objects) {
      const expiresAtMs = Number(obj.customMetadata?.expiresAtMs);
      const fallbackExpiry = obj.uploaded.getTime() + ttlSeconds * 1000;
      const effectiveExpiry = Number.isFinite(expiresAtMs) ? expiresAtMs : fallbackExpiry;

      if (nowMs >= effectiveExpiry) {
        toDelete.push(obj.key);
      } else {
        activeObjects += 1;
        totalBytes += obj.size;
      }
    }

    if (toDelete.length >= 500) {
      const batch = toDelete.splice(0, 500);
      await bucket.delete(batch);
      deletedCount += batch.length;
    }

    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);

  while (toDelete.length > 0) {
    const batch = toDelete.splice(0, 500);
    await bucket.delete(batch);
    deletedCount += batch.length;
  }

  const stats: StorageStats = {
    activeObjects,
    totalBytes,
    lastCleanupAt: new Date(nowMs).toISOString(),
    lastDeletedCount: deletedCount,
  };

  await bucket.put(STATS_OBJECT_KEY, JSON.stringify(stats), {
    httpMetadata: { contentType: 'application/json' },
  });

  return stats;
}
