export { createTestJpeg, createTestPng, createTestWebp } from '../../shared/test-images';

interface StoredEntry {
  key: string;
  data: Uint8Array;
  httpMetadata?: R2HTTPMetadata;
  customMetadata?: Record<string, string>;
  uploaded: Date;
  etag: string;
}

export class MockR2Bucket {
  readonly store = new Map<string, StoredEntry>();

  async put(
    key: string,
    value: ArrayBuffer | ArrayBufferView | string | ReadableStream | Blob | null,
    options?: R2PutOptions,
  ): Promise<R2Object | null> {
    if (
      options?.onlyIf &&
      'etagDoesNotMatch' in options.onlyIf &&
      options.onlyIf.etagDoesNotMatch === '*' &&
      this.store.has(key)
    ) {
      return null;
    }

    let bytes: Uint8Array;
    if (value instanceof Uint8Array) {
      bytes = new Uint8Array(value);
    } else if (ArrayBuffer.isView(value)) {
      bytes = new Uint8Array(
        value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength),
      );
    } else if (value instanceof ArrayBuffer) {
      bytes = new Uint8Array(value.slice(0));
    } else if (typeof value === 'string') {
      bytes = new TextEncoder().encode(value);
    } else {
      bytes = new Uint8Array(0);
    }

    const entry: StoredEntry = {
      key,
      data: bytes,
      httpMetadata: options?.httpMetadata as R2HTTPMetadata | undefined,
      customMetadata: options?.customMetadata,
      uploaded: new Date(),
      etag: `"etag-${Date.now()}-${Math.random().toString(16).slice(2)}"`,
    };
    this.store.set(key, entry);
    return this.toR2Object(entry);
  }

  async head(key: string): Promise<R2Object | null> {
    const entry = this.store.get(key);
    return entry ? this.toR2Object(entry) : null;
  }

  async get(key: string): Promise<R2ObjectBody | null> {
    const entry = this.store.get(key);
    if (!entry) return null;
    const base = this.toR2Object(entry);
    const bytes = new Uint8Array(entry.data);
    return {
      ...base,
      body: new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(bytes);
          controller.close();
        },
      }),
      bodyUsed: false,
      arrayBuffer: async () =>
        bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
      text: async () => new TextDecoder().decode(bytes),
      json: async <T>() => JSON.parse(new TextDecoder().decode(bytes)) as T,
      blob: async () => new Blob([bytes]),
      bytes: async () => bytes,
    } as unknown as R2ObjectBody;
  }

  async delete(keys: string | string[]): Promise<void> {
    const list = Array.isArray(keys) ? keys : [keys];
    for (const k of list) {
      this.store.delete(k);
    }
  }

  async list(options?: R2ListOptions): Promise<R2Objects> {
    const prefix = options?.prefix ?? '';
    const limit = options?.limit ?? 1000;
    const matched = Array.from(this.store.values())
      .filter((e) => e.key.startsWith(prefix))
      .slice(0, limit)
      .map((e) => this.toR2Object(e));

    return {
      objects: matched,
      truncated: false,
      delimitedPrefixes: [],
    } as R2Objects;
  }

  private toR2Object(entry: StoredEntry): R2Object {
    return {
      key: entry.key,
      version: 'v1',
      size: entry.data.byteLength,
      etag: entry.etag,
      httpEtag: entry.etag,
      checksums: { toJSON: () => ({}) },
      uploaded: entry.uploaded,
      httpMetadata: entry.httpMetadata,
      customMetadata: entry.customMetadata,
      storageClass: 'Standard',
      writeHttpMetadata: () => {},
    } as unknown as R2Object;
  }
}
