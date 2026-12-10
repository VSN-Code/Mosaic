/** Small, made-up files for tests (never the user's real files). */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

/** A w×h PNG with a diagonal gradient between two colours. */
export function gradientPng(w: number, h: number, from: [number, number, number], to: [number, number, number]): Buffer {
  const rows: Buffer[] = [];
  for (let y = 0; y < h; y++) {
    const row = Buffer.alloc(1 + w * 3);
    for (let x = 0; x < w; x++) {
      const t = (x / w + y / h) / 2;
      for (let i = 0; i < 3; i++) row[1 + x * 3 + i] = Math.round(from[i]! + (to[i]! - from[i]!) * t);
    }
    rows.push(row);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

/** An uncompressed .blend (Blender 2.8+ layout) holding only a w×w preview: a blue square on orange. */
export function fakeBlend(w = 32): Buffer {
  const head = Buffer.from('BLENDER-v280', 'latin1');
  const pixels = Buffer.alloc(w * w * 4);
  for (let y = 0; y < w; y++) {
    for (let x = 0; x < w; x++) {
      const inner = x > w / 4 && x < (3 * w) / 4 && y > w / 4 && y < (3 * w) / 4;
      const o = (y * w + x) * 4;
      pixels.set(inner ? [40, 90, 230, 255] : [240, 140, 40, 255], o);
    }
  }
  const data = Buffer.concat([Buffer.alloc(8), pixels]);
  data.writeInt32LE(w, 0);
  data.writeInt32LE(w, 4);
  const bhead = Buffer.alloc(24);
  bhead.write('TEST', 0, 'latin1');
  bhead.writeInt32LE(data.length, 4);
  const end = Buffer.alloc(24);
  end.write('ENDB', 0, 'latin1');
  return Buffer.concat([head, bhead, data, end]);
}

/** A short mono sine-wave WAV that rises and falls in volume. */
export function sineWav(seconds = 1.5, rate = 8000): Buffer {
  const n = Math.round(seconds * rate);
  const data = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) {
    const env = Math.sin((Math.PI * i) / n);
    data.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * env * 30000), i * 2);
  }
  const h = Buffer.alloc(44);
  h.write('RIFF', 0, 'latin1');
  h.writeUInt32LE(36 + data.length, 4);
  h.write('WAVEfmt ', 8, 'latin1');
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36, 'latin1');
  h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

/** A folder of sample project files. Returns its path. */
export function makeProjectFolder(root: string): string {
  rmSync(root, { recursive: true, force: true });
  const dir = join(root, 'Space Project');
  mkdirSync(join(dir, 'Old versions'), { recursive: true });
  writeFileSync(join(dir, 'Concept art.png'), gradientPng(160, 100, [255, 120, 80], [90, 40, 160]));
  writeFileSync(join(dir, 'Moodboard.png'), gradientPng(120, 120, [40, 200, 180], [20, 60, 120]));
  writeFileSync(join(dir, 'Spaceship.blend'), fakeBlend());
  writeFileSync(join(dir, 'Engine hum.wav'), sineWav());
  writeFileSync(join(dir, 'Script notes.txt'), 'Scene 1\nThe ship drifts past the moon.\n\nScene 2\nEngines start.');
  writeFileSync(join(dir, 'Hull.fbx'), Buffer.from('Kaydara FBX Binary  \0'));
  writeFileSync(join(dir, 'Old versions', 'Spaceship_v1.blend'), fakeBlend(16));
  return dir;
}
