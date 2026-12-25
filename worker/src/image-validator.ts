import {
  DEFAULT_MAX_FILE_BYTES,
  MAX_IMAGE_DIMENSION,
  MAX_IMAGE_PIXELS,
  type SupportedMimeType,
} from '../../shared/constants';
import type { ApiErrorCode } from '../../shared/types';

export interface ValidatedImage {
  bytes: Uint8Array;
  mimeType: SupportedMimeType;
  width: number;
  height: number;
  size: number;
  metadataStripped: boolean;
}

export class ImageValidationError extends Error {
  readonly code: ApiErrorCode;
  readonly status: 400 | 413 | 415 | 422;

  constructor(code: ApiErrorCode, message: string, status: 400 | 413 | 415 | 422) {
    super(message);
    this.name = 'ImageValidationError';
    this.code = code;
    this.status = status;
  }
}

// Precomputed IEEE 802.3 CRC-32 table for strict PNG chunk validation
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function computeCrc32(bytes: Uint8Array, start: number, length: number): number {
  let crc = 0xffffffff;
  const end = start + length;
  for (let i = start; i < end; i += 1) {
    crc = CRC32_TABLE[(crc ^ bytes[i]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset]! << 24) |
      (bytes[offset + 1]! << 16) |
      (bytes[offset + 2]! << 8) |
      bytes[offset + 3]!) >>>
    0
  );
}

function readUint32LE(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset]! |
      (bytes[offset + 1]! << 8) |
      (bytes[offset + 2]! << 16) |
      (bytes[offset + 3]! << 24)) >>>
    0
  );
}

function readUint16BE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset]! << 8) | bytes[offset + 1]!;
}

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += String.fromCharCode(bytes[offset + i]!);
  }
  return out;
}

function assertDimensions(width: number, height: number): void {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new ImageValidationError(
      'MALFORMED_IMAGE',
      'Image dimensions are invalid or unreadable.',
      422,
    );
  }
  if (width > MAX_IMAGE_DIMENSION || height > MAX_IMAGE_DIMENSION) {
    throw new ImageValidationError(
      'DIMENSIONS_EXCEEDED',
      `Image dimensions (${width}x${height}) exceed the ${MAX_IMAGE_DIMENSION}x${MAX_IMAGE_DIMENSION}px safety limit.`,
      422,
    );
  }
  if (width * height > MAX_IMAGE_PIXELS) {
    throw new ImageValidationError(
      'DIMENSIONS_EXCEEDED',
      `Image resolution (${width}x${height}) exceeds the 32-megapixel decompression safety limit.`,
      422,
    );
  }
}

function concatUint8Arrays(parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const part of parts) total += part.byteLength;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
}

// Safe PNG chunks required for lossless visual rendering (strips tEXt, zTXt, iTXt, eXIf, tIME, and unknown ancillary chunks)
const PNG_ALLOWED_CHUNKS = new Set([
  'IHDR',
  'PLTE',
  'IDAT',
  'IEND',
  'tRNS',
  'gAMA',
  'cHRM',
  'sRGB',
  'iCCP',
  'pHYs',
  'sBIT',
  'bKGD',
]);

