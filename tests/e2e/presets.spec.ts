import { test, expect } from '@playwright/test';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { launchApp, repoRoot } from './launch';
import type { MosaicApi } from '../../src/shared/api';

declare global {
  interface Window {
    mosaic: MosaicApi;
  }
}

const shots = join(repoRoot, 'test-output', 'shots');

/** PNG width and height from its header. */
function pngSize(file: string): { w: number; h: number } {
  const b = readFileSync(file);
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
}

test('the YouTube preset builds the board and the video folders; boards export and share', async () => {
  test.setTimeout(240_000);
  const base = join(repoRoot, 'test-output', 'e2e', 'presets-fixture');
  rmSync(base, { recursive: true, force: true });
  const videos = join(base, 'Videos');
  const out = join(base, 'out');
  mkdirSync(videos, { recursive: true });
  mkdirSync(out, { recursive: true });

  const { app, page, home } = await launchApp('presets', {
    env: { MOSAIC_E2E_ANSWER: 'Create,Continue', MOSAIC_E2E_SAVE_DIR: out, MOSAIC_E2E_OPEN_FILE: join(out, 'Home.mosaicboard') }
  });
  page.on('console', (m) => console.log('[renderer]', m.type(), m.text()));
  await expect(page.getByTestId('board-title')).toHaveText('Home', { timeout: 20_000 });
  await page.evaluate((d) => window.mosaic.settings.update({ pathRoots: [{ name: 'VIDEOS', path: d }] }), videos);
  await page.reload();
  await expect(page.getByTestId('board-title')).toHaveText('Home', { timeout: 20_000 });

  // the gallery shows the six starter presets
  await page.getByTestId('open-presets').click();
  const panel = page.getByTestId('presets-panel');
  await expect(panel).toBeVisible();
  await expect(panel.getByTestId('preset-tile')).toHaveCount(6);
  await panel.getByPlaceholder('Find a preset…').fill('kanban');
  await expect(panel.getByTestId('preset-tile')).toHaveCount(1);
  await panel.getByPlaceholder('Find a preset…').fill('');
  await page.screenshot({ path: join(shots, 'phase5-gallery.png') });

  // pick the YouTube preset, fill in the form: the folder list appears before anything is made
  await panel.locator('[data-testid="preset-tile"][data-preset="YouTube video project"]').click();
  const form = page.getByTestId('preset-form');
  await expect(form).toBeVisible();
  await form.locator('[data-var="project_name"]').fill('Moon Base');
  await form.locator('[data-var="number"]').fill('42');
  const list = form.getByTestId('scaffold-list');
  await expect(list).toContainText('Video 42 - Moon Base', { timeout: 10_000 });
  await expect(list).toContainText('script.md');
  await expect(list.locator('.tag.new')).toHaveCount(3);
  await page.screenshot({ path: join(shots, 'phase5-preset-form.png') });
  expect(existsSync(join(videos, 'Video 42 - Moon Base'))).toBe(false);
  await form.getByTestId('preset-insert').click();

  // the board card appears and the folders were made (after the confirmation, answered by the test)
  const card = page.locator('[data-canvas-card].card-board', { hasText: 'Moon Base' });
  await expect(card).toHaveCount(1, { timeout: 15_000 });
  const project = join(videos, 'Video 42 - Moon Base');
  await expect.poll(() => existsSync(join(project, 'script.md')), { timeout: 10_000 }).toBe(true);
  expect(existsSync(join(project, 'assets'))).toBe(true);
  expect(readFileSync(join(project, 'script.md'), 'utf8')).toContain('Moon Base');

  // inside: the seven columns and the folder card pointing at the new folder
  await card.dblclick();
  await expect(page.getByTestId('board-title')).toContainText('Moon Base');
  const titles = page.locator('.column-title');
  await expect(titles).toHaveCount(7, { timeout: 10_000 });
  for (const t of ['The video', 'Script beats', 'Key numbers', 'Packaging', 'Footage to-do', 'Graphics to-do', 'Before recording']) {
    await expect(titles.filter({ hasText: t })).toHaveCount(1);
  }
  await expect(page.locator('.card-folder')).toContainText('Video 42 - Moon Base');
  await page.keyboard.press('Control+1');
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(shots, 'phase5-youtube-board.png') });

  // export it as a picture and as Markdown
  await page.getByTestId('open-share').click();
  await page.getByTestId('share-menu').getByRole('menuitem', { name: /PNG/ }).click();
  const png = () => readdirSync(out).find((f) => f.endsWith('.png'));
  await expect.poll(png, { timeout: 90_000 }).toBeTruthy();
  const size = pngSize(join(out, png()!));
  expect(size.w).toBeGreaterThan(800);
  expect(size.h).toBeGreaterThan(300);

  await page.getByTestId('open-share').click();
  await page.getByTestId('share-menu').getByRole('menuitem', { name: /Markdown/ }).click();
  const md = () => readdirSync(out).find((f) => f.endsWith('.md'));
  await expect.poll(md, { timeout: 15_000 }).toBeTruthy();
  const text = readFileSync(join(out, md()!), 'utf8');
  expect(text).toContain('Script beats');
  expect(text).toContain('Before recording');

  // save one card as a preset of your own; it shows up in the gallery
  await page.getByRole('button', { name: 'Home' }).click();
  await expect(page.getByTestId('board-title')).toHaveText('Home');
  await card.click();
  await card.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Save as preset…' }).click();
  const save = page.getByTestId('save-preset');
  await expect(save).toBeVisible();
  await page.getByTestId('preset-name').fill('My episode');
  await page.getByTestId('preset-save').click();
  await expect.poll(() => existsSync(join(home, 'data', 'presets', 'My episode.mosaicpreset')), { timeout: 10_000 }).toBe(true);
  await page.getByTestId('open-presets').click();
  await expect(page.getByTestId('preset-tile')).toHaveCount(7);
  await page.keyboard.press('Escape');

  // share the Home board (with the files inside) and open it again
  await page.getByTestId('open-share').click();
  await page.getByTestId('share-menu').getByRole('menuitem', { name: /files inside/i }).click();
  await expect.poll(() => existsSync(join(out, 'Home.mosaicboard')), { timeout: 20_000 }).toBe(true);
  await page.getByTestId('open-share').click();
  await page.getByTestId('share-menu').getByRole('menuitem', { name: /Open a shared board/ }).click();
  const shared = page.locator('[data-canvas-card].card-board', { hasText: 'Home' });
  await expect(shared).toHaveCount(1, { timeout: 15_000 });
  await shared.dblclick();
  await expect(page.locator('[data-canvas-card].card-board', { hasText: 'Moon Base' })).toHaveCount(1);
  await page.screenshot({ path: join(shots, 'phase5-shared-board.png') });
  await app.close();
});
