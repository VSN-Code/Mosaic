import { test, expect } from '@playwright/test';
import { join } from 'node:path';
import { launchApp, repoRoot } from './launch';

const shots = join(repoRoot, 'test-output', 'shots');

test('to-do, heading, swatch, colours, labels and lock', async () => {
  const { app, page } = await launchApp('cards');
  await expect(page.getByTestId('board-title')).toHaveText('Home', { timeout: 20_000 });
  const box = (await page.getByTestId('canvas').boundingBox())!;

  // to-do list: typed straight after the shortcut
  await page.mouse.move(box.x + 300, box.y + 300);
  await page.keyboard.press('t');
  const todo = page.locator('[data-canvas-card].card-todo');
  await expect(todo).toHaveCount(1);
  await page.keyboard.type('Film intro');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Edit rough cut');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await expect(todo.locator('.todo-text')).toHaveText(['Film intro', 'Edit rough cut']);
  await todo.locator('input[type="checkbox"]').first().click();
  await expect(todo.locator('li.done')).toHaveCount(1);
  await expect(todo.locator('.todo-progress span')).toHaveText('1/2');

  // heading
  await page.mouse.click(box.x + box.width - 50, box.y + 40);
  await page.keyboard.press('h');
  await page.keyboard.type('Video plan');
  await page.keyboard.press('Enter');
  await expect(page.locator('.card-heading .heading-text')).toHaveText('Video plan');

  // swatch from the right-click "Add here" menu
  await page.mouse.click(box.x + 60, box.y + box.height - 120, { button: 'right' });
  await page.getByRole('button', { name: /Add here/ }).click();
  await page.locator('.menu-grid button', { hasText: 'Colour' }).click();
  const sw = page.locator('[data-canvas-card].card-swatch');
  await expect(sw).toHaveCount(1);
  await page.getByLabel('Hex colour').fill('#3a86ff');
  await page.keyboard.press('Enter');
  await expect(sw.locator('.swatch-code').first()).toHaveText('#3A86FF');

  // colour + label + lock through the card menu
  await todo.click({ button: 'right', position: { x: 20, y: 8 } });
  await page.getByRole('button', { name: 'Colour teal' }).click();
  await expect(todo).toHaveAttribute('data-color', 'teal');
  await todo.click({ button: 'right', position: { x: 20, y: 8 } });
  await page.getByPlaceholder('New label').fill('urgent');
  await page.keyboard.press('Enter');
  await expect(todo.locator('.label-chip')).toHaveText('urgent');
  await page.keyboard.press('Escape');
  await todo.click({ button: 'right', position: { x: 20, y: 8 } });
  await page.getByRole('menuitem', { name: 'Lock', exact: true }).click();
  await expect(todo.locator('.lock-badge')).toHaveCount(1);
  // a locked card is not moved to the trash
  await todo.click({ position: { x: 20, y: 8 } });
  await page.keyboard.press('Delete');
  await expect(todo).toHaveCount(1);

  // label filter dims everything else
  await page.getByLabel('Filter by label').selectOption('urgent');
  await expect(sw).toHaveClass(/dimmed/);
  await expect(todo).not.toHaveClass(/dimmed/);
  await page.screenshot({ path: join(shots, 'phase2-cards.png') });
  await page.getByLabel('Filter by label').selectOption('');

  // everything survives a reload
  await page.waitForTimeout(800);
  await page.reload();
  await expect(page.locator('[data-canvas-card]')).toHaveCount(3, { timeout: 15_000 });
  await expect(page.locator('.card-todo')).toHaveAttribute('data-color', 'teal');
  await app.close();
});

test('align cards and restore an earlier version of the board', async () => {
  const { app, page } = await launchApp('history');
  await expect(page.getByTestId('board-title')).toHaveText('Home', { timeout: 20_000 });
  const box = (await page.getByTestId('canvas').boundingBox())!;
  for (const [x, y, t] of [[150, 120, 'One'], [420, 300, 'Two']] as const) {
    await page.mouse.dblclick(box.x + x, box.y + y);
    await page.keyboard.type(t);
    await page.keyboard.press('Escape');
  }
  const notes = page.locator('[data-canvas-card].card-note');
  await expect(notes).toHaveCount(2);

  // align left through the right-click menu
  await page.keyboard.press('Control+a');
  await notes.nth(1).click({ button: 'right' });
  await page.getByRole('button', { name: 'Align left' }).click();
  await expect.poll(async () => Math.round((await notes.nth(0).boundingBox())!.x - (await notes.nth(1).boundingBox())!.x)).toBe(0);

  // keep a version, delete everything, bring it back
  await page.keyboard.press('Escape');
  await page.getByTestId('open-history').click();
  await page.getByRole('button', { name: 'Save a version now' }).click();
  await expect(page.locator('.version-list li')).toHaveCount(1, { timeout: 5000 });
  await page.getByRole('button', { name: 'Close' }).click();
  await page.mouse.click(box.x + 700, box.y + 500);
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Delete');
  await expect(notes).toHaveCount(0);
  await page.getByTestId('open-history').click();
  await page.locator('.version-list li').last().getByRole('button', { name: 'Restore' }).click();
  await expect(notes).toHaveCount(2);
  await expect(notes.nth(0)).toContainText('One');
  // restoring is undoable too
  await page.keyboard.press('Control+z');
  await expect(notes).toHaveCount(0);
  await app.close();
});