function validateAndSanitizePng(bytes: Uint8Array): ValidatedImage {
  if (bytes.byteLength < 33) {
    throw new ImageValidationError('MALFORMED_IMAGE', 'PNG file is truncated.', 422);
  }

  let offset = 8;
  let width = 0;
  let height = 0;
  let sawIhdr = false;
  let sawIdat = false;
  let sawIend = false;
  let metadataStripped = false;
  const keptSlices: Uint8Array[] = [bytes.subarray(0, 8)];

  while (offset < bytes.byteLength) {
    if (offset + 12 > bytes.byteLength) {
      throw new ImageValidationError(
        'MALFORMED_IMAGE',
        'PNG chunk header is incomplete or corrupted.',
        422,
      );
    }

    const chunkLength = readUint32BE(bytes, offset);
    const chunkType = readAscii(bytes, offset + 4, 4);
    const dataStart = offset + 8;
    const crcOffset = dataStart + chunkLength;
    const nextOffset = crcOffset + 4;

    if (chunkLength > 0x7fffffff || nextOffset > bytes.byteLength) {
      throw new ImageValidationError(
        'MALFORMED_IMAGE',
        'PNG chunk length exceeds file bounds.',
        422,
      );
    }

    if (!/^[A-Za-z]{4}$/.test(chunkType)) {
      throw new ImageValidationError(
        'MALFORMED_IMAGE',
        'PNG contains an invalid chunk type identifier.',
        422,
      );
    }

    const expectedCrc = readUint32BE(bytes, crcOffset);
    const actualCrc = computeCrc32(bytes, offset + 4, chunkLength + 4);
    if (expectedCrc !== actualCrc) {
      throw new ImageValidationError(
        'MALFORMED_IMAGE',
        `PNG chunk ${chunkType} failed CRC integrity validation.`,
        422,
      );
    }

    if (!sawIhdr) {
      if (chunkType !== 'IHDR' || chunkLength !== 13) {
        throw new ImageValidationError(
          'MALFORMED_IMAGE',
          'PNG must begin with a valid 13-byte IHDR header chunk.',
          422,
        );
      }
      width = readUint32BE(bytes, dataStart);
      height = readUint32BE(bytes, dataStart + 4);
      const bitDepth = bytes[dataStart + 8]!;
      const colorType = bytes[dataStart + 9]!;
      const compression = bytes[dataStart + 10]!;
      const filter = bytes[dataStart + 11]!;
      const interlace = bytes[dataStart + 12]!;

      const validBitDepths: Record<number, number[]> = {
        0: [1, 2, 4, 8, 16],
        2: [8, 16],
        3: [1, 2, 4, 8],
        4: [8, 16],
        6: [8, 16],
      };
      if (
        !validBitDepths[colorType]?.includes(bitDepth) ||
        compression !== 0 ||
        filter !== 0 ||
        (interlace !== 0 && interlace !== 1)
      ) {
        throw new ImageValidationError(
          'MALFORMED_IMAGE',
          'PNG IHDR contains invalid color, bit depth, or compression parameters.',
          422,
        );
      }
      assertDimensions(width, height);
      sawIhdr = true;
    } else if (chunkType === 'IHDR') {
      throw new ImageValidationError('MALFORMED_IMAGE', 'Duplicate PNG IHDR chunk.', 422);
    }

    if (chunkType === 'IDAT') {
      sawIdat = true;
    }

    if (chunkType === 'IEND') {
      if (chunkLength !== 0) {
        throw new ImageValidationError('MALFORMED_IMAGE', 'PNG IEND chunk must be empty.', 422);
      }
      sawIend = true;
      keptSlices.push(bytes.subarray(offset, nextOffset));
      offset = nextOffset;
      break;
    }

    if (PNG_ALLOWED_CHUNKS.has(chunkType)) {
      // Strip abnormally large ICC profiles (> 256 KB) as a memory/decompression safeguard
      if (chunkType === 'iCCP' && chunkLength > 262_144) {
        metadataStripped = true;
      } else {
        keptSlices.push(bytes.subarray(offset, nextOffset));
      }
    } else {
      // Critical chunks have uppercase first letter; never silently drop an unknown critical chunk
      const isCritical = (chunkType.charCodeAt(0) & 0x20) === 0;
      if (isCritical) {
        throw new ImageValidationError(
          'MALFORMED_IMAGE',
          `Unsupported critical PNG chunk: ${chunkType}.`,
          422,
        );
      }
      metadataStripped = true;
    }

    offset = nextOffset;
  }

  if (!sawIhdr || !sawIdat || !sawIend) {
    throw new ImageValidationError(
      'MALFORMED_IMAGE',
      'PNG is missing required IHDR, IDAT, or IEND chunks.',
      422,
    );
  }

  if (offset !== bytes.byteLength) {
    throw new ImageValidationError(
      'MALFORMED_IMAGE',
      'PNG contains unexpected trailing data after IEND.',
      422,
    );
  }

  const sanitized = metadataStripped ? concatUint8Arrays(keptSlices) : bytes;

  return {
    bytes: sanitized,
    mimeType: 'image/png',
    width,
    height,
    size: sanitized.byteLength,
    metadataStripped,
  };
}

