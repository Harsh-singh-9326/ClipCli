import {
  MAX_FILENAME_LENGTH,
  MIME_TO_EXTENSION,
  type SupportedMimeType,
} from '../../shared/constants';

const DISALLOWED_EXTENSIONS = new Set([
  'exe', 'dll', 'bat', 'cmd', 'com', 'msi', 'scr', 'pif',
  'sh', 'bash', 'zsh', 'ps1', 'vbs', 'js', 'mjs', 'cjs', 'ts',
  'html', 'htm', 'xhtml', 'svg', 'svgz', 'xml', 'xsl',
  'php', 'phtml', 'py', 'rb', 'pl', 'jsp', 'asp', 'aspx',
  'zip', 'tar', 'gz', 'bz2', 'xz', '7z', 'rar', 'jar', 'war',
  'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'rtf',
  'swf', 'wasm', 'apk', 'dmg', 'iso', 'img', 'deb', 'rpm',
]);

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

/**
 * Generates a cryptographically secure, URL-safe random identifier.
 * Default 24 bytes = 192 bits of entropy (32 base64url chars).
 */
export function generateSecureId(byteLength = 24): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return toBase64Url(bytes);
}

/**
 * Generates a separate 256-bit deletion credential.
 */
export function generateDeleteToken(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return toBase64Url(bytes);
}

export async function sha256Hex(input: Uint8Array | string): Promise<string> {
  const data = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  const digest = await crypto.subtle.digest('SHA-256', copy.buffer);
  const bytes = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i]!.toString(16).padStart(2, '0');
  }
  return hex;
}

export async function hashForOperationalLog(value: string, salt?: string): Promise<string> {
  return (await sha256Hex(`${salt ?? 'clipcli-anon-salt'}:${value}`)).slice(0, 16);
}

/**
 * Constant-time string comparison to avoid timing side-channels on token verification.
 */
export function constantTimeEqual(a: string, b: string): boolean {
  const encoder = new TextEncoder();
  const aBytes = encoder.encode(a);
  const bBytes = encoder.encode(b);
  const maxLen = Math.max(aBytes.length, bBytes.length);
  let diff = aBytes.length ^ bBytes.length;
  for (let i = 0; i < maxLen; i += 1) {
    diff |= (aBytes[i] ?? 0) ^ (bBytes[i] ?? 0);
  }
  return diff === 0;
}

/**
 * Checks whether a user-supplied filename carries an explicitly dangerous or non-image extension.
 */
export function hasDisallowedExtension(rawFilename: string | null | undefined): boolean {
  if (!rawFilename) return false;
  const base = rawFilename.split(/[/\\]/).pop()?.trim() ?? '';
  const lastDot = base.lastIndexOf('.');
  if (lastDot <= 0 || lastDot === base.length - 1) return false;
  const ext = base.slice(lastDot + 1).toLowerCase();
  if (DISALLOWED_EXTENSIONS.has(ext)) return true;
  // Also reject other image formats we explicitly do not support if claimed by extension
  const allowedImageExts = new Set(['png', 'jpg', 'jpeg', 'webp']);
  return !allowedImageExts.has(ext);
}

/**
 * Produces a safe display filename strictly using the validated MIME extension.
 * Never used as an R2 storage path.
 */
export function sanitizeDisplayFilename(
  rawFilename: string | null | undefined,
  validatedMime: SupportedMimeType,
): string {
  const ext = MIME_TO_EXTENSION[validatedMime];
  if (!rawFilename) {
    return `clipboard-image.${ext}`;
  }

  // Strip path components
  const leaf = rawFilename.split(/[/\\]/).pop() ?? '';
  // Strip existing extension
  const dotIdx = leaf.lastIndexOf('.');
  const rawStem = dotIdx > 0 ? leaf.slice(0, dotIdx) : leaf;

  const cleanedStem = rawStem
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^[-._]+|[-._]+$/g, '')
    .slice(0, MAX_FILENAME_LENGTH - ext.length - 1);

  const safeStem = cleanedStem.length > 0 ? cleanedStem : 'clipboard-image';
  return `${safeStem}.${ext}`;
}

export function getClientIp(request: Request, environment: string): string {
  const cfIp = request.headers.get('CF-Connecting-IP')?.trim();
  if (cfIp) return cfIp;

  if (environment !== 'production') {
    const xff = request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim();
    if (xff) return xff;
  }

  return '127.0.0.1';
}

export function resolveCorsOrigin(
  request: Request,
  allowedOrigins: string[],
): string | null {
  const origin = request.headers.get('Origin');
  if (!origin) return null;

  const requestOrigin = new URL(request.url).origin;
  if (origin === requestOrigin) return origin;
  if (allowedOrigins.includes(origin)) return origin;
  return null;
}

const LINK_PREVIEW_BOT_PATTERN =
  /slackbot|slack-imgproxy|discordbot|whatsapp|telegrambot|twitterbot|facebookexternalhit|facebot|meta-externalagent|linkedinbot|skypeuripreview|microsoftpreview|embedly|mattermost|viber|\bline\/|kakaotalk|pinterest|redditbot|snapchat|bitlybot|quora link preview|vkshare|googlebot|bingbot|applebot/i;

/**
 * Detects automated messaging/social link-preview unfurlers (e.g., Slackbot-LinkExpanding,
 * Discordbot, WhatsApp, TelegramBot) so they cannot prematurely consume one-time image links.
 */
export function isLinkPreviewBot(userAgent: string | null | undefined): boolean {
  if (!userAgent) return false;
  return LINK_PREVIEW_BOT_PATTERN.test(userAgent);
}

/**
 * Detects speculative browser/proxy prefetch requests that should not consume one-time links.
 */
export function isPrefetchRequest(request: Request): boolean {
  const purpose = (
    request.headers.get('Sec-Purpose') ??
    request.headers.get('Purpose') ??
    request.headers.get('X-Purpose') ??
    ''
  ).toLowerCase();
  return purpose.includes('prefetch') || purpose.includes('preview') || purpose.includes('prerender');
}

export function buildSecurityHeaders(
  kind: 'api' | 'image' | 'html',
  isHttps: boolean,
): Record<string, string> {
  const common: Record<string, string> = {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'X-Frame-Options': 'DENY',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  };

  if (isHttps) {
    common['Strict-Transport-Security'] = 'max-age=31536000; includeSubDomains';
  }

  if (kind === 'image') {
    return {
      ...common,
      'Cache-Control': 'private, no-store, no-cache, must-revalidate, max-age=0',
      'CDN-Cache-Control': 'no-store',
      Pragma: 'no-cache',
      Expires: '0',
      'X-Robots-Tag': 'noindex, nofollow, noarchive, nosnippet',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Cross-Origin-Resource-Policy': 'cross-origin',
    };
  }

  if (kind === 'api') {
    return {
      ...common,
      'Cache-Control': 'private, no-store, no-cache, must-revalidate, max-age=0',
      'CDN-Cache-Control': 'no-store',
      Pragma: 'no-cache',
      Expires: '0',
      'X-Robots-Tag': 'noindex, nofollow',
      'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
    };
  }

  return {
    ...common,
    'Content-Security-Policy': [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' blob: data:",
      "connect-src 'self'",
      "font-src 'self'",
      "worker-src 'self'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'",
    ].join('; '),
  };
}
