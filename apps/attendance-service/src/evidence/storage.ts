import { constants } from 'node:fs';
import {
  lstat,
  mkdir,
  open,
  link,
  unlink,
  opendir,
  realpath,
  readFile,
  writeFile,
  rename,
  statfs,
} from 'node:fs/promises';
import { isAbsolute, join, parse } from 'node:path';
import { MAX_OBJECT, objectPattern } from './crypto.js';

export class PrivateStorage {
  constructor(readonly root: string) {}
  async initialize() {
    if (!isAbsolute(this.root) || parse(this.root).root === this.root)
      throw new Error('Absolute private storage directory required');
    await mkdir(this.root, { recursive: true, mode: 0o700 });
    const stat = await lstat(this.root);
    if (
      !stat.isDirectory() ||
      stat.isSymbolicLink() ||
      stat.mode & 0o077 ||
      (await realpath(this.root)) !== this.root
    )
      throw new Error('Storage must have mode 0700 and no symlink ancestors');
  }
  private path(id: string, suffix = '.evidence') {
    if (!objectPattern.test(id)) throw new Error('Invalid object identifier');
    return join(this.root, id.slice(0, 2), id + suffix);
  }
  private async sync(directory = this.root) {
    const dir = await open(directory, 'r');
    try {
      await dir.sync();
    } finally {
      await dir.close();
    }
  }
  async put(id: string, bytes: Buffer) {
    if (!bytes.length || bytes.length > MAX_OBJECT)
      throw new Error('Invalid object size');
    this.path(id);
    const space = await statfs(this.root, { bigint: true });
    if (space.bavail * space.bsize < BigInt(bytes.length + 64 * 1024 * 1024))
      throw new Error('Private storage reserve exhausted');
    await this.bucket(id.slice(0, 2));
    const part = this.path(id, '.part');
    const file = await open(
      part,
      constants.O_WRONLY |
        constants.O_CREAT |
        constants.O_EXCL |
        constants.O_NOFOLLOW,
      0o600,
    );
    try {
      await file.writeFile(bytes);
      await file.sync();
    } finally {
      await file.close();
    }
    // link publishes a fully synced inode atomically, without replacing any existing object.
    await link(part, this.path(id));
    await this.sync(join(this.root, id.slice(0, 2)));
    await unlink(part);
    await this.sync(join(this.root, id.slice(0, 2)));
  }
  async read(id: string) {
    this.path(id);
    await this.bucket(id.slice(0, 2));
    const file = await open(
      this.path(id),
      constants.O_RDONLY | constants.O_NOFOLLOW,
    );
    try {
      const s = await file.stat();
      if (!s.isFile() || s.size > MAX_OBJECT || s.mode & 0o077)
        throw new Error('Unsafe object');
      return await file.readFile();
    } finally {
      await file.close();
    }
  }
  async delete(id: string) {
    this.path(id);
    await this.bucket(id.slice(0, 2));
    for (const suffix of ['.evidence', '.part']) {
      try {
        await unlink(this.path(id, suffix));
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
      }
    }
    await this.sync(join(this.root, id.slice(0, 2)));
  }
  async discardStaging(id: string) {
    try {
      await unlink(this.path(id, '.part'));
      await this.sync(join(this.root, id.slice(0, 2)));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    }
  }
  async *candidates(shard?: string) {
    const shards = shard
      ? [shard]
      : Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'));
    for (const prefix of shards) {
      await this.bucket(prefix);
      const dir = await opendir(join(this.root, prefix));
      for await (const f of dir) {
        if (
          !/^[0-9a-f]{32}\.(evidence|part)$/u.test(f.name) ||
          !f.name.startsWith(prefix)
        )
          continue;
        const s = await lstat(join(this.root, prefix, f.name));
        if (s.isFile()) yield { id: f.name.slice(0, 32), modified: s.mtimeMs };
      }
    }
  }
  private async bucket(prefix: string) {
    if (!/^[0-9a-f]{2}$/u.test(prefix))
      throw new Error('Invalid storage shard');
    const path = join(this.root, prefix);
    let created = true;
    await mkdir(path, { mode: 0o700 }).catch((e) => {
      created = false;
      if (e.code !== 'EEXIST') throw e;
    });
    if (created) await this.sync();
    const s = await lstat(path);
    if (!s.isDirectory() || s.isSymbolicLink() || s.mode & 0o077)
      throw new Error('Unsafe storage shard');
  }
  async nextShard(advance: boolean) {
    let shard = 0;
    try {
      const s = await readFile(join(this.root, '.reconcile-cursor'), 'utf8');
      if (!/^[0-9a-f]{2}$/u.test(s))
        throw new Error('Invalid reconciliation cursor');
      shard = parseInt(s, 16);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    }
    if (advance) {
      await writeFile(
        join(this.root, '.reconcile-cursor.next'),
        ((shard + 1) % 256).toString(16).padStart(2, '0'),
        { mode: 0o600, flag: 'w' },
      );
      await rename(
        join(this.root, '.reconcile-cursor.next'),
        join(this.root, '.reconcile-cursor'),
      );
      await this.sync();
    }
    return shard.toString(16).padStart(2, '0');
  }
}