const JPEG_SOF_MARKERS = new Set([
  0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
]);

function isIccProfileApp2(bytes: Uint8Array, payloadStart: number, payloadLen: number): boolean {
  if (payloadLen < 14) return false;
  return readAscii(bytes, payloadStart, 12) === 'ICC_PROFILE\0';
}

function validateAndSanitizeJpeg(bytes: Uint8Array): ValidatedImage {
  if (bytes.byteLength < 12 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    throw new ImageValidationError('MALFORMED_IMAGE', 'Invalid JPEG header.', 422);
  }

  let offset = 2;
  let width = 0;
  let height = 0;
  let sawSof = false;
  let sawSos = false;
  let sawEoi = false;
  let metadataStripped = false;
  const keptSlices: Uint8Array[] = [bytes.subarray(0, 2)];

  while (offset < bytes.byteLength) {
    if (bytes[offset] !== 0xff) {
      throw new ImageValidationError(
        'MALFORMED_IMAGE',
        'JPEG structure is corrupted (expected marker prefix).',
        422,
      );
    }

    const markerStart = offset;
    while (offset < bytes.byteLength && bytes[offset] === 0xff) {
      offset += 1;
    }
    if (offset >= bytes.byteLength) {
      throw new ImageValidationError('MALFORMED_IMAGE', 'JPEG ended unexpectedly.', 422);
    }

    const marker = bytes[offset]!;
    offset += 1;

    if (marker === 0xd9) {
      // EOI
      sawEoi = true;
      keptSlices.push(new Uint8Array([0xff, 0xd9]));
      break;
    }

    if (marker === 0x00 || marker === 0xd8) {
      throw new ImageValidationError('MALFORMED_IMAGE', 'Unexpected JPEG marker sequence.', 422);
    }

    // Standalone markers without length field (TEM, RST0-RST7)
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      keptSlices.push(bytes.subarray(markerStart, offset));
      continue;
    }

    if (offset + 2 > bytes.byteLength) {
      throw new ImageValidationError('MALFORMED_IMAGE', 'Truncated JPEG segment length.', 422);
    }

    const segmentLength = readUint16BE(bytes, offset);
    if (segmentLength < 2 || offset + segmentLength > bytes.byteLength) {
      throw new ImageValidationError(
        'MALFORMED_IMAGE',
        'JPEG segment length exceeds file bounds.',
        422,
      );
    }

    const segmentEnd = offset + segmentLength;

    if (JPEG_SOF_MARKERS.has(marker)) {
      if (segmentLength < 8) {
        throw new ImageValidationError('MALFORMED_IMAGE', 'JPEG SOF segment is too short.', 422);
      }
      height = readUint16BE(bytes, offset + 3);
      width = readUint16BE(bytes, offset + 5);
      const components = bytes[offset + 7]!;
      if (components !== 1 && components !== 3 && components !== 4) {
        throw new ImageValidationError(
          'MALFORMED_IMAGE',
          'JPEG specifies an unsupported color component count.',
          422,
        );
      }
      assertDimensions(width, height);
      sawSof = true;
      keptSlices.push(bytes.subarray(markerStart, segmentEnd));
      offset = segmentEnd;
      continue;
    }

    if (marker === 0xda) {
      // SOS (Start of Scan): scan through entropy-coded data until next marker
      sawSos = true;
      let scanPos = segmentEnd;
      while (scanPos < bytes.byteLength) {
        if (bytes[scanPos] !== 0xff) {
          scanPos += 1;
          continue;
        }
        // Skip fill 0xFF bytes
        let next = scanPos + 1;
        while (next < bytes.byteLength && bytes[next] === 0xff) {
          next += 1;
        }
        if (next >= bytes.byteLength) {
          throw new ImageValidationError(
            'MALFORMED_IMAGE',
            'JPEG image data truncated before EOI marker.',
            422,
          );
        }
        const code = bytes[next]!;
        if (code === 0x00 || (code >= 0xd0 && code <= 0xd7)) {
          // Byte-stuffed 0xFF or restart marker inside entropy stream
          scanPos = next + 1;
          continue;
        }
        // Found next real marker at scanPos
        break;
      }
      keptSlices.push(bytes.subarray(markerStart, scanPos));
      offset = scanPos;
      continue;
    }

    // Strip metadata markers: COM (0xFE), APP1 (EXIF/XMP), APP3..APP15, and non-ICC APP2
    const isComment = marker === 0xfe;
    const isAppMarker = marker >= 0xe0 && marker <= 0xef;
    if (isComment) {
      metadataStripped = true;
      offset = segmentEnd;
      continue;
    }
    if (isAppMarker) {
      const keepApp0 = marker === 0xe0;
      const keepApp2Icc =
        marker === 0xe2 && isIccProfileApp2(bytes, offset + 2, segmentLength - 2);
      const keepApp14Adobe =
        marker === 0xee && segmentLength >= 14 && readAscii(bytes, offset + 2, 5) === 'Adobe';
      if (keepApp0 || keepApp2Icc || keepApp14Adobe) {
        keptSlices.push(bytes.subarray(markerStart, segmentEnd));
      } else {
        metadataStripped = true;
      }
      offset = segmentEnd;
      continue;
    }

    // Keep standard quantization/Huffman/restart tables (DQT, DHT, DRI, DNL, etc.)
    keptSlices.push(bytes.subarray(markerStart, segmentEnd));
    offset = segmentEnd;
  }

  if (!sawSof || !sawSos || !sawEoi) {
    throw new ImageValidationError(
      'MALFORMED_IMAGE',
      'JPEG is missing required frame header, scan data, or EOI marker.',
      422,
    );
  }

  // Reject non-padding trailing bytes (polyglot defense)
  while (offset < bytes.byteLength && bytes[offset] === 0xff) {
    offset += 1;
  }
  if (offset !== bytes.byteLength) {
    throw new ImageValidationError(
      'MALFORMED_IMAGE',
      'JPEG contains unexpected trailing data after EOI.',
      422,
    );
  }

  const sanitized = metadataStripped ? concatUint8Arrays(keptSlices) : bytes;

  return {
    bytes: sanitized,
    mimeType: 'image/jpeg',
    width,
    height,
    size: sanitized.byteLength,
    metadataStripped,
  };
}

