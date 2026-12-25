import { describe, expect, it } from 'vitest';
import {
  ImageValidationError,
  validateAndSanitizeImage,
} from '../src/image-validator';
import { createTestJpeg, createTestPng, createTestWebp } from './fixtures';

describe('validateAndSanitizeImage', () => {
  it('validates a clean PNG and extracts exact dimensions', () => {
    const png = createTestPng({ width: 1280, height: 720 });
    const result = validateAndSanitizeImage(png);
    expect(result.mimeType).toBe('image/png');
    expect(result.width).toBe(1280);
    expect(result.height).toBe(720);
    expect(result.metadataStripped).toBe(false);
    expect(result.size).toBe(png.byteLength);
  });

  it('strips PNG tEXt and eXIf chunks losslessly and keeps valid PNG structure', () => {
    const pngWithMeta = createTestPng({
      width: 640,
      height: 480,
      includeTextChunk: true,
      includeExifChunk: true,
    });
    const result = validateAndSanitizeImage(pngWithMeta);
    expect(result.metadataStripped).toBe(true);
    expect(result.size).toBeLessThan(pngWithMeta.byteLength);

    // Stripped payload should not contain secret metadata text and must re-validate cleanly
    const decodedText = new TextDecoder('latin1').decode(result.bytes);
    expect(decodedText).not.toContain('Secret camera info');
    expect(decodedText).not.toContain('GPS');

    const revalidated = validateAndSanitizeImage(result.bytes);
    expect(revalidated.metadataStripped).toBe(false);
    expect(revalidated.width).toBe(640);
    expect(revalidated.height).toBe(480);
  });

  it('validates JPEG and strips EXIF (APP1) and COM markers losslessly', () => {
    const jpegWithMeta = createTestJpeg({
      width: 1920,
      height: 1080,
      includeExif: true,
      includeComment: true,
    });
    const result = validateAndSanitizeImage(jpegWithMeta);
    expect(result.mimeType).toBe('image/jpeg');
    expect(result.width).toBe(1920);
    expect(result.height).toBe(1080);
    expect(result.metadataStripped).toBe(true);

    const latin1 = new TextDecoder('latin1').decode(result.bytes);
    expect(latin1).not.toContain('GPS_COORDS');
    expect(latin1).not.toContain('private laptop');

    const revalidated = validateAndSanitizeImage(result.bytes);
    expect(revalidated.metadataStripped).toBe(false);
    expect(revalidated.width).toBe(1920);
    expect(revalidated.height).toBe(1080);
  });

  it('validates WebP and strips EXIF and XMP chunks while updating RIFF size and VP8X flags', () => {
    const webpWithMeta = createTestWebp({
      width: 800,
      height: 600,
      includeExif: true,
      includeXmp: true,
    });
    const result = validateAndSanitizeImage(webpWithMeta);
    expect(result.mimeType).toBe('image/webp');
    expect(result.width).toBe(800);
    expect(result.height).toBe(600);
    expect(result.metadataStripped).toBe(true);

    const latin1 = new TextDecoder('latin1').decode(result.bytes);
    expect(latin1).not.toContain('EXIF_SECRET_DATA');
    expect(latin1).not.toContain('xmpmeta');

    const revalidated = validateAndSanitizeImage(result.bytes);
    expect(revalidated.metadataStripped).toBe(false);
    expect(revalidated.width).toBe(800);
    expect(revalidated.height).toBe(600);
  });

  it('rejects empty bodies and oversized payloads', () => {
    expect(() => validateAndSanitizeImage(new Uint8Array(0))).toThrow(ImageValidationError);
    try {
      validateAndSanitizeImage(new Uint8Array(0));
    } catch (err) {
      expect((err as ImageValidationError).code).toBe('EMPTY_BODY');
    }

    const tiny = createTestPng();
    try {
      validateAndSanitizeImage(tiny, 16);
      expect.fail('Expected FILE_TOO_LARGE');
    } catch (err) {
      expect((err as ImageValidationError).code).toBe('FILE_TOO_LARGE');
      expect((err as ImageValidationError).status).toBe(413);
    }
  });

  it('rejects SVG, HTML, PDF, ZIP, ELF, and plain text payloads', () => {
    const adversarialPayloads = [
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
      '<!doctype html><html><body><script>alert(1)</script></body></html>',
      '%PDF-1.7\n1 0 obj',
      'PK\x03\x04ziparchivecontent',
      '\x7fELFexecutable',
      'MZPEexecutableheader',
      'GIF89a\x01\x00\x01\x00',
    ];

    for (const payload of adversarialPayloads) {
      const bytes = new TextEncoder().encode(payload);
      try {
        validateAndSanitizeImage(bytes);
        expect.fail(`Expected rejection for payload starting with ${payload.slice(0, 12)}`);
      } catch (err) {
        expect((err as ImageValidationError).code).toBe('INVALID_FILE_TYPE');
        expect((err as ImageValidationError).status).toBe(415);
      }
    }
  });

  it('rejects PNG with corrupted CRC32 checksum', () => {
    const png = createTestPng();
    // Flip a bit inside the IHDR CRC
    png[30] = png[30]! ^ 0xff;
    try {
      validateAndSanitizeImage(png);
      expect.fail('Expected CRC rejection');
    } catch (err) {
      expect((err as ImageValidationError).code).toBe('MALFORMED_IMAGE');
    }
  });

  it('rejects polyglot images with trailing data appended after EOF markers', () => {
    const trailing = new TextEncoder().encode('<script>alert("xss")</script>');

    expect(() => validateAndSanitizeImage(createTestPng({ trailingBytes: trailing }))).toThrow(
      /trailing data/i,
    );
    expect(() => validateAndSanitizeImage(createTestJpeg({ trailingBytes: trailing }))).toThrow(
      /trailing data/i,
    );
    expect(() => validateAndSanitizeImage(createTestWebp({ trailingBytes: trailing }))).toThrow(
      /RIFF header size/i,
    );
  });

  it('rejects decompression bombs exceeding dimension or 32MP decoded pixel limits', () => {
    // Exceeds 8192px single-axis limit
    try {
      validateAndSanitizeImage(createTestPng({ width: 10_000, height: 100 }));
      expect.fail('Expected DIMENSIONS_EXCEEDED');
    } catch (err) {
      expect((err as ImageValidationError).code).toBe('DIMENSIONS_EXCEEDED');
    }

    // Within 8192x8192 but 7000 * 7000 = 49 MP > 32 MP limit
    try {
      validateAndSanitizeImage(createTestPng({ width: 7000, height: 7000 }));
      expect.fail('Expected DIMENSIONS_EXCEEDED');
    } catch (err) {
      expect((err as ImageValidationError).code).toBe('DIMENSIONS_EXCEEDED');
    }
  });

  it('rejects crafted WebP where VP8X claims small canvas but inner VP8L exceeds limits', () => {
    // Build a valid WebP with VP8X + VP8L, then tamper VP8L width to 9000px while VP8X says 10x10
    const crafted = createTestWebp({ width: 10, height: 10, includeExif: true });
    // Locate 'VP8L' FourCC
    const text = new TextDecoder('latin1').decode(crafted);
    const vp8lOffset = text.indexOf('VP8L');
    expect(vp8lOffset).toBeGreaterThan(0);
    const dataStart = vp8lOffset + 8;
    const hugeW = 9000 - 1;
    const h = 10 - 1;
    crafted[dataStart + 1] = hugeW & 0xff;
    crafted[dataStart + 2] = ((hugeW >> 8) & 0x3f) | ((h & 0x03) << 6);

    try {
      validateAndSanitizeImage(crafted);
      expect.fail('Expected DIMENSIONS_EXCEEDED on WebP VP8L inner mismatch');
    } catch (err) {
      expect((err as ImageValidationError).code).toBe('DIMENSIONS_EXCEEDED');
    }
  });
});
