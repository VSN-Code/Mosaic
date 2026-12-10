import { test, expect, type Page } from '@playwright/test';
import { join } from 'node:path';
import { launchApp, repoRoot } from './launch';

async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 8, from.y + 8, { steps: 2 });
  await page.mouse.move(to.x, to.y, { steps: 10 });
  await page.mouse.up();
}

test('arrows connect cards and follow them; frames carry their cards', async () => {
  const { app, page } = await launchApp('lines');
  await expect(page.getByTestId('board-title')).toHaveText('Home', { timeout: 20_000 });
  const box = (await page.getByTestId('canvas').boundingBox())!;

  // two notes
  for (const [x, y, t] of [[150, 200, 'Idea'], [600, 380, 'Script']] as const) {
    await page.mouse.dblclick(box.x + x, box.y + y);
    await page.keyboard.type(t);
    await page.keyboard.press('Escape');
  }
  const notes = page.locator('[data-canvas-card].card-note');
  await expect(notes).toHaveCount(2);

  // draw an arrow from the first note's knob to the second note
  await notes.nth(0).click();
  const knob = (await page.getByTestId('connector-knob').boundingBox())!;
  const second = (await notes.nth(1).boundingBox())!;
  await drag(page, { x: knob.x + 7, y: knob.y + 7 }, { x: second.x + 60, y: second.y + 20 });
  const stroke = page.locator('path[data-line]');
  await expect(stroke).toHaveCount(1);

  // moving the second note drags the arrow end along
  const before = await stroke.getAttribute('d');
  const s2 = (await notes.nth(1).boundingBox())!;
  await drag(page, { x: s2.x + 40, y: s2.y + 10 }, { x: s2.x + 40, y: s2.y + 210 });
  await expect.poll(() => stroke.getAttribute('d')).not.toBe(before);

  // style it: dashed, curved, label
  await page.getByTestId('line-hit').click({ button: 'right', force: true });
  await page.getByRole('button', { name: 'Dashed' }).click();
  await expect(stroke).toHaveAttribute('stroke-dasharray', /\d/);
  await page.keyboard.press('Escape');
  await page.getByTestId('line-hit').dblclick({ force: true });
  await page.keyboard.type('leads to');
  await page.keyboard.press('Enter');
  await expect(page.locator('.line-label span')).toHaveText('leads to');

  // deleting a connected note keeps the arrow, now loose
  await notes.nth(1).click();
  await page.keyboard.press('Delete');
  await expect(stroke).toHaveCount(1);
  await page.keyboard.press('Control+z');
  await expect(notes).toHaveCount(2);

  // a frame around the first note carries it when moved
  await page.mouse.click(box.x + 20, box.y + box.height - 20);
  await page.keyboard.press('f');
  const frame = page.locator('[data-canvas-card].card-frame');
  await expect(frame).toHaveCount(1);
  // put the frame behind the first note by dragging its top edge
  const fb = (await frame.boundingBox())!;
  const n1 = (await notes.nth(0).boundingBox())!;
  await drag(page, { x: fb.x + fb.width / 2, y: fb.y + 1 }, { x: n1.x - 40 + fb.width / 2, y: n1.y - 40 + 1 });
  const n1Before = (await notes.nth(0).boundingBox())!;
  const fb2 = (await frame.boundingBox())!;
  await drag(page, { x: fb2.x + fb2.width / 2, y: fb2.y + 1 }, { x: fb2.x + fb2.width / 2 + 100, y: fb2.y + 1 + 60 });
  const n1After = (await notes.nth(0).boundingBox())!;
  expect(Math.round(n1After.x - n1Before.x)).toBeGreaterThan(80);
  expect(Math.round(n1After.y - n1Before.y)).toBeGreaterThan(40);
  await page.keyboard.press('Escape');
  await page.screenshot({ path: join(repoRoot, 'test-output', 'shots', 'phase2-lines.png') });
  await app.close();
});
