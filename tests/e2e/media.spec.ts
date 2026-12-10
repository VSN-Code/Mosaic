import { test, expect } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { launchApp, repoRoot } from './launch';

// 4x3 red PNG
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAQAAAADCAIAAAA7ljmRAAAAEklEQVR4nGP4z8AARwyMDJg8AJ0hBfvz6pSSAAAAAElFTkSuQmCC',
  'base64'
);

let server: Server;
let base = '';
test.beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.url === '/pic.png') {
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(PNG);
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<html><head><title>x</title>
      <meta property="og:title" content="Packaging ideas &amp; more">
      <meta property="og:description" content="A page about thumbnails.">
      <meta property="og:site_name" content="Test Site">
      <meta property="og:image" content="/pic.png"></head></html>`);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
test.afterAll(() => server.close());

test('pasted pictures and links become cards', async () => {
  const { app, page, home } = await launchApp('media');
  await expect(page.getByTestId('board-title')).toHaveText('Home', { timeout: 20_000 });
  const box = (await page.getByTestId('canvas').boundingBox())!;

  // picture on the clipboard -> image card, served from the workspace
  // (a paste event carrying a picture file, as Chromium delivers a copied screenshot)
  await page.mouse.move(box.x + 200, box.y + 200);
  await page.evaluate((b64) => {
    const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], 'image.png', { type: 'image/png' }));
    document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, PNG.toString('base64'));
  const img = page.locator('[data-canvas-card].card-image img');
  await expect(img).toHaveCount(1);
  await expect.poll(() => img.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(4);
  const assets = readdirSync(join(home, 'data', 'workspaces', 'My Workspace', 'assets'));
  expect(assets.some((a) => a.endsWith('.png'))).toBe(true);

  // caption
  await page.locator('[data-canvas-card].card-image').dblclick();
  await page.keyboard.type('Red test');
  await page.keyboard.press('Enter');
  await expect(page.locator('.card-image figcaption')).toHaveText('Red test');

  // crop the left half
  await page.locator('[data-canvas-card].card-image').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Crop image…' }).click();
  const handle = (await page.locator('.crop-handle.se').boundingBox())!;
  const stage = (await page.locator('.crop-box').boundingBox())!;
  await page.mouse.move(handle.x + 7, handle.y + 7);
  await page.mouse.down();
  await page.mouse.move(stage.x + stage.width / 2, handle.y + 7, { steps: 5 });
  await page.mouse.up();
  await page.getByRole('button', { name: 'Crop', exact: true }).click();
  const frame = page.locator('.card-image .image-frame');
  await expect.poll(async () => {
    const fb = (await frame.boundingBox())!;
    return fb.width / fb.height;
  }).toBeLessThan(1.1); // was 4:3, now about 2:3

  // paste a link -> link card that fills in its preview
  await app.evaluate(({ clipboard }, url) => clipboard.writeText(url), `${base}/article`);
  await page.mouse.move(box.x + 700, box.y + 200);
  await page.keyboard.press('Control+v');
  const link = page.locator('[data-canvas-card].card-link');
  await expect(link).toHaveCount(1);
  await expect(link.locator('.link-title')).toHaveText('Packaging ideas & more', { timeout: 10_000 });
  await expect(link.locator('.link-desc')).toHaveText('A page about thumbnails.');
  await expect.poll(() => link.locator('.link-image img').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(4);
  await page.screenshot({ path: join(repoRoot, 'test-output', 'shots', 'phase2-media.png') });

  // one undo removes the link with its preview
  await page.keyboard.press('Control+z');
  await expect(link).toHaveCount(0);
  await app.close();
});
