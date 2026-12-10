import { test, expect, type Page } from '@playwright/test';
import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { launchApp, repoRoot } from './launch';

const shots = join(repoRoot, 'test-output', 'shots');

const cssVar = (page: Page, name: string) => page.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name);
const canvasBg = (page: Page) =>
  page.locator('.canvas').evaluate((el) => {
    const s = getComputedStyle(el);
    return { color: s.backgroundColor, image: s.backgroundImage };
  });

test('one click changes the whole look; themes can be edited, shared and added back', async () => {
  test.setTimeout(180_000);
  const out = join(repoRoot, 'test-output', 'e2e', 'themes-out');
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });

  const { app, page, home } = await launchApp('themes', {
    env: { MOSAIC_E2E_SAVE_DIR: out, MOSAIC_E2E_OPEN_FILE: join(out, 'Night shift.mosaictheme'), MOSAIC_E2E_ANSWER: 'Remove' }
  });
  page.on('console', (m) => m.type() === 'error' && console.log('[renderer]', m.text()));
  await expect(page.getByTestId('board-title')).toHaveText('Home', { timeout: 20_000 });
  expect(await cssVar(page, '--bg')).toBe('#16171b');

  // the gallery shows all the starter themes
  await page.getByTestId('open-themes').click();
  const panel = page.getByTestId('themes-panel');
  await expect(panel).toBeVisible();
  expect(await panel.getByTestId('theme-tile').count()).toBeGreaterThanOrEqual(8);
  await page.screenshot({ path: join(shots, 'phase6-gallery-dark.png') });

  // one click: everything turns light
  const before = await canvasBg(page);
  await panel.locator('[data-testid="theme-tile"][data-theme="Paper"]').click();
  await expect.poll(() => cssVar(page, '--bg')).not.toBe('#16171b');
  expect(await page.evaluate(() => document.documentElement.style.colorScheme)).toBe('light');
  expect(await canvasBg(page)).not.toEqual(before);
  await page.screenshot({ path: join(shots, 'phase6-gallery-paper.png') });

  // the choice is remembered
  await expect.poll(() => page.evaluate(() => window.mosaic.settings.get().then((s) => s.themeId))).toBe('paper');

  // a few more looks, for the record
  for (const name of ['Synthwave', 'High contrast (dark)', 'Blueprint']) {
    const tile = panel.locator(`[data-testid="theme-tile"][data-theme="${name}"]`);
    if ((await tile.count()) === 0) continue;
    await tile.click();
    await page.waitForTimeout(150);
    await page.screenshot({ path: join(shots, `phase6-${name.toLowerCase().replace(/[^a-z]+/g, '-')}.png`) });
  }

  // edit a starter theme: it becomes "my copy" and the starter stays as it was
  await panel.locator('[data-testid="theme-tile"][data-theme="Midnight"]').click();
  await panel.getByRole('tab', { name: 'Cards' }).click();
  await panel.getByTestId('card-radius').fill('20');
  await expect.poll(() => cssVar(page, '--card-radius')).toBe('20px');
  await expect(panel.getByTestId('theme-name')).toHaveValue('Midnight (my copy)');
  await panel.getByTestId('theme-name').fill('Night shift');
  await panel.getByRole('tab', { name: 'Colours', exact: true }).click();
  await panel.getByTestId('color-text').fill('#2a2b33');
  await expect(panel.getByTestId('contrast-warning')).toBeVisible();
  await page.screenshot({ path: join(shots, 'phase6-editor-warning.png') });
  await panel.getByLabel('Main text code', { exact: true }).fill('#f1f2f6');
  await panel.getByLabel('Main text code', { exact: true }).press('Enter');
  await expect(panel.getByTestId('contrast-warning')).toHaveCount(0);
  await panel.getByTestId('theme-save').click();
  await expect(panel.locator('[data-testid="theme-tile"][data-theme="Night shift"]')).toHaveCount(1);
  const themesDir = join(home, 'data', 'themes');
  expect(readdirSync(themesDir)).toContain('Night shift.mosaictheme');
  await expect.poll(() => cssVar(page, '--card-radius')).toBe('20px');

  // share it, remove it, then add the shared file back
  await panel.getByTestId('theme-export').click();
  await expect.poll(() => existsSync(join(out, 'Night shift.mosaictheme'))).toBe(true);
  await panel.getByRole('button', { name: 'Remove…', exact: true }).click();
  await expect(panel.locator('[data-testid="theme-tile"][data-theme="Night shift"]')).toHaveCount(0);
  await panel.getByTestId('theme-import').click();
  await expect(panel.locator('[data-testid="theme-tile"][data-theme="Night shift"]')).toHaveCount(1);
  await expect.poll(() => cssVar(page, '--card-radius')).toBe('20px');

  await panel.getByRole('button', { name: 'Close' }).click();
  await expect(panel).toHaveCount(0);

  // a board can have its own background
  const canvas = page.locator('.canvas');
  const box = (await canvas.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height - 80, { button: 'right' });
  await page.getByRole('menuitem', { name: 'Board background…' }).click();
  const dlg = page.getByTestId('board-background');
  await dlg.getByRole('radio', { name: 'This board’s own' }).click();
  await dlg.getByRole('radio', { name: 'Gradient' }).click();
  await expect.poll(async () => (await canvasBg(page)).image).toContain('gradient');
  await dlg.getByRole('radio', { name: 'Grid' }).click();
  await page.getByTestId('board-background-apply').click();
  await expect(dlg).toHaveCount(0);
  expect((await canvasBg(page)).image).toContain('gradient');
  await expect(page.getByTestId('canvas-pattern')).toBeVisible();
  await page.screenshot({ path: join(shots, 'phase6-board-background.png') });

  // undo puts the theme's background back
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await canvasBg(page)).image).not.toContain('linear-gradient');

  // the theme survives a restart
  await app.close();
  const again = await launchApp('themes', { fresh: false, env: { MOSAIC_E2E_ANSWER: 'Remove' } });
  await expect(again.page.getByTestId('board-title')).toHaveText('Home', { timeout: 20_000 });
  await expect.poll(() => cssVar(again.page, '--card-radius')).toBe('20px');
  await again.app.close();
});
