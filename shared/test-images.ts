// Pure binary PNG, JPEG, and WebP test image builders shared by client and worker test suites.

const CRC_TABLE = (() => {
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

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = CRC_TABLE[(crc ^ bytes[i]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function uint32BE(n: number): Uint8Array<ArrayBuffer> {
  return new Uint8Array([(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff]);
}

function uint32LE(n: number): Uint8Array<ArrayBuffer> {
  return new Uint8Array([n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff]);
}

function concat(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  let total = 0;
  for (const p of parts) total += p.byteLength;
  const out = new Uint8Array(new ArrayBuffer(total));
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.byteLength;
  }
  return out;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array<ArrayBuffer> {
  const typeBytes = new TextEncoder().encode(type);
  const crcInput = concat(typeBytes, data);
  return concat(uint32BE(data.byteLength), typeBytes, data, uint32BE(crc32(crcInput)));
}

export function createTestPng(options?: {
  width?: number;
  height?: number;
  includeTextChunk?: boolean;
  includeExifChunk?: boolean;
  trailingBytes?: Uint8Array;
}): Uint8Array<ArrayBuffer> {
  const width = options?.width ?? 16;
  const height = options?.height ?? 12;
  const signature = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  const ihdrData = new Uint8Array(13);
  ihdrData.set(uint32BE(width), 0);
  ihdrData.set(uint32BE(height), 4);
  ihdrData[8] = 8;
  ihdrData[9] = 6;
  ihdrData[10] = 0;
  ihdrData[11] = 0;
  ihdrData[12] = 0;

  const chunks: Uint8Array[] = [signature, pngChunk('IHDR', ihdrData)];

  if (options?.includeTextChunk) {
    chunks.push(pngChunk('tEXt', new TextEncoder().encode('Comment\0Secret camera info')));
  }
  if (options?.includeExifChunk) {
    chunks.push(pngChunk('eXIf', new TextEncoder().encode('MM\x00*\x00\x00\x00\x08GPS')));
  }

  chunks.push(pngChunk('IDAT', new Uint8Array([0x78, 0x9c, 0x63, 0x00, 0x00, 0x00, 0x02, 0x00, 0x01])));
  chunks.push(pngChunk('IEND', new Uint8Array(0)));

  if (options?.trailingBytes) {
    chunks.push(options.trailingBytes);
  }

  return concat(...chunks);
}

export function createTestJpeg(options?: {
  width?: number;
  height?: number;
  includeExif?: boolean;
  includeComment?: boolean;
  trailingBytes?: Uint8Array;
}): Uint8Array<ArrayBuffer> {
  const width = options?.width ?? 320;
  const height = options?.height ?? 240;

  const parts: Uint8Array[] = [new Uint8Array([0xff, 0xd8])];

  parts.push(
    new Uint8Array([
      0xff, 0xe0, 0x00, 0x10,
      0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00,
      0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
    ]),
  );

  if (options?.includeExif) {
    const exifPayload = new TextEncoder().encode('Exif\0\0GPS_COORDS_40.7128');
    const len = exifPayload.byteLength + 2;
    parts.push(new Uint8Array([0xff, 0xe1, (len >> 8) & 0xff, len & 0xff]), exifPayload);
  }

  if (options?.includeComment) {
    const comment = new TextEncoder().encode('Created on private laptop');
    const len = comment.byteLength + 2;
    parts.push(new Uint8Array([0xff, 0xfe, (len >> 8) & 0xff, len & 0xff]), comment);
  }

  parts.push(
    new Uint8Array([
      0xff, 0xc0, 0x00, 0x11, 0x08,
      (height >> 8) & 0xff, height & 0xff,
      (width >> 8) & 0xff, width & 0xff,
      0x03,
      0x01, 0x11, 0x00,
      0x02, 0x11, 0x01,
      0x03, 0x11, 0x01,
    ]),
  );

  parts.push(
    new Uint8Array([
      0xff, 0xda, 0x00, 0x0c, 0x03,
      0x01, 0x00, 0x02, 0x11, 0x03, 0x11,
      0x00, 0x3f, 0x00,
      0xab, 0xff, 0x00, 0xcd, 0x12,
    ]),
  );

  parts.push(new Uint8Array([0xff, 0xd9]));

  if (options?.trailingBytes) {
    parts.push(options.trailingBytes);
  }

  return concat(...parts);
}

export function createTestWebp(options?: {
  width?: number;
  height?: number;
  includeExif?: boolean;
  includeXmp?: boolean;
  trailingBytes?: Uint8Array;
}): Uint8Array<ArrayBuffer> {
  const width = options?.width ?? 100;
  const height = options?.height ?? 80;

  const chunks: Uint8Array[] = [];

  if (options?.includeExif || options?.includeXmp) {
    const vp8xData = new Uint8Array(10);
    let flags = 0;
    if (options.includeExif) flags |= 0x08;
    if (options.includeXmp) flags |= 0x04;
    vp8xData[0] = flags;
    const wMinus1 = width - 1;
    const hMinus1 = height - 1;
    vp8xData[4] = wMinus1 & 0xff;
    vp8xData[5] = (wMinus1 >> 8) & 0xff;
    vp8xData[6] = (wMinus1 >> 16) & 0xff;
    vp8xData[7] = hMinus1 & 0xff;
    vp8xData[8] = (hMinus1 >> 8) & 0xff;
    vp8xData[9] = (hMinus1 >> 16) & 0xff;
    chunks.push(concat(new TextEncoder().encode('VP8X'), uint32LE(10), vp8xData));
  }

  const wM1 = width - 1;
  const hM1 = height - 1;
  const vp8lData = new Uint8Array([
    0x2f,
    wM1 & 0xff,
    ((wM1 >> 8) & 0x3f) | ((hM1 & 0x03) << 6),
    (hM1 >> 2) & 0xff,
    (hM1 >> 10) & 0x0f,
    0x00,
  ]);
  chunks.push(concat(new TextEncoder().encode('VP8L'), uint32LE(vp8lData.byteLength), vp8lData));

  if (options?.includeExif) {
    const exif = new TextEncoder().encode('EXIF_SECRET_DATA');
    chunks.push(concat(new TextEncoder().encode('EXIF'), uint32LE(exif.byteLength), exif));
  }
  if (options?.includeXmp) {
    const xmp = new TextEncoder().encode('<x:xmpmeta>author</x:xmpmeta>');
    const pad = xmp.byteLength & 1 ? new Uint8Array([0]) : new Uint8Array(0);
    chunks.push(concat(new TextEncoder().encode('XMP '), uint32LE(xmp.byteLength), xmp, pad));
  }

  const body = concat(new TextEncoder().encode('WEBP'), ...chunks);
  const riff = concat(new TextEncoder().encode('RIFF'), uint32LE(body.byteLength), body);
  return options?.trailingBytes ? concat(riff, options.trailingBytes) : riff;
}
