import { crc32, deflateSync } from 'node:zlib';

/** The four tiles of the Mosaic mark (top-left, top-right, bottom-left, bottom-right). */
const TILES: [number, number, number][] = [
  [124, 140, 255],
  [255, 176, 74],
  [72, 196, 150],
  [255, 106, 140]
];

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body) >>> 0);
  return Buffer.concat([len, body, crc]);
}

/** Encodes RGBA pixels as a PNG. */
export function encodePng(width: number, height: number, rgba: Uint8Array): Buffer {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    Buffer.from(rgba.buffer, rgba.byteOffset + y * width * 4, width * 4).copy(raw, y * (width * 4 + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

/**
 * The app's icon, drawn in code so no picture file has to ship: four rounded tiles in a 2×2 grid.
 * Edges are smoothed by sampling each pixel 4×4 times.
 */
export function appIconPng(size: number): Buffer {
  const px = new Uint8Array(size * size * 4);
  const gap = Math.max(1, size * 0.08);
  const tile = (size - gap) / 2;
  const r = tile * 0.28;
  const inTile = (x: number, y: number): number => {
    const col = x < tile ? 0 : x >= tile + gap ? 1 : -1;
    const row = y < tile ? 0 : y >= tile + gap ? 1 : -1;
    if (col < 0 || row < 0) return -1;
    const lx = x - col * (tile + gap);
    const ly = y - row * (tile + gap);
    const cx = Math.min(Math.max(lx, r), tile - r);
    const cy = Math.min(Math.max(ly, r), tile - r);
    if ((lx - cx) ** 2 + (ly - cy) ** 2 > r * r) return -1;
    return row * 2 + col;
  };
  const S = 4;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const acc = [0, 0, 0, 0];
      let hits = 0;
      for (let sy = 0; sy < S; sy++) {
        for (let sx = 0; sx < S; sx++) {
          const t = inTile(x + (sx + 0.5) / S, y + (sy + 0.5) / S);
          if (t < 0) continue;
          const c = TILES[t]!;
          acc[0]! += c[0];
          acc[1]! += c[1];
          acc[2]! += c[2];
          hits++;
        }
      }
      const i = (y * size + x) * 4;
      if (!hits) continue;
      px[i] = Math.round(acc[0]! / hits);
      px[i + 1] = Math.round(acc[1]! / hits);
      px[i + 2] = Math.round(acc[2]! / hits);
      px[i + 3] = Math.round((255 * hits) / (S * S));
    }
  }
  return encodePng(size, size, px);
}
