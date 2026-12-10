/**
 * Lets the window play or show a file from disk (hover previews, video frames, waveforms) without
 * giving it general file access: each allowed file gets a random token, and only tokens work.
 */
import { caseKey } from '@shared/osPath';
import { randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { baseName, extOf, normPath } from '@shared/pathRoots';
import { WEB_AUDIO, WEB_IMAGE, WEB_VIDEO, isTextLike } from '@shared/fileTypes';
import { isCloudOnly } from './cloud';

export const FILE_SCHEME = 'mosaic-file';
const TOKEN = /^[a-f0-9]{32}$/;

export class MediaAccess {
  private byToken = new Map<string, string>();
  private byPath = new Map<string, string>();

  /** A URL the window can load the file from, or null when it isn't a playable type or isn't on this PC. */
  async urlFor(path: string): Promise<string | null> {
    const p = normPath(path);
    const ext = extOf(p);
    if (!WEB_IMAGE.has(ext) && !WEB_VIDEO.has(ext) && !WEB_AUDIO.has(ext)) return null;
    const st = await fs.stat(p).catch(() => null);
    if (!st?.isFile()) return null;
    if (await isCloudOnly(p, true)) return null;
    const key = caseKey(p);
    let token = this.byPath.get(key);
    if (!token) {
      token = randomBytes(16).toString('hex');
      this.byPath.set(key, token);
      this.byToken.set(token, p);
    }
    return `${FILE_SCHEME}://f/${token}/${encodeURIComponent(baseName(p))}`;
  }

  pathFor(url: string): string | null {
    const m = /^\/([a-f0-9]+)(?:\/|$)/.exec(new URL(url).pathname);
    if (!m || !TOKEN.test(m[1]!)) return null;
    return this.byToken.get(m[1]!) ?? null;
  }
}

/** First few kilobytes of a text file, for the hover preview. Never reads cloud-only files. */
export async function textHead(path: string, maxBytes = 8192): Promise<string> {
  const p = normPath(path);
  if (!isTextLike(extOf(p))) return '';
  if (await isCloudOnly(p, true)) return '';
  const fh = await fs.open(p, 'r');
  try {
    const buf = Buffer.alloc(maxBytes);
    const { bytesRead } = await fh.read(buf, 0, maxBytes, 0);
    const bytes = buf.subarray(0, bytesRead);
    if (bytes.includes(0)) return '';
    return bytes.toString('utf8').replace(/^\uFEFF/, '');
  } finally {
    await fh.close();
  }
}
