import { test, expect, type Page } from '@playwright/test';
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { zipSync, strToU8 } from 'fflate';
import { launchApp, repoRoot } from './launch';

const shots = join(repoRoot, 'test-output', 'shots');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

async function addNote(page: Page, x: number, y: number, text: string) {
  await page.mouse.dblclick(x, y);
  await page.keyboard.type(text);
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-canvas-card].card-note', { hasText: text })).toHaveCount(1);
}

async function openSettingsSection(page: Page, testId: string) {
  await page.getByTestId('open-settings').click();
  const section = page.getByTestId(testId);
  await section.scrollIntoViewIfNeeded();
  await expect(section).toBeVisible();
  return section;
}

test('back up the workspace and restore it', async () => {
  test.setTimeout(120_000);
  // no automatic backup during this test; restoring answers its question with "Restore"
  const { app, page, home } = await launchApp('backups', { env: { MOSAIC_E2E_BACKUP_DELAY: '600000', MOSAIC_E2E_ANSWER: 'Restore' } });
  await expect(page.getByTestId('board-title')).toHaveText('Home', { timeout: 20_000 });
  const box = (await page.getByTestId('canvas').boundingBox())!;

  await addNote(page, box.x + 160, box.y + 140, 'Kept in the backup');
  let section = await openSettingsSection(page, 'backup-settings');
  await expect(section.getByTestId('backup-row')).toHaveCount(0);
  await section.getByTestId('backup-now').click();
  await expect(section.getByTestId('backup-row')).toHaveCount(1, { timeout: 20_000 });
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(shots, 'phase7-backups.png') });
  await page.keyboard.press('Escape');

  await addNote(page, box.x + 500, box.y + 140, 'Written after the backup');
  section = await openSettingsSection(page, 'backup-settings');
  await section.getByTestId('backup-restore').first().click();

  // the page reloads with the boards as they were
  await expect(page.locator('[data-canvas-card].card-note', { hasText: 'Kept in the backup' })).toHaveCount(1, { timeout: 20_000 });
  await expect(page.locator('[data-canvas-card].card-note', { hasText: 'Written after the backup' })).toHaveCount(0);
  await expect(page.getByText(/Backup restored/)).toBeVisible();

  // nothing was thrown away: the boards from before the restore are set aside
  const wsRoot = join(home, 'data', 'workspaces');
  const ws = readdirSync(wsRoot).map((d) => join(wsRoot, d)).find((d) => existsSync(join(d, 'replaced-by-restore')));
  expect(ws).toBeTruthy();
  const setAside = readdirSync(join(ws!, 'replaced-by-restore'));
  expect(setAside).toHaveLength(1);
  expect(existsSync(join(ws!, 'replaced-by-restore', setAside[0]!, 'boards'))).toBe(true);
  await app.close();
});

