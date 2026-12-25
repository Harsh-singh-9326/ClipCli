import fs from 'node:fs/promises';
import path from 'node:path';
import { IMAGE_ID_REGEX } from '../../shared/constants';

export class DiskImageStore {
  private readonly baseDir: string;

  constructor(storageDir: string) {
    this.baseDir = path.resolve(storageDir);
  }

  async ensureDirectory(): Promise<void> {
    await fs.mkdir(this.baseDir, { recursive: true, mode: 0o700 });
  }

  private resolveSafePath(id: string): string {
    if (!IMAGE_ID_REGEX.test(id)) {
      throw new Error('Invalid image identifier.');
    }
    const target = path.resolve(this.baseDir, id);
    if (!target.startsWith(`${this.baseDir}${path.sep}`)) {
      throw new Error('Path traversal attempt blocked.');
    }
    return target;
  }

  /**
   * Atomically writes validated image bytes via a temporary file + rename
   * so partial failures never leave corrupt files behind.
   */
  async writeImage(id: string, bytes: Uint8Array): Promise<void> {
    const finalPath = this.resolveSafePath(id);
    const tmpPath = path.resolve(this.baseDir, `.${id}.${Date.now()}.tmp`);
    try {
      await fs.writeFile(tmpPath, bytes, { mode: 0o600, flag: 'wx' });
      await fs.rename(tmpPath, finalPath);
    } catch (err) {
      await fs.unlink(tmpPath).catch(() => {});
      throw err;
    }
  }

  async readImage(id: string): Promise<Buffer | null> {
    const target = this.resolveSafePath(id);
    try {
      return await fs.readFile(target);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        return null;
      }
      throw err;
    }
  }

  async exists(id: string): Promise<boolean> {
    const target = this.resolveSafePath(id);
    try {
      await fs.access(target);
      return true;
    } catch {
      return false;
    }
  }

  async deleteImage(id: string): Promise<void> {
    const target = this.resolveSafePath(id);
    await fs.unlink(target).catch((err: NodeJS.ErrnoException) => {
      if (err.code !== 'ENOENT') throw err;
    });
  }

  /**
   * Removes orphaned files not present in activeIds and stale .tmp files older than 10 minutes.
   */
  async sweepOrphans(activeIds: Set<string>): Promise<number> {
    let removed = 0;
    const entries = await fs.readdir(this.baseDir, { withFileTypes: true }).catch(() => []);
    const staleCutoffMs = Date.now() - 10 * 60 * 1000;

    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const fullPath = path.join(this.baseDir, entry.name);

      if (entry.name.endsWith('.tmp')) {
        const stat = await fs.stat(fullPath).catch(() => null);
        if (stat && stat.mtimeMs < staleCutoffMs) {
          await fs.unlink(fullPath).catch(() => {});
          removed += 1;
        }
        continue;
      }

      if (IMAGE_ID_REGEX.test(entry.name) && !activeIds.has(entry.name)) {
        await fs.unlink(fullPath).catch(() => {});
        removed += 1;
      }
    }

    return removed;
  }
}
