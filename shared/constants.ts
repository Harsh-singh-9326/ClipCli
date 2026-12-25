export const APP_NAME = 'ClipCLI';
export const APP_TAGLINE = 'From clipboard to command line.';
export const APP_SECONDARY_TAGLINE = 'Paste an image. Copy a prompt. Let your AI see.';
export const APP_VERSION = '1.0.0';

export const DEFAULT_MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MiB
export const DEFAULT_TTL_SECONDS = 5 * 3600; // 5 hours
export const MAX_IMAGE_DIMENSION = 8192;
export const MAX_IMAGE_PIXELS = 33_554_432; // 32 megapixels (~128 MB RGBA)
export const MAX_FILENAME_LENGTH = 120;
export const MAX_INSTRUCTIONS_LENGTH = 8000;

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