test('import from Milanote: pasted connector JSON and a Markdown export zip', async () => {
  test.setTimeout(120_000);
  const dir = join(repoRoot, 'test-output', 'e2e', 'import-files');
  mkdirSync(dir, { recursive: true });
  const zipPath = join(dir, 'Trip plan.zip');
  const md = ['# Trip plan', '', 'Pack light.', '', '## Places', 'Lisbon tram 28', '', '- [x] Book flights', '- [ ] Book hotel', '', '![Map](images/map.png)'].join('\n');
  writeFileSync(zipPath, zipSync({ 'Trip plan.md': strToU8(md), 'images/map.png': new Uint8Array(PNG) }));

  const { app, page } = await launchApp('import', { env: { MOSAIC_E2E_OPEN_FILE: zipPath } });
  page.on('console', (m) => m.type() === 'error' && console.log('[renderer]', m.text()));
  await expect(page.getByTestId('board-title')).toHaveText('Home', { timeout: 20_000 });
  const box = (await page.getByTestId('canvas').boundingBox())!;

  const openImport = async () => {
    await page.locator('.canvas').click({ button: 'right', position: { x: 60, y: box.height - 80 } });
    await page.getByRole('menuitem', { name: 'Import from Milanote…' }).click();
    await expect(page.getByTestId('import-dialog')).toBeVisible();
  };

  // 1. the JSON Claude's Milanote connector returns, with a sub-board
  const reply = {
    id: 'B1',
    title: 'Moon base',
    elements: [
      { id: 'c1', type: 'CARD', text: '<p>Open on the <b>crater</b></p>', location: { position: { x: 400, y: 300 } }, width: 300 },
      { id: 'col', type: 'COLUMN', title: 'Shots', location: { position: { x: 800, y: 300 } } },
      { id: 'c2', type: 'CARD', text: 'Wide shot', location: { parentId: 'col', index: 0 } },
      { id: 'sb', type: 'BOARD', title: 'B-roll', boardId: 'B2', location: { position: { x: 1200, y: 300 } } }
    ],
    boards: [{ id: 'B2', title: 'B-roll', elements: [{ id: 'x', type: 'CARD', text: 'Stars timelapse' }] }]
  };
  await openImport();
  await page.getByTestId('import-paste').fill('{ not quite');
  await page.getByTestId('import-read').click();
  await expect(page.getByRole('alert')).toContainText('isn’t complete JSON');
  await page.getByTestId('import-paste').fill(JSON.stringify({ content: [{ type: 'text', text: JSON.stringify(reply) }] }));
  await page.getByTestId('import-read').click();
  await expect(page.getByTestId('import-summary')).toContainText('Moon base');
  await expect(page.getByTestId('import-summary')).toContainText('2 boards');
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(shots, 'phase7-import.png') });
  await page.getByTestId('import-go').click();
  await expect(page.getByTestId('import-dialog')).toHaveCount(0);
  const moon = page.locator('[data-canvas-card].card-board', { hasText: 'Moon base' });
  await expect(moon).toHaveCount(1);

  await moon.dblclick();
  await expect(page.getByTestId('board-title')).toHaveText('Moon base', { timeout: 10_000 });
  await expect(page.locator('[data-canvas-card].card-note', { hasText: 'crater' })).toHaveCount(1);
  await expect(page.locator('[data-canvas-card].card-column', { hasText: 'Shots' })).toContainText('Wide shot');
  const sub = page.locator('[data-canvas-card].card-board', { hasText: 'B-roll' });
  await sub.dblclick();
  await expect(page.getByTestId('board-title')).toHaveText('B-roll', { timeout: 10_000 });
  await expect(page.locator('[data-canvas-card].card-note', { hasText: 'Stars timelapse' })).toHaveCount(1);
  await page.getByLabel('Back', { exact: true }).click();
  await page.getByLabel('Back', { exact: true }).click();
  await expect(page.getByTestId('board-title')).toHaveText('Home', { timeout: 10_000 });

  // 2. Milanote's own Markdown export, as a zip with a picture
  await openImport();
  await page.getByTestId('import-pick').click();
  await expect(page.getByTestId('import-summary')).toContainText('Trip plan');
  await page.getByTestId('import-go').click();
  const trip = page.locator('[data-canvas-card].card-board', { hasText: 'Trip plan' });
  await expect(trip).toHaveCount(1);
  await trip.dblclick();
  await expect(page.getByTestId('board-title')).toHaveText('Trip plan', { timeout: 10_000 });
  const places = page.locator('[data-canvas-card].card-column', { hasText: 'Places' });
  await expect(places).toContainText('Lisbon tram 28');
  await expect(places).toContainText('Book hotel');
  await expect(places.locator('img')).toHaveCount(1);
  await app.close();
});

test('first run shows the welcome steps once', async () => {
  test.setTimeout(120_000);
  const { app, page, home } = await launchApp('welcome', { env: { MOSAIC_SKIP_WELCOME: '' } });
  const welcome = page.getByTestId('welcome');
  await expect(welcome).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(shots, 'phase7-welcome.png') });
  await page.getByTestId('welcome-theme').nth(1).click();
  await expect(page.getByTestId('welcome-theme').nth(1)).toHaveAttribute('aria-checked', 'true');
  for (let i = 0; i < 3; i++) await page.getByTestId('welcome-next').click();
  await expect(page.getByTestId('welcome-sample')).toBeChecked();
  await page.getByTestId('welcome-finish').click();
  await expect(welcome).toHaveCount(0, { timeout: 10_000 });
  const sample = page.locator('[data-canvas-card].card-board', { hasText: 'Welcome to Mosaic' });
  await expect(sample).toHaveCount(1);
  await sample.dblclick();
  await expect(page.getByTestId('board-title')).toHaveText('Welcome to Mosaic', { timeout: 10_000 });
  await expect(page.locator('[data-canvas-card]').first()).toBeVisible();
  await page.waitForTimeout(600);
  await page.screenshot({ path: join(shots, 'phase7-sample-board.png') });
  await app.close();

  // the second start goes straight to the boards
  const again = await launchApp('welcome', { home, env: { MOSAIC_SKIP_WELCOME: '' } });
  await expect(again.page.getByTestId('board-title')).toBeVisible({ timeout: 20_000 });
  await again.page.waitForTimeout(1000);
  await expect(again.page.getByTestId('welcome')).toHaveCount(0);
  await again.app.close();
});

