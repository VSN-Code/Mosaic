/**
 * Real thumbnails for file cards, cached in data/cache/thumbnails.
 * Sources: Windows' own thumbnails (pictures, videos, PDFs when a viewer provides them),
 * Blender's embedded preview, or a picture the window made itself (audio waveforms, video frames).
 * Cloud-only files are skipped, so nothing is ever downloaded just to draw a cover.
 */
import { nativeImage } from 'electron';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { extOf, normPath } from '@shared/pathRoots';
import { fileCategory } from '@shared/fileTypes';
import { readBlendPreview } from './blendPreview';
import { isCloudOnly } from './cloud';
import { exists, writeFileAtomic } from './fsutil';

export const THUMB_NAME = /^[a-f0-9]{40}\.png$/;
export const THUMB_SIZE = 320;
const MAX_STORED = 4 * 1024 * 1024;

/** Kinds Windows can usually make a thumbnail for. Others go straight to the generic cover. */
const SHELL_KINDS = new Set(['image', 'video', 'pdf', 'doc', 'slides', 'sheet', 'model3d', 'project', 'font']);

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([p, new Promise<T>((_, reject) => setTimeout(() => reject(new Error('timeout')), ms))]);
}

export class Thumbnails {
  private inflight = new Map<string, Promise<string | null>>();
  /** Files we already know have no thumbnail (key -> when we tried). */
  private misses = new Map<string, number>();
  private running = 0;
  private queue: (() => void)[] = [];

  constructor(private readonly dir: string) {}

  private async key(path: string): Promise<{ key: string; mtime: number } | null> {
    try {
      const st = await fs.stat(path);
      if (!st.isFile()) return null;
      const id = `${normPath(path).toLowerCase()}|${st.size}|${Math.round(st.mtimeMs)}|${THUMB_SIZE}`;
      return { key: `${createHash('sha1').update(id).digest('hex')}.png`, mtime: st.mtimeMs };
    } catch {
      return null;
    }
  }

  private async slot<T>(fn: () => Promise<T>): Promise<T> {
    if (this.running >= 3) await new Promise<void>((r) => this.queue.push(r));
    this.running++;
    try {
      return await fn();
    } finally {
      this.running--;
      this.queue.shift()?.();
    }
  }

  /** Name of a cached thumbnail for the file, making it if needed; null when there is none. */
  async get(path: string): Promise<string | null> {
    const k = await this.key(path);
    if (!k) return null;
    if (await exists(join(this.dir, k.key))) return k.key;
    const missAt = this.misses.get(k.key);
    if (missAt && Date.now() - missAt < 10 * 60_000) return null;
    const running = this.inflight.get(k.key);
    if (running) return running;
    const p = this.slot(() => this.make(path, k.key))
      .catch(() => null)
      .then((name) => {
        if (!name) this.misses.set(k.key, Date.now());
        return name;
      })
      .finally(() => this.inflight.delete(k.key));
    this.inflight.set(k.key, p);
    return p;
  }

  private async make(path: string, key: string): Promise<string | null> {
    if (await isCloudOnly(path, true)) return null;
    const cat = fileCategory(extOf(path));
    let img: Electron.NativeImage | null = null;
    if (cat === 'blend') {
      const p = await readBlendPreview(path);
      if (p) img = nativeImage.createFromBitmap(p.bgra, { width: p.width, height: p.height });
    } else if (SHELL_KINDS.has(cat) && process.platform === 'win32') {
      try {
        img = await withTimeout(nativeImage.createThumbnailFromPath(path, { width: THUMB_SIZE, height: THUMB_SIZE }), 15_000);
      } catch {
        img = null;
      }
    }
    if (!img || img.isEmpty()) return null;
    await this.write(key, img.toPNG());
    return key;
  }

  private async write(key: string, png: Buffer): Promise<void> {
    await fs.mkdir(this.dir, { recursive: true });
    await writeFileAtomic(join(this.dir, key), png);
    this.misses.delete(key);
  }

  /** Keeps a thumbnail the window made itself (e.g. an audio waveform). */
  async store(path: string, png: Uint8Array): Promise<string | null> {
    if (png.byteLength > MAX_STORED || png.byteLength < 8) throw new Error('Bad thumbnail');
    const sig = [0x89, 0x50, 0x4e, 0x47];
    if (!sig.every((b, i) => png[i] === b)) throw new Error('Thumbnail must be a PNG');
    const k = await this.key(path);
    if (!k) return null;
    await this.write(k.key, Buffer.from(png));
    return k.key;
  }
}