function validateAndSanitizeWebp(bytes: Uint8Array): ValidatedImage {
  if (bytes.byteLength < 20) {
    throw new ImageValidationError('MALFORMED_IMAGE', 'WebP file is truncated.', 422);
  }

  const riffSize = readUint32LE(bytes, 4);
  if (riffSize < 12 || 8 + riffSize !== bytes.byteLength) {
    throw new ImageValidationError(
      'MALFORMED_IMAGE',
      'WebP RIFF header size does not match file length.',
      422,
    );
  }

  let offset = 12;
  let width = 0;
  let height = 0;
  let vp8xWidth = 0;
  let vp8xHeight = 0;
  let hasBitstream = false;
  let metadataStripped = false;
  let vp8xSliceIndex = -1;
  const keptChunks: Uint8Array[] = [];

  while (offset < bytes.byteLength) {
    if (offset + 8 > bytes.byteLength) {
      throw new ImageValidationError('MALFORMED_IMAGE', 'Truncated WebP chunk header.', 422);
    }

    const fourCC = readAscii(bytes, offset, 4);
    const chunkSize = readUint32LE(bytes, offset + 4);
    const paddedSize = chunkSize + (chunkSize & 1);
    const chunkEnd = offset + 8 + paddedSize;

    if (chunkEnd > bytes.byteLength) {
      throw new ImageValidationError(
        'MALFORMED_IMAGE',
        `WebP chunk ${fourCC} extends past end of file.`,
        422,
      );
    }

    const dataStart = offset + 8;

    if (fourCC === 'VP8 ') {
      if (chunkSize < 10) {
        throw new ImageValidationError('MALFORMED_IMAGE', 'WebP VP8 chunk is too short.', 422);
      }
      // Keyframe check (bit 0 of frame tag === 0) and VP8 start code 0x9D 0x01 0x2A
      const isKeyframe = (bytes[dataStart]! & 0x01) === 0;
      if (
        !isKeyframe ||
        bytes[dataStart + 3] !== 0x9d ||
        bytes[dataStart + 4] !== 0x01 ||
        bytes[dataStart + 5] !== 0x2a
      ) {
        throw new ImageValidationError(
          'MALFORMED_IMAGE',
          'WebP VP8 bitstream does not contain a valid keyframe.',
          422,
        );
      }
      const frameWidth = (bytes[dataStart + 6]! | (bytes[dataStart + 7]! << 8)) & 0x3fff;
      const frameHeight = (bytes[dataStart + 8]! | (bytes[dataStart + 9]! << 8)) & 0x3fff;
      assertDimensions(frameWidth, frameHeight);
      if (vp8xWidth > 0 && (frameWidth > vp8xWidth || frameHeight > vp8xHeight)) {
        throw new ImageValidationError(
          'MALFORMED_IMAGE',
          'WebP VP8 frame dimensions exceed VP8X canvas bounds.',
          422,
        );
      }
      if (width === 0 && height === 0) {
        width = frameWidth;
        height = frameHeight;
      }
      hasBitstream = true;
      keptChunks.push(bytes.subarray(offset, chunkEnd));
    } else if (fourCC === 'VP8L') {
      if (chunkSize < 5 || bytes[dataStart] !== 0x2f) {
        throw new ImageValidationError(
          'MALFORMED_IMAGE',
          'WebP VP8L lossless bitstream signature is invalid.',
          422,
        );
      }
      const b0 = bytes[dataStart + 1]!;
      const b1 = bytes[dataStart + 2]!;
      const b2 = bytes[dataStart + 3]!;
      const b3 = bytes[dataStart + 4]!;
      const frameWidth = 1 + (b0 | ((b1 & 0x3f) << 8));
      const frameHeight = 1 + (((b1 & 0xc0) >> 6) | (b2 << 2) | ((b3 & 0x0f) << 10));
      assertDimensions(frameWidth, frameHeight);
      if (vp8xWidth > 0 && (frameWidth > vp8xWidth || frameHeight > vp8xHeight)) {
        throw new ImageValidationError(
          'MALFORMED_IMAGE',
          'WebP VP8L frame dimensions exceed VP8X canvas bounds.',
          422,
        );
      }
      if (width === 0 && height === 0) {
        width = frameWidth;
        height = frameHeight;
      }
      hasBitstream = true;
      keptChunks.push(bytes.subarray(offset, chunkEnd));
    } else if (fourCC === 'VP8X') {
      if (chunkSize !== 10) {
        throw new ImageValidationError('MALFORMED_IMAGE', 'WebP VP8X chunk must be 10 bytes.', 422);
      }
      vp8xWidth =
        1 + (bytes[dataStart + 4]! | (bytes[dataStart + 5]! << 8) | (bytes[dataStart + 6]! << 16));
      vp8xHeight =
        1 + (bytes[dataStart + 7]! | (bytes[dataStart + 8]! << 8) | (bytes[dataStart + 9]! << 16));
      assertDimensions(vp8xWidth, vp8xHeight);
      width = vp8xWidth;
      height = vp8xHeight;
      vp8xSliceIndex = keptChunks.length;
      // Copy VP8X so we can clear EXIF/XMP flags if metadata chunks are stripped
      keptChunks.push(new Uint8Array(bytes.subarray(offset, chunkEnd)));
    } else if (fourCC === 'EXIF' || fourCC === 'XMP ') {
      metadataStripped = true;
    } else if (fourCC === 'ALPH' || fourCC === 'ICCP' || fourCC === 'ANIM' || fourCC === 'ANMF') {
      if (fourCC === 'ANMF') {
        hasBitstream = true;
      }
      keptChunks.push(bytes.subarray(offset, chunkEnd));
    } else {
      // Strip unknown ancillary metadata chunks
      metadataStripped = true;
    }

    offset = chunkEnd;
  }

  if (!hasBitstream) {
    throw new ImageValidationError(
      'MALFORMED_IMAGE',
      'WebP file does not contain image bitstream data.',
      422,
    );
  }

  assertDimensions(width, height);

  if (!metadataStripped) {
    return {
      bytes,
      mimeType: 'image/webp',
      width,
      height,
      size: bytes.byteLength,
      metadataStripped: false,
    };
  }

  // Clear EXIF (0x08) and XMP (0x04) feature flags in VP8X if present
  if (vp8xSliceIndex >= 0) {
    const vp8xChunk = keptChunks[vp8xSliceIndex]!;
    vp8xChunk[8] = vp8xChunk[8]! & ~0x0c;
  }

  let bodyBytes = 4; // 'WEBP'
  for (const chunk of keptChunks) bodyBytes += chunk.byteLength;

  const header = new Uint8Array(12);
  header.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  header[4] = bodyBytes & 0xff;
  header[5] = (bodyBytes >>> 8) & 0xff;
  header[6] = (bodyBytes >>> 16) & 0xff;
  header[7] = (bodyBytes >>> 24) & 0xff;
  header.set([0x57, 0x45, 0x42, 0x50], 8); // WEBP

  const sanitized = concatUint8Arrays([header, ...keptChunks]);

  return {
    bytes: sanitized,
    mimeType: 'image/webp',
    width,
    height,
    size: sanitized.byteLength,
    metadataStripped: true,
  };
}

