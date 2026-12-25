import {
  DEFAULT_MAX_FILE_BYTES,
  formatBytes,
  isSupportedMimeType,
} from '../../shared/constants';

export interface ClientValidationResult {
  valid: boolean;
  errorCode?: 'INVALID_FILE_TYPE' | 'FILE_TOO_LARGE' | 'EMPTY_FILE';
  message?: string;
}

const DISALLOWED_EXTS = new Set([
  'svg', 'svgz', 'html', 'htm', 'xml', 'pdf', 'zip', 'tar', 'gz',
  'exe', 'dll', 'sh', 'bat', 'cmd', 'js', 'mjs', 'ts', 'php', 'py',
  'gif', 'bmp', 'ico', 'tiff', 'tif', 'heic', 'heif', 'avif',
]);

async function hasSupportedMagicBytes(file: File): Promise<boolean> {
  if (typeof file.slice !== 'function') return true;
  const headerSlice = file.slice(0, 12);
  let buf: ArrayBuffer;
  if (typeof headerSlice.arrayBuffer === 'function') {
    buf = await headerSlice.arrayBuffer();
  } else {
    buf = await new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(headerSlice);
    });
  }
  const bytes = new Uint8Array(buf);
  if (bytes.length < 3) return false;

  // PNG
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return true;
  }

  // JPEG
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return true;
  }

  // WebP
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return true;
  }

  return false;
}

export async function validateImageFileClient(
  file: File,
  maxBytes = DEFAULT_MAX_FILE_BYTES,
): Promise<ClientValidationResult> {
  if (file.size === 0) {
    return {
      valid: false,
      errorCode: 'EMPTY_FILE',
      message: 'The selected file is empty. Please paste or choose a valid image.',
    };
  }

  if (file.size > maxBytes) {
    return {
      valid: false,
      errorCode: 'FILE_TOO_LARGE',
      message: `Image is ${formatBytes(file.size)}, which exceeds the ${formatBytes(maxBytes)} limit.`,
    };
  }

  const ext = file.name.includes('.')
    ? file.name.split('.').pop()?.toLowerCase() ?? ''
    : '';
  if (ext && DISALLOWED_EXTS.has(ext)) {
    return {
      valid: false,
      errorCode: 'INVALID_FILE_TYPE',
      message: `".${ext}" files are not supported. Please upload a PNG, JPEG, or WebP image.`,
    };
  }

  if (file.type && !isSupportedMimeType(file.type)) {
    return {
      valid: false,
      errorCode: 'INVALID_FILE_TYPE',
      message: `Unsupported file type (${file.type}). Only PNG, JPEG, and WebP images are accepted.`,
    };
  }

  try {
    const validSignature = await hasSupportedMagicBytes(file);
    if (!validSignature) {
      return {
        valid: false,
        errorCode: 'INVALID_FILE_TYPE',
        message: 'File signature does not match a valid PNG, JPEG, or WebP image.',
      };
    }
  } catch {
    // Allow server-side validation to decide if FileReader fails in constrained environments
  }

  return { valid: true };
}
