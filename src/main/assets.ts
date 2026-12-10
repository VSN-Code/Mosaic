import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { extname, join } from 'node:path';
import { exists, writeFileAtomic } from './fsutil';
import { isCloudOnly } from './cloud';

/** Image types Mosaic stores as assets. */
export const IMAGE_EXTS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'svg', 'ico'] as const;
export { ASSET_NAME } from '@shared/api';
export const MAX_IMAGE_BYTES = 100 * 1024 * 1024;

const MIME_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'image/bmp': 'bmp',
  'image/svg+xml': 'svg',
  'image/x-icon': 'ico',
  'image/vnd.microsoft.icon': 'ico'
};

export function extForMime(mime: string): string | null {
  return MIME_EXT[mime.split(';')[0]!.trim().toLowerCase()] ?? null;
}

export function normalizeExt(ext: string): string | null {
  const e = ext.replace(/^\./, '').toLowerCase();
  if (e === 'jpeg') return 'jpg';
  return (IMAGE_EXTS as readonly string[]).includes(e) ? e : null;
}

/** Stores bytes under a content hash, so the same picture is only kept once. Never overwrites. */
export async function saveAssetBuffer(assetsDir: string, bytes: Uint8Array, ext: string): Promise<string> {
  const e = normalizeExt(ext);
  if (!e) throw new Error(`Unsupported image type: ${ext}`);
  if (bytes.byteLength > MAX_IMAGE_BYTES) throw new Error('Image is too large (over 100 MB)');
  const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 32);
  const name = `${hash}.${e}`;
  const file = join(assetsDir, name);
  if (!(await exists(file))) {
    await fs.mkdir(assetsDir, { recursive: true });
    await writeFileAtomic(file, bytes);
  }
  return name;
}

/** Kept for callers: true when a file is only in the cloud (and reading it would download it). */
export const isCloudPlaceholder = (path: string): Promise<boolean> => isCloudOnly(path, true);

export type ImportResult = { path: string; asset?: string; skipped?: 'cloud' | 'type' | 'size' | 'error' };

/** Copies image files the user chose into the workspace. The originals are only read, never changed. */
export async function importImageFiles(assetsDir: string, paths: string[]): Promise<ImportResult[]> {
  const out: ImportResult[] = [];
  for (const p of paths) {
    const ext = normalizeExt(extname(p));
    if (!ext) {
      out.push({ path: p, skipped: 'type' });
      continue;
    }
    try {
      const st = await fs.stat(p);
      if (!st.isFile()) {
        out.push({ path: p, skipped: 'type' });
        continue;
      }
      if (st.size > MAX_IMAGE_BYTES) {
        out.push({ path: p, skipped: 'size' });
        continue;
      }
      if (await isCloudPlaceholder(p)) {
        out.push({ path: p, skipped: 'cloud' });
        continue;
      }
      const bytes = await fs.readFile(p);
      out.push({ path: p, asset: await saveAssetBuffer(assetsDir, bytes, ext) });
    } catch {
      out.push({ path: p, skipped: 'error' });
    }
  }
  return out;
}
