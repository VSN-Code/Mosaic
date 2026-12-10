import { test, expect, type ElectronApplication, type Page } from '@playwright/test';
import { join } from 'node:path';
import { launchApp, repoRoot } from './launch';

const shots = join(repoRoot, 'test-output', 'shots');

async function windowWith(app: ElectronApplication, hash: string, open: () => Promise<unknown>): Promise<Page> {
  const found = app.windows().find((w) => w.url().endsWith(hash));
  if (found) return found;
  const waiting = app.waitForEvent('window', { predicate: (w) => w.url().endsWith(hash), timeout: 15_000 });
  await open();
  const w = await waiting;
  await w.waitForLoadState('domcontentloaded');
  return w;
}

test('quick capture, screenshot to board, focus mode and diagnostics', async () => {
  test.setTimeout(120_000);
  const { app, page } = await launchApp('capture', { env: { MOSAIC_E2E_FAKE_SCREEN: '1' } });
  page.on('console', (m) => m.type() === 'error' && console.log('[renderer]', m.text()));
  await expect(page.getByTestId('board-title')).toHaveText('Home', { timeout: 20_000 });
  const tray = page.locator('[data-drop="unsorted"]');

  // quick capture: a note and a link go to the top of Unsorted
  const cap = await windowWith(app, '#capture', () => page.evaluate(() => window.mosaic.capture.open()));
  await expect(cap.getByTestId('capture-window')).toBeVisible();
  await expect(cap.getByTestId('capture-board')).toHaveValue(/.+/);
  await cap.getByTestId('capture-text').fill('Idea: film the moon base at dusk');
  await cap.screenshot({ path: join(shots, 'phase7-quick-capture.png') });
  const closed = cap.waitForEvent('close');
  await cap.getByTestId('capture-text').press('Control+Enter');
  await expect(tray.locator('[data-tray-item]').first()).toContainText('moon base at dusk', { timeout: 10_000 });
  await closed;

  const cap2 = await windowWith(app, '#capture', () => page.evaluate(() => window.mosaic.capture.open()));
  await expect(cap2.getByTestId('capture-text')).toHaveValue('');
  await cap2.getByTestId('capture-text').fill('https://example.com/moon');
  await cap2.getByTestId('capture-add').click();
  await expect(tray.locator('[data-tray-item]')).toHaveCount(2, { timeout: 10_000 });
  await expect(tray.locator('[data-tray-item]').first()).toHaveClass(/card-link/);

  // the capture is one undo step on the open board
  await page.locator('.canvas').click({ position: { x: 300, y: 300 } });
  await page.keyboard.press('Control+z');
  await expect(tray.locator('[data-tray-item]')).toHaveCount(1);
  await page.keyboard.press('Control+y');
  await expect(tray.locator('[data-tray-item]')).toHaveCount(2);

  // screenshot to board: drag a box over the screen, the picture lands on the board
  const snip = await windowWith(app, '#snip', () => page.evaluate(() => window.mosaic.capture.screenshotToBoard()));
  await expect(snip.locator('.snip-shot')).toBeVisible({ timeout: 10_000 });
  await snip.mouse.move(100, 100);
  await snip.mouse.down();
  await snip.mouse.move(260, 200, { steps: 5 });
  await snip.screenshot({ path: join(shots, 'phase7-snip.png') }).catch(() => undefined);
  await snip.mouse.up();
  const img = page.locator('[data-canvas-card].card-image');
  await expect(img).toHaveCount(1, { timeout: 15_000 });
  const natural = await page.evaluate(() => {
    const b = Object.values((window as unknown as { __mosaicBoard?: () => { elements: Record<string, { type: string; content: { naturalW: number } }> } }).__mosaicBoard?.()?.elements ?? {});
    return b.find((e) => e.type === 'image')?.content.naturalW ?? null;
  });
  if (natural !== null) expect(natural).toBeGreaterThan(100);

  // focus mode hides everything but the board
  await page.locator('.canvas').click({ position: { x: 300, y: 300 } });
  await page.keyboard.press('F11');
  await expect(page.locator('.topbar')).toBeHidden();
  await expect(page.locator('.toolbar')).toBeHidden();
  await page.screenshot({ path: join(shots, 'phase7-focus-mode.png') });
  await page.keyboard.press('F11');
  await expect(page.locator('.topbar')).toBeVisible();

  // diagnostic info: copied, without the home folder
  const text = await page.evaluate(() => window.mosaic.app.diagnostics());
  expect(text).toContain('Mosaic ');
  expect(text).toContain('Electron ');
  const home = await app.evaluate(() => process.env.USERPROFILE ?? '');
  if (home) expect(text.toLowerCase()).not.toContain(home.toLowerCase());
  const clip = await app.evaluate(({ clipboard }) => clipboard.readText());
  expect(clip).toBe(text);

  // settings show the desktop options
  await page.evaluate(() => window.mosaic.settings.update({ uiZoom: 1.25 }));
  await expect.poll(() => page.evaluate(() => window.outerWidth / window.innerWidth)).toBeGreaterThan(1.2);
  await page.evaluate(() => window.mosaic.settings.update({ uiZoom: 1 }));

  await app.close();
});
