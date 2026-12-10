import { test, expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { join } from 'node:path';
import { launchApp, repoRoot } from './launch';

/** A small solid-colour PNG (each file gets its own colour, so each needs its own thumbnail). */
function png(w: number, h: number, rgb: [number, number, number]): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf: Buffer) => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set(rgb, y * (w * 3 + 1) + 1 + x * 3);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** Builds a workspace with a 2,000-card Home board (plus file cards) before the app starts. */
function seedBigBoard(home: string, count: number, files = 0) {
  const ws = join(home, 'data', 'workspaces', 'My Workspace');
  mkdirSync(join(ws, 'boards'), { recursive: true });
  const t = new Date().toISOString();
  const elements: Record<string, unknown> = {};
  const cols = 50;
  for (let i = 0; i < count; i++) {
    const id = `n${i}`;
    elements[id] = {
      id, type: 'note',
      location: { parentId: null, section: 'canvas', x: (i % cols) * 320, y: Math.floor(i / cols) * 200, index: 0 },
      size: { w: 280, h: null }, zIndex: i + 1, style: {}, locked: false, labels: [], createdAt: t, updatedAt: t,
      content: { html: `<h2>Card ${i}</h2><p>Some text for card <strong>${i}</strong> with a few words.</p><ul><li>one</li><li>two</li></ul>` }
    };
  }
  // file cards below the notes, pointing at real pictures (their thumbnails load only when needed)
  const fileDir = join(home, 'files');
  mkdirSync(fileDir, { recursive: true });
  const top = Math.ceil(count / cols) * 200 + 200;
  for (let i = 0; i < files; i++) {
    const name = `picture-${String(i).padStart(3, '0')}.png`;
    const path = join(fileDir, name);
    writeFileSync(path, png(64, 48, [(i * 37) % 256, (i * 91) % 256, (i * 53) % 256]));
    const id = `f${i}`;
    elements[id] = {
      id, type: 'file',
      location: { parentId: null, section: 'canvas', x: (i % 20) * 240, y: top + Math.floor(i / 20) * 260, index: 0 },
      size: { w: 200, h: null }, zIndex: count + i + 1, style: {}, locked: false, labels: [], createdAt: t, updatedAt: t,
      content: { alias: '', path, name, ext: 'png', size: null, mtime: null, cover: null, shortcut: null }
    };
  }
  writeFileSync(join(ws, 'boards', 'home.json'), JSON.stringify({
    schemaVersion: 1, id: 'home', title: 'Home', icon: null, cover: null, background: null, parentId: null,
    createdAt: t, updatedAt: t, elements
  }));
  writeFileSync(join(ws, 'workspace.json'), JSON.stringify({
    schemaVersion: 1, id: 'ws1', name: 'My Workspace', homeBoardId: 'home', createdAt: t, updatedAt: t
  }));
}

async function measure(page: import('@playwright/test').Page, mode: 'pan' | 'zoom') {
  return page.evaluate(async (m) => {
    const canvas = document.querySelector('[data-testid="canvas"]')!;
    const r = canvas.getBoundingClientRect();
    const times: number[] = [];
    let last = performance.now();
    let frames = 0;
    await new Promise<void>((resolve) => {
      const tick = () => {
        const now = performance.now();
        times.push(now - last);
        last = now;
        const ev = new WheelEvent('wheel', {
          deltaX: m === 'pan' ? 12 : 0, deltaY: m === 'pan' ? 8 : (frames % 40 < 20 ? -30 : 30),
          ctrlKey: m === 'zoom', clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true, cancelable: true
        });
        canvas.dispatchEvent(ev);
        if (++frames < 120) requestAnimationFrame(tick);
        else resolve();
      };
      requestAnimationFrame(tick);
    });
    times.shift();
    times.sort((a, b) => a - b);
    const avg = times.reduce((a, b) => a + b, 0) / times.length;
    return { avg, p95: times[Math.floor(times.length * 0.95)]!, max: times[times.length - 1]! };
  }, mode);
}

test('2,000 cards plus 200 file cards stay smooth', async () => {
  test.setTimeout(120_000);
  const home = join(repoRoot, 'test-output', 'e2e', 'perf');
  const { rmSync } = await import('node:fs');
  rmSync(home, { recursive: true, force: true });
  seedBigBoard(home, 2000, 200);
  const t0 = Date.now();
  const { app, page } = await launchApp('perf', { home });
  await expect(page.locator('[data-canvas-card]').first()).toBeVisible({ timeout: 30_000 });
  const loadMs = Date.now() - t0;
  await page.waitForTimeout(500);

  // 100% zoom: only nearby cards are rendered
  await page.keyboard.press('Control+0');
  await page.waitForTimeout(300);
  const rendered100 = await page.locator('[data-canvas-card]').count();
  const pan100 = await measure(page, 'pan');
  const zoom100 = await measure(page, 'zoom');

  // zoomed all the way out: everything is on screen
  await page.keyboard.press('Control+1');
  await page.waitForTimeout(800);
  const renderedFit = await page.locator('[data-canvas-card]').count();
  const panFit = await measure(page, 'pan');
  // zoomed out this far, file cards show their type instead of loading 200 thumbnails at once
  const thumbsAtFit = await page.locator('.card-file img.file-cover-img').count();

  // zoom in on the file cards (Ctrl+wheel over them): the ones on screen get real thumbnails
  const fb = (await page.locator('[data-canvas-card].card-file').nth(45).boundingBox())!;
  await page.mouse.move(fb.x + fb.width / 2, fb.y + fb.height / 2);
  const t1 = Date.now();
  // until the file cards are about 100 px wide on screen
  for (let i = 0; i < 40; i++) {
    const wide = await page.evaluate(({ x, y }) => {
      const canvas = document.querySelector('[data-testid="canvas"]') ?? document.querySelector('.canvas');
      for (let k = 0; k < 5; k++) {
        canvas!.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, ctrlKey: true, clientX: x, clientY: y, bubbles: true, cancelable: true }));
      }
      const f = document.querySelector('[data-canvas-card].card-file') as HTMLElement | null;
      return f ? f.getBoundingClientRect().width : 0;
    }, { x: fb.x + fb.width / 2, y: fb.y + fb.height / 2 });
    await page.waitForTimeout(30);
    if (wide > 100) break;
  }
  const shownFiles = page.locator('[data-canvas-card].card-file');
  await expect.poll(async () => shownFiles.count(), { timeout: 15_000 }).toBeGreaterThan(0);
  await expect.poll(async () => page.locator('.card-file img.file-cover-img').count(), { timeout: 20_000 }).toBeGreaterThan(0);
  const thumbsMs = Date.now() - t1;
  const panFiles = await measure(page, 'pan');
  const renderedFiles = await shownFiles.count();

  const report = { loadMs, rendered100, renderedFit, pan100, zoom100, panFit, thumbsAtFit, thumbsMs, renderedFiles, panFiles };
  console.log('PERF', JSON.stringify(report, null, 1));
  writeFileSync(join(repoRoot, 'test-output', 'perf-report.json'), JSON.stringify(report, null, 2));
  await app.close();

  expect(rendered100).toBeLessThan(400);
  expect(pan100.p95).toBeLessThan(34);
  expect(zoom100.p95).toBeLessThan(34);
  expect(panFit.p95).toBeLessThan(34);
  expect(thumbsAtFit).toBe(0);
  expect(panFiles.p95).toBeLessThan(34);
});