function detectFormatByMagicBytes(bytes: Uint8Array): SupportedMimeType | null {
  if (bytes.byteLength >= 8) {
    // PNG: 89 50 4E 47 0D 0A 1A 0A
    if (
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a
    ) {
      return 'image/png';
    }
  }

  if (bytes.byteLength >= 3) {
    // JPEG: FF D8 FF
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
      return 'image/jpeg';
    }
  }

  if (bytes.byteLength >= 12) {
    // WebP: RIFF....WEBP
    if (
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    ) {
      return 'image/webp';
    }
  }

  return null;
}

/**
 * Validates raw uploaded bytes strictly by magic signature, binary structure,
 * dimension/pixel safety bounds, and strips non-rendering metadata (EXIF/XMP/text chunks) losslessly.
 */
export function validateAndSanitizeImage(
  rawBytes: Uint8Array,
  maxBytes = DEFAULT_MAX_FILE_BYTES,
): ValidatedImage {
  if (rawBytes.byteLength === 0) {
    throw new ImageValidationError('EMPTY_BODY', 'No image data was received.', 400);
  }

  if (rawBytes.byteLength > maxBytes) {
    const limitMb = Math.round((maxBytes / (1024 * 1024)) * 10) / 10;
    throw new ImageValidationError(
      'FILE_TOO_LARGE',
      `Image exceeds the ${limitMb} MB size limit.`,
      413,
    );
  }

  const detectedMime = detectFormatByMagicBytes(rawBytes);
  if (!detectedMime) {
    throw new ImageValidationError(
      'INVALID_FILE_TYPE',
      'Unsupported file format. Only valid PNG, JPEG, and WebP images are accepted.',
      415,
    );
  }

  switch (detectedMime) {
    case 'image/png':
      return validateAndSanitizePng(rawBytes);
    case 'image/jpeg':
      return validateAndSanitizeJpeg(rawBytes);
    case 'image/webp':
      return validateAndSanitizeWebp(rawBytes);
  }
}
