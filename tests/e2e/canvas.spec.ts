import { test, expect, type Page } from '@playwright/test';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { launchApp, repoRoot } from './launch';

const shot = (page: Page, name: string) => page.screenshot({ path: join(repoRoot, 'test-output/shots', `${name}.png`) });

async function canvasCenter(page: Page) {
  const box = (await page.getByTestId('canvas').boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2, box };
}

async function waitSaved(page: Page) {
  await expect(page.getByTestId('save-state')).toHaveText(/Saved/, { timeout: 10_000 });
}

function readHomeBoard(home: string) {
  const wsDir = join(home, 'data', 'workspaces', 'My Workspace');
  const ws = JSON.parse(readFileSync(join(wsDir, 'workspace.json'), 'utf8'));
  return JSON.parse(readFileSync(join(wsDir, 'boards', `${ws.homeBoardId}.json`), 'utf8'));
}

test('plan a video: notes, markdown, columns, nested boards, undo, autosave', async () => {
  const { app, page, home } = await launchApp('canvas');
  await expect(page.getByTestId('board-title')).toHaveText('Home', { timeout: 20_000 });
  await shot(page, '01-empty-home');

  // double-click empty canvas -> new note in edit mode, markdown shortcuts work
  const c = await canvasCenter(page);
  await page.mouse.dblclick(c.x - 250, c.y - 150);
  await page.keyboard.type('# Video idea');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Hook in the first **5 seconds** ');
  await page.keyboard.press('Enter');
  await page.keyboard.type('[] ');
  await page.keyboard.type('Write script');
  await shot(page, '02-editing-note');
  await page.keyboard.press('Escape');
  await waitSaved(page);
  let board = readHomeBoard(home);
  const notes = Object.values(board.elements) as { type: string; content: { html: string } }[];
  expect(notes).toHaveLength(1);
  expect(notes[0]!.content.html).toContain('<h1>Video idea</h1>');
  expect(notes[0]!.content.html).toContain('<strong>5 seconds</strong>');
  expect(notes[0]!.content.html).toContain('data-type="taskList"');

  // add a column with the toolbar and title it
  await page.getByTestId('tool-column').click();
  await page.keyboard.type('Script beats');
  await page.keyboard.press('Enter');
  // add a nested board
  await page.getByTestId('tool-board').click();
  await waitSaved(page);
  board = readHomeBoard(home);
  const types = (Object.values(board.elements) as { type: string }[]).map((e) => e.type).sort();
  expect(types).toEqual(['board', 'column', 'note']);

  // drag the note into the column
  const note = page.locator('[data-canvas-card].card-note').first();
  const col = page.locator('[data-drop-column]').first();
  const nb = (await note.boundingBox())!;
  const cb = (await col.boundingBox())!;
  await page.mouse.move(nb.x + 30, nb.y + 10);
  await page.mouse.down();
  await page.mouse.move(nb.x + 60, nb.y + 40, { steps: 4 });
  await page.mouse.move(cb.x + cb.width / 2, cb.y + cb.height - 20, { steps: 8 });
  await shot(page, '03-dragging-into-column');
  await page.mouse.up();
  await expect(page.locator('[data-column-child]')).toHaveCount(1);
  await waitSaved(page);
  board = readHomeBoard(home);
  const moved = (Object.values(board.elements) as { type: string; location: { section: string } }[]).find((e) => e.type === 'note')!;
  expect(moved.location.section).toBe('column');

  // undo puts it back on the canvas, redo puts it back in
  await page.keyboard.press('Control+z');
  await expect(page.locator('[data-column-child]')).toHaveCount(0);
  await page.keyboard.press('Control+y');
  await expect(page.locator('[data-column-child]')).toHaveCount(1);
  await shot(page, '04-note-in-column');

  // open nested board via double-click, add a note there, go back via breadcrumb
  await page.locator('.board-tile').first().dblclick();
  await expect(page.getByTestId('board-title')).toHaveText('New board');
  const c2 = await canvasCenter(page);
  await page.mouse.dblclick(c2.x, c2.y);
  await page.keyboard.type('Inside the nested board');
  await page.keyboard.press('Escape');
  await waitSaved(page);
  await shot(page, '05-nested-board');
  await page.getByRole('button', { name: 'Home' }).click();
  await expect(page.getByTestId('board-title')).toHaveText('Home');

  // delete goes to the trash, and can be restored
  await page.locator('[data-canvas-card].card-column').click({ position: { x: 20, y: 15 } });
  await page.keyboard.press('Delete');
  await expect(page.locator('[data-drop-column]')).toHaveCount(0);
  await page.getByTestId('open-trash').click();
  await shot(page, '06-trash');
  await page.getByRole('button', { name: 'Restore' }).first().click();
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-drop-column]')).toHaveCount(1);
  await expect(page.locator('[data-column-child]')).toHaveCount(1);

  // duplicate + copy/paste
  await page.locator('[data-canvas-card].card-column').click({ position: { x: 20, y: 15 } });
  await page.keyboard.press('Control+d');
  await expect(page.locator('[data-drop-column]')).toHaveCount(2);
  await expect(page.locator('[data-column-child]')).toHaveCount(2);
  await waitSaved(page);
  await shot(page, '07-final');

  await app.close();
  const trashDir = join(home, 'data', 'workspaces', 'My Workspace', 'trash', 'items');
  expect(readdirSync(trashDir).filter((f) => f.endsWith('.json'))).toHaveLength(0);
});

test('state survives a restart', async () => {
  const first = await launchApp('restart');
  await expect(first.page.getByTestId('board-title')).toHaveText('Home', { timeout: 20_000 });
  const c = await canvasCenter(first.page);
  await first.page.mouse.dblclick(c.x, c.y);
  await first.page.keyboard.type('Remember me');
  await first.page.keyboard.press('Escape');
  await waitSaved(first.page);
  await first.app.close();

  const second = await launchApp('restart', { fresh: false });
  await expect(second.page.locator('.card-note')).toContainText('Remember me', { timeout: 20_000 });
  await second.app.close();
});
