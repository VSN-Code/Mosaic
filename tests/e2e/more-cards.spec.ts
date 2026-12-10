import { test, expect } from '@playwright/test';
import { join } from 'node:path';
import { launchApp, repoRoot } from './launch';

test('table, sketch, document and comments', async () => {
  const { app, page } = await launchApp('more-cards');
  await expect(page.getByTestId('board-title')).toHaveText('Home', { timeout: 20_000 });
  const box = (await page.getByTestId('canvas').boundingBox())!;

  // table: type, Tab across, Tab past the end adds a row
  await page.getByTestId('tool-table').click();
  const table = page.locator('[data-canvas-card].card-table');
  await expect(table).toHaveCount(1);
  await page.keyboard.type('Shot');
  await page.keyboard.press('Tab');
  await page.keyboard.type('Length');
  await page.keyboard.press('Tab');
  await page.keyboard.type('Done');
  for (let i = 0; i < 7; i++) await page.keyboard.press('Tab');
  await page.keyboard.type('Intro');
  await page.keyboard.press('Escape');
  await expect(table.locator('tr')).toHaveCount(4);
  await expect(table.locator('th')).toHaveText(['Shot', 'Length', 'Done']);
  await expect(table.locator('tr').nth(3).locator('td').first()).toHaveText('Intro');
  await page.keyboard.press('Escape');

  // drag the table out of the way
  const tb = (await table.boundingBox())!;
  await page.mouse.move(tb.x + 4, tb.y + 4);
  await page.mouse.down();
  await page.mouse.move(box.x + 60, box.y + 60, { steps: 8 });
  await page.mouse.up();

  // sketch: draw a stroke, then undo/redo it
  await page.getByTestId('tool-sketch').click();
  const sketch = page.locator('[data-canvas-card].card-sketch');
  await sketch.dblclick();
  const sb = (await page.getByTestId('sketch-surface').boundingBox())!;
  await page.mouse.move(sb.x + 40, sb.y + 40);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(sb.x + 40 + i * 20, sb.y + 40 + (i % 2) * 30);
  await page.mouse.up();
  await expect(sketch.locator('svg.sketch-svg path')).toHaveCount(1);
  await page.keyboard.press('Control+z');
  await expect(sketch.locator('svg.sketch-svg path')).toHaveCount(0);
  await page.keyboard.press('Control+y');
  await expect(sketch.locator('svg.sketch-svg path')).toHaveCount(1);
  await page.keyboard.press('Escape');

  // comment pinned to the sketch
  await sketch.click({ button: 'right', position: { x: 10, y: 10 } });
  await page.getByRole('menuitem', { name: 'Add comment' }).click();
  await page.keyboard.type('Make it brighter');
  await page.keyboard.press('Enter');
  const comment = page.locator('[data-canvas-card].card-comment');
  await expect(comment.locator('.comment-text')).toHaveText('Make it brighter');
  // the comment travels with its card
  const cBefore = (await comment.boundingBox())!;
  const skb = (await sketch.boundingBox())!;
  await page.mouse.move(skb.x + skb.width / 2, skb.y + skb.height - 10);
  await page.mouse.down();
  await page.mouse.move(skb.x + skb.width / 2 + 10, skb.y + skb.height - 10, { steps: 2 });
  await page.mouse.move(skb.x + skb.width / 2 + 150, skb.y + skb.height + 40, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => Math.round((await comment.boundingBox())!.x - cBefore.x)).toBeGreaterThan(100);
  await comment.locator('.comment-resolve').click();
  await expect(comment.locator('.comment.resolved')).toHaveCount(1);

  // document: write in the full view, card shows the title
  await page.mouse.click(box.x + box.width - 80, box.y + box.height - 80);
  await page.getByTestId('tool-document').click();
  const doc = page.locator('[data-canvas-card].card-document');
  await doc.dblclick();
  await page.getByLabel('Document title').fill('Script draft');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Open on a close-up of the product.');
  await page.screenshot({ path: join(repoRoot, 'test-output', 'shots', 'phase2-document.png') });
  await page.getByRole('button', { name: '← Back to board' }).click();
  await expect(doc.locator('.doc-title')).toHaveText('Script draft');
  await expect(doc.locator('.doc-snippet')).toContainText('close-up');
  await page.mouse.click(box.x + box.width / 2, box.y + 20);
  await page.screenshot({ path: join(repoRoot, 'test-output', 'shots', 'phase2-more.png') });

  // all of it survives a reload
  await page.waitForTimeout(800);
  await page.reload();
  await expect(page.locator('[data-canvas-card]')).toHaveCount(4, { timeout: 15_000 });
  await expect(page.locator('.card-sketch svg.sketch-svg path')).toHaveCount(1);

  // zoomed far out every card still shows something recognisable
  for (let i = 0; i < 7; i++) await page.keyboard.press('Control+-');
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(repoRoot, 'test-output', 'shots', 'phase2-zoomed-out.png') });
  await app.close();
});
