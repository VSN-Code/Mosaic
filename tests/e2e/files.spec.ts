import { test, expect, type Page } from '@playwright/test';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launchApp, repoRoot } from './launch';
import { makeProjectFolder } from './fixtures';
import type { MosaicApi } from '../../src/shared/api';

declare global {
  interface Window {
    mosaic: MosaicApi;
  }
}

const shots = join(repoRoot, 'test-output', 'shots');

async function pasteText(page: Page, text: string) {
  await page.evaluate((t) => {
    const dt = new DataTransfer();
    dt.setData('text/plain', t);
    document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, text);
}

test('folders and files become cards with covers, contents and previews', async () => {
  const dir = makeProjectFolder(join(repoRoot, 'test-output', 'e2e', 'files-fixture'));
  const { app, page } = await launchApp('files');
  await expect(page.getByTestId('board-title')).toHaveText('Home', { timeout: 20_000 });
  const box = (await page.getByTestId('canvas').boundingBox())!;

  // pasting paths (as text, one per line) adds a folder card and file cards
  await page.mouse.move(box.x + 120, box.y + 120);
  await pasteText(page, [dir, join(dir, 'Spaceship.blend'), join(dir, 'Engine hum.wav'), join(dir, 'Script notes.txt'), join(dir, 'Hull.fbx')].join('\r\n'));
  await expect(page.locator('[data-canvas-card].card-folder')).toHaveCount(1);
  await expect(page.locator('[data-canvas-card].card-file')).toHaveCount(4);

  // the folder card counts what's inside and peeks at the pictures
  const folder = page.locator('[data-canvas-card].card-folder');
  await expect(folder.locator('.file-sub')).toContainText('7 items', { timeout: 15_000 });
  await expect(folder.locator('.file-sub')).toContainText('KB', { timeout: 15_000 });
  await expect.poll(() => folder.locator('.peek-grid img').count(), { timeout: 15_000 }).toBeGreaterThanOrEqual(3);

  // the .blend card shows Blender's own preview picture; the .fbx gets a generic 3D cover
  const blend = page.locator('[data-canvas-card].card-file', { hasText: 'Spaceship.blend' });
  await expect(blend.locator('img.file-cover-img')).toHaveAttribute('src', /^mosaic-thumb:/, { timeout: 15_000 });
  await expect.poll(() => blend.locator('img.file-cover-img').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(32);
  await expect(page.locator('[data-canvas-card].card-file', { hasText: 'Hull.fbx' }).locator('.type-cover')).toHaveAttribute('data-category', 'model3d');

  // the sound gets a waveform cover drawn by the app
  const wav = page.locator('[data-canvas-card].card-file', { hasText: 'Engine hum.wav' });
  await expect(wav.locator('img.file-cover-img')).toHaveAttribute('src', /^mosaic-thumb:/, { timeout: 20_000 });
  await page.screenshot({ path: join(shots, 'phase3-cards.png') });

  // hovering a text file shows its first lines
  const txt = page.locator('[data-canvas-card].card-file', { hasText: 'Script notes.txt' });
  await txt.hover();
  await expect(txt.locator('.text-peek')).toContainText('The ship drifts past the moon', { timeout: 5_000 });
  await page.mouse.move(box.x + 5, box.y + box.height - 5);

  // expand the folder: everything inside is listed; new files appear by themselves
  await folder.getByTestId('folder-expand').click();
  await expect(folder.locator('.folder-entry')).toHaveCount(7);
  writeFileSync(join(dir, 'New idea.txt'), 'fresh');
  await expect(folder.locator('.folder-entry')).toHaveCount(8, { timeout: 10_000 });
  await page.screenshot({ path: join(shots, 'phase3-folder-open.png') });

  // undo removes the cards again; nothing on disk was touched
  await page.keyboard.press('Control+z'); // expand
  await page.keyboard.press('Control+z'); // add
  await expect(page.locator('[data-canvas-card].card-file')).toHaveCount(0);
  await app.close();
});

test('rename, copy into a folder, undo, relink and unknown path roots', async () => {
  const dir = makeProjectFolder(join(repoRoot, 'test-output', 'e2e', 'fileops-fixture'));
  const { page, home } = await launchApp('fileops', { env: { MOSAIC_E2E_ANSWER: 'Rename,Copy,Undo,Make folder' } });
  await expect(page.getByTestId('board-title')).toHaveText('Home', { timeout: 20_000 });
  const box = (await page.getByTestId('canvas').boundingBox())!;
  // a path root, so cards remember {PROJ}\...
  await page.evaluate((d) => window.mosaic.settings.update({ pathRoots: [{ name: 'PROJ', path: d }] }), dir);
  await page.reload();
  await expect(page.getByTestId('board-title')).toHaveText('Home', { timeout: 20_000 });

  await page.mouse.move(box.x + 100, box.y + 100);
  await pasteText(page, [join(dir, 'Script notes.txt'), join(dir, 'Spaceship.blend'), join(dir, 'Old versions'), join(dir, 'Hull.fbx')].join('\n'));
  await expect(page.locator('[data-canvas-card]')).toHaveCount(4);

  // rename through the menu: the file on disk changes, the card follows, Undo puts it back
  const notes = page.locator('[data-canvas-card].card-file', { hasText: 'Script notes.txt' });
  await notes.click();
  await notes.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Rename…' }).click();
  await expect(page.getByRole('textbox', { name: 'Rename file' })).toBeFocused();
  await page.keyboard.type('Shot list');
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-canvas-card].card-file', { hasText: 'Shot list.txt' })).toHaveCount(1);
  expect(existsSync(join(dir, 'Shot list.txt'))).toBe(true);
  expect(existsSync(join(dir, 'Script notes.txt'))).toBe(false);
  await page.locator('.toast-action', { hasText: 'Undo' }).click();
  await expect(page.locator('[data-canvas-card].card-file', { hasText: 'Script notes.txt' })).toHaveCount(1);
  expect(existsSync(join(dir, 'Script notes.txt'))).toBe(true);

  // drag the .blend card onto the folder card: copied in, original untouched, card stays put
  const blend = page.locator('[data-canvas-card].card-file', { hasText: 'Spaceship.blend' });
  const folder = page.locator('[data-canvas-card].card-folder');
  const before = (await blend.boundingBox())!;
  const fb = (await folder.boundingBox())!;
  await page.mouse.move(before.x + 40, before.y + 40);
  await page.mouse.down();
  await page.mouse.move(fb.x + fb.width / 2, fb.y + fb.height / 2, { steps: 12 });
  await expect(folder).toHaveClass(/drop-into/);
  await page.mouse.up();
  await expect.poll(() => existsSync(join(dir, 'Old versions', 'Spaceship.blend'))).toBe(true);
  expect(existsSync(join(dir, 'Spaceship.blend'))).toBe(true);
  expect(Math.round((await blend.boundingBox())!.x)).toBe(Math.round(before.x));
  const log = readFileSync(join(home, 'data', 'file-operations.jsonl'), 'utf8');
  expect(log).toContain('"kind":"copy"');
  expect(log).toContain('"kind":"rename"');

  // the fbx is moved behind Mosaic's back: the card says so, and relink finds it
  renameSync(join(dir, 'Hull.fbx'), join(dir, 'Old versions', 'Hull.fbx'));
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  const fbx = page.locator('[data-canvas-card].card-file', { hasText: 'Hull.fbx' });
  await expect(fbx.locator('.file-problem')).toContainText('Relink', { timeout: 10_000 });
  await fbx.locator('.file-problem').click();
  await page.locator('.relink-item').first().click();
  await expect(fbx.locator('.file-sub')).toBeVisible();

  // on "another PC" the root isn't known: the cards ask where it is instead of breaking
  await page.evaluate(() => window.mosaic.settings.update({ pathRoots: [] }));
  await page.reload();
  await expect(page.locator('[data-canvas-card]').first().locator('.file-problem')).toContainText('Where is PROJ', { timeout: 15_000 });
  await page.locator('[data-canvas-card]').first().locator('.file-problem').click();
  await expect(page.getByRole('dialog', { name: 'Where is PROJ?' })).toBeVisible();
  await page.screenshot({ path: join(shots, 'phase3-root-prompt.png') });
});