test('cards can be reached and used with the keyboard', async () => {
  test.setTimeout(120_000);
  const { app, page } = await launchApp('keyboard');
  await expect(page.getByTestId('board-title')).toHaveText('Home', { timeout: 20_000 });
  const box = (await page.getByTestId('canvas').boundingBox())!;
  await addNote(page, box.x + 150, box.y + 150, 'First idea');
  await addNote(page, box.x + 500, box.y + 150, 'Second idea');

  await page.mouse.click(box.x + box.width - 60, box.y + box.height - 60);
  await page.getByTestId('canvas').focus();
  await page.keyboard.press('Tab');
  const first = page.locator('[data-canvas-card].card-note', { hasText: 'First idea' });
  const second = page.locator('[data-canvas-card].card-note', { hasText: 'Second idea' });
  await expect(first).toHaveClass(/selected/);
  await expect(page.getByTestId('announcer')).toContainText('First idea');
  await page.keyboard.press('Tab');
  await expect(second).toHaveClass(/selected/);
  await expect(first).not.toHaveClass(/selected/);
  await expect(page.getByTestId('announcer')).toContainText('Second idea');
  await page.keyboard.press('Shift+Tab');
  await expect(first).toHaveClass(/selected/);

  // the context-menu key opens the card's menu with the first item focused; arrows move through it
  await page.keyboard.press('Shift+F10');
  const items = page.getByRole('menuitem');
  await expect(items.first()).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(items.first()).not.toBeFocused();
  expect(await page.evaluate(() => !!document.activeElement?.closest('.context-menu'))).toBe(true);
  await page.keyboard.press('ArrowUp');
  await expect(items.first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(items).toHaveCount(0);

  // cards carry names a screen reader can say
  await expect(first).toHaveAttribute('aria-roledescription', 'card');
  await expect(first).toHaveAttribute('aria-label', /First idea/);
  await app.close();
});

test('move the workspace to another folder (e.g. a sync folder) and keep every board', async () => {
  test.setTimeout(120_000);
  const sync = join(repoRoot, 'test-output', 'e2e', 'ws-move-target');
  rmSync(sync, { recursive: true, force: true });
  mkdirSync(sync, { recursive: true });
  const env = { MOSAIC_E2E_PICK_FOLDER: sync, MOSAIC_E2E_ANSWER: 'Move', MOSAIC_E2E_NO_RESTART: '1' };
  const first = await launchApp('ws-move', { env });
  const { page, home } = first;
  await expect(page.getByTestId('board-title')).toHaveText('Home', { timeout: 20_000 });
  const box = (await page.getByTestId('canvas').boundingBox())!;
  await addNote(page, box.x + 200, box.y + 160, 'Travels with the workspace');
  await page.waitForTimeout(1200);

  const section = await openSettingsSection(page, 'workspace-settings');
  const oldDir = (await section.getByTestId('workspace-dir').textContent())!;
  expect(oldDir).toContain(join('data', 'workspaces'));
  await section.getByTestId('workspace-move').click();
  await expect(section.getByTestId('workspace-note')).toContainText('Your boards are now in', { timeout: 20_000 });
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(shots, 'phase9-workspace-moved.png') });
  await first.app.close();

  // the old folder is kept under a new name; the new one has the boards
  const moved = readdirSync(join(home, 'data', 'workspaces')).filter((n) => n.includes('(moved'));
  expect(moved.length).toBe(1);
  const newDir = join(sync, basename(oldDir));
  expect(existsSync(join(newDir, 'workspace.json'))).toBe(true);

  // after the restart Mosaic opens the moved workspace
  const second = await launchApp('ws-move', { fresh: false, home, env });
  await expect(second.page.getByTestId('board-title')).toHaveText('Home', { timeout: 20_000 });
  await expect(second.page.locator('[data-canvas-card].card-note', { hasText: 'Travels with the workspace' })).toHaveCount(1);
  const s2 = await openSettingsSection(second.page, 'workspace-settings');
  await expect(s2.getByTestId('workspace-dir')).toHaveText(newDir);
  await second.app.close();
});
