import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Readable } from 'node:stream';

/** Where uploaded bytes live. Swap the driver on deploy (S32) without touching routes. */
export interface StorageDriver {
  put(buf: Buffer, opts: { ext: string }): Promise<string>; // -> storage key (saved in uploads.path)
  stream(key: string): Readable;
  remove(key: string): Promise<void>;
}

/** Keys we generate ourselves: <uuid>.<ext>. Anything else is rejected, so a bad DB value can never escape the dir. */
const KEY_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[a-z0-9]{1,5}$/;

export class LocalDriver implements StorageDriver {
  readonly dir: string;
  constructor(dir = process.env.UPLOAD_DIR ?? './uploads') {
    this.dir = path.resolve(dir);
    fs.mkdirSync(this.dir, { recursive: true }); // created on boot
  }
  private file(key: string): string {
    if (!KEY_RE.test(key)) throw new Error('invalid storage key');
    return path.join(this.dir, key);
  }
  async put(buf: Buffer, { ext }: { ext: string }): Promise<string> {
    const key = `${randomUUID()}.${ext.replace(/[^a-z0-9]/gi, '').toLowerCase()}`;
    await fs.promises.writeFile(this.file(key), buf, { flag: 'wx', mode: 0o640 });
    return key;
  }
  stream(key: string): Readable {
    return fs.createReadStream(this.file(key));
  }
  async remove(key: string): Promise<void> {
    await fs.promises.rm(this.file(key), { force: true });
  }
}

class S3Driver implements StorageDriver {
  put(): Promise<string> { throw new Error('S3 storage driver not implemented yet (S32)'); }
  stream(): Readable { throw new Error('S3 storage driver not implemented yet (S32)'); }
  remove(): Promise<void> { throw new Error('S3 storage driver not implemented yet (S32)'); }
}

let current: StorageDriver | null = null;

/** STORAGE_DRIVER=local (default) | s3. Cached after the first call. */
export function getStorage(): StorageDriver {
  if (current) return current;
  const which = (process.env.STORAGE_DRIVER ?? 'local').toLowerCase();
  if (which === 'local') current = new LocalDriver();
  else if (which === 's3') throw new Error('S3 storage driver not implemented yet (S32)');
  else throw new Error(`Unknown STORAGE_DRIVER "${which}" (use local or s3)`);
  return current;
}

/** Tests only: forget the cached driver so the next getStorage() re-reads the env. */
export function resetStorageForTests(): void {
  current = null;
}

export { S3Driver };
