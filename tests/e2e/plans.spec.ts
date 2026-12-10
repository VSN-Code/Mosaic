import { test, expect } from '@playwright/test';
import { join } from 'node:path';
import { launchApp, repoRoot } from './launch';

const shots = join(repoRoot, 'test-output', 'shots');

test('due dates, Due soon, column status, project progress and [[ links', async () => {
  test.setTimeout(120_000);
  const { app, page } = await launchApp('plans');
  page.on('console', (m) => m.type() === 'error' && console.log('[renderer]', m.text()));
  await expect(page.getByTestId('board-title')).toHaveText('Home', { timeout: 20_000 });
  const box = (await page.getByTestId('canvas').boundingBox())!;

  // a note with a due date today
  await page.mouse.dblclick(box.x + 160, box.y + 140);
  await page.keyboard.type('Send the trailer');
  await page.keyboard.press('Escape');
  const first = page.locator('[data-canvas-card].card-note', { hasText: 'Send the trailer' });
  await expect(first).toHaveCount(1);
  const target = page.locator(`[data-eid="${await first.getAttribute('data-eid')}"]`);
  await target.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Due date…' }).click();
  await expect(page.getByTestId('due-dialog')).toBeVisible();
  await page.getByTestId('due-time').fill('23:59');
  await page.getByTestId('due-save').click();
  await expect(target.getByTestId('due-chip')).toHaveText(/Today 23:59/);

  // the bell counts it and "Due soon" lists it
  await expect(page.getByTestId('open-due').locator('.bell-count')).toHaveText('1', { timeout: 10_000 });
  await page.getByTestId('open-due').click();
  const rows = page.getByTestId('due-row');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('Send the trailer');
  await expect(page.getByTestId('plans-panel')).toBeVisible();
  await page.waitForTimeout(400); // let the panel finish fading in
  await page.screenshot({ path: join(shots, 'phase7-due-soon.png') });
  await rows.first().locator('input[type="checkbox"]').click();
  await expect(rows).toHaveCount(0, { timeout: 10_000 });
  await expect(target.getByTestId('due-chip')).toHaveClass(/done/);
  await expect(page.getByTestId('open-due').locator('.bell-count')).toHaveCount(0);
  await page.keyboard.press('Escape');

  // a new board with a status column and a to-do list shows its progress on its card
  await page.mouse.move(box.x + box.width - 200, box.y + 200);
  await page.keyboard.press('b');
  const boardCard = page.locator('[data-canvas-card].card-board');
  await expect(boardCard).toHaveCount(1);
  await boardCard.dblclick();
  await expect(page.getByTestId('board-title')).toHaveText('New board', { timeout: 10_000 });
  await page.mouse.move(box.x + 300, box.y + 300);
  await page.keyboard.press('t');
  await page.keyboard.type('Storyboard');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Shoot');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Edit');
  await page.keyboard.press('Escape');
  const todo = page.locator('[data-canvas-card].card-todo');
  await todo.locator('input[type="checkbox"]').first().click();
  await expect(todo.locator('li.done')).toHaveCount(1);

  await page.mouse.click(box.x + 40, box.y + 40);
  await page.keyboard.press('c');
  await page.keyboard.type('Finished');
  await page.keyboard.press('Escape');
  const col = page.locator('[data-canvas-card].card-column');
  await expect(col).toHaveCount(1);
  await col.locator('.column-header').click({ button: 'right' });
  await page.getByTestId('status-todo').click();
  await expect(col.getByTestId('column-status')).toHaveText('To do');
  await col.getByTestId('column-status').click();
  await expect(col.getByTestId('column-status')).toHaveText('Doing');

  await page.getByLabel('Back', { exact: true }).click();
  await expect(page.getByTestId('board-title')).toHaveText('Home', { timeout: 10_000 });
  await expect(boardCard.getByTestId('board-progress')).toContainText('1/3', { timeout: 10_000 });

  // projects overview
  await page.locator('.canvas').click({ button: 'right', position: { x: 40, y: box.height - 60 } });
  await page.getByRole('menuitem', { name: 'Projects overview…' }).click();
  const project = page.getByTestId('project-row').filter({ hasText: 'New board' });
  await expect(project).toContainText('1 of 3 done');
  await expect(project).toBeVisible();
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(shots, 'phase7-projects.png') });
  await page.keyboard.press('Escape');

  // [[ link from another note to the first one
  await page.mouse.dblclick(box.x + 160, box.y + 380);
  await page.keyboard.type('Before that, [[');
  const picker = page.getByTestId('link-picker');
  await expect(picker).toBeVisible();
  await page.keyboard.type('trailer');
  await expect(picker.locator('.link-picker-item').first()).toContainText('Send the trailer', { timeout: 10_000 });
  await page.screenshot({ path: join(shots, 'phase7-link-picker.png') });
  await page.keyboard.press('Enter');
  await expect(picker).toHaveCount(0);
  await page.keyboard.press('Escape');
  const source = page.locator('[data-canvas-card].card-note', { hasText: 'Before that' });
  await expect(source.locator('a[href^="#card/"]')).toHaveText('Send the trailer');

  // the target shows where it is linked from
  await expect(target.getByTestId('backlink-chip')).toHaveText('1', { timeout: 10_000 });
  await target.getByTestId('backlink-chip').click();
  await expect(page.getByTestId('backlinks')).toContainText('Before that');
  await page.keyboard.press('Escape');

  // clicking the link selects the card it points to
  await page.mouse.click(box.x + box.width - 60, box.y + box.height - 60);
  await source.locator('a[href^="#card/"]').click();
  await expect(target).toHaveClass(/selected/, { timeout: 10_000 });

  // everything is still there after a restart
  await page.waitForTimeout(800);
  await page.reload();
  await expect(page.getByTestId('board-title')).toHaveText('Home', { timeout: 15_000 });
  await expect(target.getByTestId('due-chip')).toHaveClass(/done/);
  await expect(target.getByTestId('backlink-chip')).toHaveText('1', { timeout: 10_000 });
  await app.close();
});
