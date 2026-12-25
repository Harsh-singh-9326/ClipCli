import { DEFAULT_MAX_FILE_BYTES, DEFAULT_TTL_SECONDS } from '../../shared/constants';
import type { RateLimitBinding } from './rate-limit';

export type { RateLimitBinding };

export interface Env {
  IMAGES_BUCKET: R2Bucket;
  ASSETS?: Fetcher;
  UPLOAD_RATE_LIMITER?: RateLimitBinding;
  UPLOAD_BURST_LIMITER?: RateLimitBinding;
  DOWNLOAD_RATE_LIMITER?: RateLimitBinding;
  DELETE_RATE_LIMITER?: RateLimitBinding;
  ENVIRONMENT?: string;
  UPLOADS_ENABLED?: string;
  IMAGE_TTL_SECONDS?: string;
  MAX_FILE_BYTES?: string;
  MAX_STORAGE_BYTES?: string;
  MAX_ACTIVE_OBJECTS?: string;
  ALLOWED_ORIGINS?: string;
  PUBLIC_BASE_URL?: string;
  ABUSE_CONTACT_EMAIL?: string;
  ABUSE_LOG_SALT?: string;
}

export interface RuntimeConfig {
  environment: string;
  uploadsEnabled: boolean;
  ttlSeconds: number;
  maxFileBytes: number;
  maxStorageBytes: number;
  maxActiveObjects: number;
  allowedOrigins: string[];
  publicBaseUrl?: string;
  abuseContactEmail: string;
}

function parsePositiveInt(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function getRuntimeConfig(env: Env): RuntimeConfig {
  const allowedOrigins = (env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  return {
    environment: env.ENVIRONMENT?.trim() || 'development',
    uploadsEnabled: (env.UPLOADS_ENABLED ?? 'true').toLowerCase() !== 'false',
    ttlSeconds: parsePositiveInt(env.IMAGE_TTL_SECONDS, DEFAULT_TTL_SECONDS),
    maxFileBytes: parsePositiveInt(env.MAX_FILE_BYTES, DEFAULT_MAX_FILE_BYTES),
    maxStorageBytes: parsePositiveInt(env.MAX_STORAGE_BYTES, 5 * 1024 * 1024 * 1024),
    maxActiveObjects: parsePositiveInt(env.MAX_ACTIVE_OBJECTS, 10_000),
    allowedOrigins,
    publicBaseUrl: env.PUBLIC_BASE_URL?.trim() || undefined,
    abuseContactEmail: env.ABUSE_CONTACT_EMAIL?.trim() || 'abuse@clipcli.dev',
  };
}
