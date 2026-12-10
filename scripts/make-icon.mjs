// Writes build/icon.ico (the program's icon in Explorer, the taskbar and the installer) from the same
// drawing the app uses for its window and tray icon (src/main/appIcon.ts). Run as part of `npm run dist`.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const server = await createServer({ root, configFile: false, logLevel: 'error', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
try {
  const { appIconPng } = await server.ssrLoadModule('/src/main/appIcon.ts');
  const sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256];
  const images = sizes.map((s) => appIconPng(s));
  // ICO: header, one 16-byte entry per size, then the PNG data (PNG-in-ICO works on every Windows we support)
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(sizes.length, 4);
  let offset = 6 + 16 * sizes.length;
  const entries = sizes.map((s, i) => {
    const e = Buffer.alloc(16);
    e[0] = s >= 256 ? 0 : s;
    e[1] = s >= 256 ? 0 : s;
    e.writeUInt16LE(1, 4); // colour planes
    e.writeUInt16LE(32, 6); // bits per pixel
    e.writeUInt32LE(images[i].length, 8);
    e.writeUInt32LE(offset, 12);
    offset += images[i].length;
    return e;
  });
  mkdirSync(resolve(root, 'build'), { recursive: true });
  writeFileSync(resolve(root, 'build/icon.ico'), Buffer.concat([header, ...entries, ...images]));
  writeFileSync(resolve(root, 'build/icon.png'), images[images.length - 1]);
  console.log('icon written: build/icon.ico');
} finally {
  await server.close();
}
