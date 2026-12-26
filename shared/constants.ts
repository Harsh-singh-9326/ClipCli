export const APP_NAME = 'ClipCLI';
export const APP_TAGLINE = 'From clipboard to command line.';
export const APP_SECONDARY_TAGLINE = 'Paste an image. Copy a prompt. Let your AI see.';
export const APP_VERSION = '2.0.0';

export const DEFAULT_MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MiB
export const ALLOWED_TTL_HOURS = [1, 2, 3, 4, 5] as const;
export type TtlHours = (typeof ALLOWED_TTL_HOURS)[number];
export const DEFAULT_TTL_HOURS: TtlHours = 5;
export const DEFAULT_TTL_SECONDS = DEFAULT_TTL_HOURS * 3600; // 5 hours
export const DEFAULT_ONE_TIME = true;
export const MAX_IMAGE_DIMENSION = 8192;
export const MAX_IMAGE_PIXELS = 33_554_432; // 32 megapixels (~128 MB RGBA)
export const MAX_FILENAME_LENGTH = 120;
export const MAX_INSTRUCTIONS_LENGTH = 8000;

export function isAllowedTtlHours(hours: number): hours is TtlHours {
  return (ALLOWED_TTL_HOURS as readonly number[]).includes(hours);
}

export type ParsedAccessOptionsResult =
  | { ok: true; oneTime: boolean; ttlHours: TtlHours }
  | { ok: false; message: string };

/**
 * Parses and strictly validates one-time access and custom expiration (1-5 hours) options.
 * Used identically by both the Cloudflare Worker and Node origin server.
 */
export function parseUploadAccessOptions(
  rawOneTime: string | null | undefined,
  rawTtlHours: string | null | undefined,
): ParsedAccessOptionsResult {
  let oneTime = DEFAULT_ONE_TIME;
  if (rawOneTime !== null && rawOneTime !== undefined && rawOneTime.trim() !== '') {
    const normalized = rawOneTime.trim().toLowerCase();
    if (normalized === 'true' || normalized === '1') {
      oneTime = true;
    } else if (normalized === 'false' || normalized === '0') {
      oneTime = false;
    } else {
      return {
        ok: false,
        message: 'Invalid one-time access setting. Expected "true" or "false".',
      };
    }
  }

  let parsedTtl: TtlHours = DEFAULT_TTL_HOURS;
  if (rawTtlHours !== null && rawTtlHours !== undefined && rawTtlHours.trim() !== '') {
    const trimmed = rawTtlHours.trim();
    if (!/^\d+$/.test(trimmed)) {
      return {
        ok: false,
        message: 'Invalid expiration period. Choose 1, 2, 3, 4, or 5 hours.',
      };
    }
    const num = Number.parseInt(trimmed, 10);
    if (!isAllowedTtlHours(num)) {
      return {
        ok: false,
        message: 'Invalid expiration period. Choose 1, 2, 3, 4, or 5 hours.',
      };
    }
    parsedTtl = num;
  }

  return {
    ok: true,
    oneTime,
    ttlHours: oneTime ? DEFAULT_TTL_HOURS : parsedTtl,
  };
}

export const SUPPORTED_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
] as const;

export type SupportedMimeType = (typeof SUPPORTED_MIME_TYPES)[number];

export const MIME_TO_EXTENSION: Record<SupportedMimeType, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};

export const EXTENSION_TO_MIME: Record<string, SupportedMimeType> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
};

export const IMAGE_ID_REGEX = /^[A-Za-z0-9_-]{22,64}$/;
export const DIRECT_IMAGE_PATH_REGEX = /^\/i\/[A-Za-z0-9_-]{22,64}$/;

export function isSupportedMimeType(mime: string): mime is SupportedMimeType {
  return (SUPPORTED_MIME_TYPES as readonly string[]).includes(mime);
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
