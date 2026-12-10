/**
 * Reading and writing the zip files behind presets and board packages (fflate, streaming).
 * Reading never extracts anything by the name stored in the zip: the caller decides, per entry, whether
 * to keep it in memory or where on disk it goes, so a crafted zip can't write outside the target folder.
 */
import { createReadStream, closeSync, openSync, writeSync, promises as fs } from 'node:fs';
import { Unzip, UnzipInflate, UnzipPassThrough, Zip, ZipDeflate, type UnzipFile } from 'fflate';

export interface ZipEntry {
  /** Name inside the zip, with forward slashes. */
  name: string;
  /** Bytes to store… */
  data?: Uint8Array;
  /** …or a file on disk to stream in. */
  file?: string;
  /** Store without compressing (videos, pictures: already compressed). */
  store?: boolean;
}

/** Writes a zip next to `dest` and renames it into place when complete. */
export async function writeZip(dest: string, entries: ZipEntry[]): Promise<void> {
  const tmp = `${dest}.${process.pid}.${Date.now()}.tmp`;
  const fh = await fs.open(tmp, 'w');
  let chain: Promise<void> = Promise.resolve();
  let failure: Error | null = null;
  let finish!: () => void;
  const finished = new Promise<void>((r) => (finish = r));
  const zip = new Zip((err, chunk, final) => {
    if (err) {
      failure = err;
      finish();
      return;
    }
    const piece = chunk.slice();
    chain = chain.then(async () => {
      await fh.write(piece);
    });
    if (final) chain.then(finish, (e: unknown) => {
      failure = e instanceof Error ? e : new Error(String(e));
      finish();
    });
  });
  try {
    for (const e of entries) {
      // level 0 still frames the data as deflate blocks, which keeps the zip readable as a stream
      const f = new ZipDeflate(e.name, { level: e.store ? 0 : 6 });
      zip.add(f);
      if (e.data) {
        f.push(e.data, true);
      } else if (e.file) {
        for await (const chunk of createReadStream(e.file, { highWaterMark: 1 << 20 })) {
          f.push(chunk as Uint8Array);
          await chain;
        }
        f.push(new Uint8Array(0), true);
      } else {
        f.push(new Uint8Array(0), true);
      }
      await chain;
      if (failure) throw failure;
    }
    zip.end();
    await finished;
    await chain;
    if (failure) throw failure;
    await fh.sync();
    await fh.close();
    await fs.rename(tmp, dest);
  } catch (err) {
    await fh.close().catch(() => undefined);
    await fs.rm(tmp, { force: true });
    throw err;
  }
}

/** What to do with one entry of a zip being read: keep it in memory, write it to a file, or skip it. */
export type ZipRoute = 'memory' | { file: string } | null;

export interface ReadZipOptions {
  route(name: string): ZipRoute;
  /** Most bytes kept in memory in all (stops with an error beyond this). */
  maxMemory: number;
  /** Most bytes written to disk in all. */
  maxDisk?: number;
  maxEntries: number;
}

export class ZipTooBigError extends Error {}

/** Reads a zip as a stream. Returns the entries kept in memory. */
export async function readZip(src: string, opts: ReadZipOptions): Promise<Map<string, Uint8Array>> {
  const out = new Map<string, Uint8Array>();
  let entries = 0;
  let inMemory = 0;
  let onDisk = 0;
  let failure: Error | null = null;
  const openFds: number[] = [];
  const unzip = new Unzip();
  unzip.register(UnzipInflate);
  unzip.register(UnzipPassThrough);
  unzip.onfile = (file: UnzipFile) => {
    if (failure) return;
    if (++entries > opts.maxEntries) {
      failure = new ZipTooBigError('The file has too many parts.');
      return;
    }
    const route = opts.route(file.name);
    if (!route) return;
    if (route === 'memory') {
      const parts: Uint8Array[] = [];
      file.ondata = (err, data, final) => {
        if (failure) return;
        if (err) {
          failure = err;
          return;
        }
        inMemory += data.length;
        if (inMemory > opts.maxMemory) {
          failure = new ZipTooBigError('The file is too big.');
          return;
        }
        parts.push(data.slice());
        if (final) out.set(file.name, concat(parts));
      };
    } else {
      const fd = openSync(route.file, 'wx');
      openFds.push(fd);
      file.ondata = (err, data, final) => {
        if (failure) return;
        if (err) {
          failure = err;
          return;
        }
        onDisk += data.length;
        if (opts.maxDisk !== undefined && onDisk > opts.maxDisk) {
          failure = new ZipTooBigError('The files inside are too big.');
          return;
        }
        writeSync(fd, data);
        if (final) {
          closeSync(fd);
          openFds.splice(openFds.indexOf(fd), 1);
        }
      };
    }
    file.start();
  };
  try {
    for await (const chunk of createReadStream(src, { highWaterMark: 1 << 20 })) {
      unzip.push(chunk as Uint8Array);
      if (failure) break;
    }
    if (!failure) unzip.push(new Uint8Array(0), true);
  } finally {
    for (const fd of openFds) closeSync(fd);
  }
  if (failure) throw failure;
  return out;
}

function concat(parts: Uint8Array[]): Uint8Array {
  if (parts.length === 1) return parts[0]!;
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

export const textOf = (bytes: Uint8Array | undefined): string | null => (bytes ? new TextDecoder().decode(bytes) : null);
export const bytesOf = (value: unknown): Uint8Array => new TextEncoder().encode(JSON.stringify(value, null, 1));
