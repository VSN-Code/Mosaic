/**
 * Reads the small preview picture Blender stores inside every .blend file (the "TEST" block),
 * without needing Blender. Handles plain, gzip- and zstd-compressed files and old and new (5.x) headers.
 * Only the first part of the file is read.
 */
import { createReadStream } from 'node:fs';
import { createGunzip, createZstdDecompress } from 'node:zlib';
import type { Readable } from 'node:stream';

const MAX_HEAD = 4 * 1024 * 1024; // the preview sits near the start; never read more than this

export interface BlendPreview {
  width: number;
  height: number;
  /** Top-down BGRA pixels, ready for nativeImage.createFromBitmap. */
  bgra: Buffer;
}

async function readHead(path: string): Promise<Buffer> {
  const magic = await new Promise<Buffer>((resolve, reject) => {
    const s = createReadStream(path, { start: 0, end: 3 });
    const parts: Buffer[] = [];
    s.on('data', (c) => parts.push(c as Buffer));
    s.on('end', () => resolve(Buffer.concat(parts)));
    s.on('error', reject);
  });
  let stream: Readable = createReadStream(path);
  if (magic[0] === 0x1f && magic[1] === 0x8b) stream = stream.pipe(createGunzip());
  else if (magic.readUInt32LE(0) === 0xfd2fb528) stream = stream.pipe(createZstdDecompress());
  const parts: Buffer[] = [];
  let size = 0;
  return new Promise<Buffer>((resolve, reject) => {
    const done = () => {
      stream.removeAllListeners('data');
      stream.destroy();
      resolve(Buffer.concat(parts));
    };
    stream.on('data', (c: Buffer) => {
      parts.push(c);
      size += c.length;
      if (size >= MAX_HEAD) done();
    });
    stream.on('end', done);
    stream.on('error', (err) => (size > 0 ? done() : reject(err)));
  });
}

function pixelsAt(buf: Buffer, dataStart: number, declaredLen: number): BlendPreview | null {
  if (dataStart + 8 > buf.length) return null;
  const w = buf.readInt32LE(dataStart);
  const h = buf.readInt32LE(dataStart + 4);
  if (w < 1 || h < 1 || w > 2048 || h > 2048) return null;
  const bytes = w * h * 4;
  if (declaredLen >= 0 && declaredLen !== bytes + 8) return null;
  const start = dataStart + 8;
  if (start + bytes > buf.length) return null;
  // stored bottom-up RGBA -> top-down BGRA
  const out = Buffer.alloc(bytes);
  for (let y = 0; y < h; y++) {
    const src = start + (h - 1 - y) * w * 4;
    const dst = y * w * 4;
    for (let x = 0; x < w * 4; x += 4) {
      out[dst + x] = buf[src + x + 2]!;
      out[dst + x + 1] = buf[src + x + 1]!;
      out[dst + x + 2] = buf[src + x]!;
      out[dst + x + 3] = buf[src + x + 3]!;
    }
  }
  return { width: w, height: h, bgra: out };
}

/** Finds the preview in an (already decompressed) start of a .blend file. */
export function findPreview(buf: Buffer): BlendPreview | null {
  if (buf.length < 12 || buf.toString('latin1', 0, 7) !== 'BLENDER') return null;
  const tag = Buffer.from('TEST', 'latin1');
  let at = buf.indexOf(tag, 12);
  while (at >= 0) {
    // the block header layout depends on the Blender version, so try each known one
    const tries: [number, number][] = [];
    if (at + 32 <= buf.length) tries.push([at + 32, Number(buf.readBigInt64LE(at + 16))]); // 5.x
    if (at + 24 <= buf.length) tries.push([at + 24, buf.readInt32LE(at + 4)]); // 64-bit
    if (at + 20 <= buf.length) tries.push([at + 20, buf.readInt32LE(at + 4)]); // 32-bit
    for (const [start, len] of tries) {
      const p = pixelsAt(buf, start, len);
      if (p) return p;
    }
    at = buf.indexOf(tag, at + 4);
  }
  return null;
}

export async function readBlendPreview(path: string): Promise<BlendPreview | null> {
  try {
    return findPreview(await readHead(path));
  } catch {
    return null;
  }
}
