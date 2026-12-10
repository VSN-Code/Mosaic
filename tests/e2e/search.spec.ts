import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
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

async function canvasCenter(page: Page) {
  const box = (await page.getByTestId('canvas').boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2, box };
}

async function waitSaved(page: Page) {
  await expect(page.getByTestId('save-state')).toHaveText(/Saved/, { timeout: 10_000 });
}

test('search finds cards on any board, runs actions, and finds files to put on the board', async () => {
  // a folder Mosaic is allowed to search, chosen before the app starts
  const files = makeProjectFolder(join(repoRoot, 'test-output', 'e2e', 'search-fixture'));
  const home = join(repoRoot, 'test-output', 'e2e', 'search');
  rmSync(home, { recursive: true, force: true });
  mkdirSync(join(home, 'data'), { recursive: true });
  writeFileSync(join(home, 'data', 'settings.json'), JSON.stringify({ schemaVersion: 1, searchFolders: [files] }));
  const { app, page } = await launchApp('search', { home });
  await expect(page.getByTestId('board-title')).toHaveText('Home', { timeout: 20_000 });

  // a note on Home, and a nested board with a note inside it
  const c = await canvasCenter(page);
  await page.mouse.dblclick(c.x - 260, c.y - 160);
  await page.keyboard.type('Ideas: bioluminescent mushrooms');
  await page.keyboard.press('Escape');
  await page.getByTestId('tool-board').click();
  await waitSaved(page);
  await page.locator('.board-tile').first().dblclick();
  await expect(page.getByTestId('board-title')).toHaveText('New board');
  const c2 = await canvasCenter(page);
  await page.mouse.dblclick(c2.x + 300, c2.y + 200);
  await page.keyboard.type('Drone shot over the lake at dawn');
  await page.keyboard.press('Escape');
  await waitSaved(page);
  await page.getByRole('button', { name: 'Home' }).click();
  await expect(page.getByTestId('board-title')).toHaveText('Home');

  // Ctrl+K → type → the card on the other board is found, with the word highlighted
  await page.keyboard.press('Control+k');
  const input = page.getByTestId('search-input');
  await expect(input).toBeFocused();
  await input.fill('drone sho');
  const card = page.getByTestId('search-card').first();
  await expect(card).toContainText('Drone shot over the lake', { timeout: 10_000 });
  await expect(card.locator('mark').first()).toHaveText(/drone/i);
  await expect(card).toContainText('New board');
  await page.screenshot({ path: join(shots, 'phase4-search-cards.png') });

  // Enter jumps to the card: its board opens and the card is selected and flashes
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('board-title')).toHaveText('New board');
  const found = page.locator('[data-canvas-card].card-note', { hasText: 'Drone shot' });
  await expect(found).toHaveClass(/selected/);
  await expect(found).toHaveClass(/flash/);
  await expect(found).toBeInViewport();

  // boards are found by title
  await page.keyboard.press('Control+f');
  await input.fill('home');
  await expect(page.getByTestId('search-board').first()).toContainText('Home');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('board-title')).toHaveText('Home');

  // the command palette runs app actions by name
  const notesBefore = await page.locator('[data-canvas-card].card-note').count();
  await page.keyboard.press('Control+Shift+p');
  await input.fill('new note');
  await expect(page.getByTestId('search-command').first()).toContainText('New note');
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-canvas-card].card-note')).toHaveCount(notesBefore + 1);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');

  // file search: the chosen folder gets indexed, then names are found instantly
  await page.keyboard.press('Control+p');
  await expect(page.getByTestId('index-status')).toContainText('7 files and 2 folders', { timeout: 20_000 });
  await input.fill('spaceship');
  const fileHits = page.getByTestId('search-file');
  await expect(fileHits).toHaveCount(2, { timeout: 10_000 });
  await expect(fileHits.first()).toContainText('Spaceship.blend');
  await expect(fileHits.nth(1)).toContainText('Spaceship_v1.blend');
  await page.screenshot({ path: join(shots, 'phase4-search-files.png') });

  // filters: only folders
  await input.fill('old');
  await page.getByLabel('Type').selectOption('folder');
  await expect(fileHits).toHaveCount(1);
  await expect(fileHits.first()).toContainText('Old versions');
  await page.getByLabel('Type').selectOption('any');

  // a new file is noticed without doing anything
  writeFileSync(join(files, 'Spaceship interior.png'), 'not really a png');
  await input.fill('spaceship int');
  await expect(fileHits.first()).toContainText('Spaceship interior.png', { timeout: 15_000 });

  // drag a result onto the board → it becomes a file card where it was dropped
  await input.fill('spaceship.blend');
  await expect(fileHits.first()).toContainText('Spaceship.blend');
  const src = (await fileHits.first().boundingBox())!;
  const board = await canvasCenter(page);
  await page.mouse.move(src.x + 60, src.y + src.height / 2);
  await page.mouse.down();
  await page.mouse.move(src.x + 90, src.y + src.height / 2 + 10, { steps: 3 });
  await page.mouse.move(board.box.x + 120, board.box.y + board.box.height - 140, { steps: 10 });
  await page.mouse.up();
  await expect(page.locator('[data-canvas-card].card-file', { hasText: 'Spaceship.blend' })).toHaveCount(1, { timeout: 10_000 });
  await expect(page.getByTestId('search-input')).toHaveCount(0);

  // or "Add" from the list
  await page.keyboard.press('Control+p');
  await input.fill('engine');
  await expect(fileHits.first()).toContainText('Engine hum.wav');
  await fileHits.first().hover();
  await fileHits.first().getByTestId('search-add').click();
  await expect(page.locator('[data-canvas-card].card-file', { hasText: 'Engine hum.wav' })).toHaveCount(1, { timeout: 10_000 });

  // Settings shows the search folders and what's indexed
  await page.keyboard.press('Control+,');
  const settings = page.getByTestId('settings-search');
  await expect(settings).toContainText('Space Project');
  await expect(settings.getByTestId('index-status')).toContainText('files');
  await page.screenshot({ path: join(shots, 'phase4-settings-search.png') });
  await app.close();
});
