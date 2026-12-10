import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { execSync } from 'node:child_process';
import { launchApp, repoRoot } from './launch';

async function waitForExit(pid: number) {
  for (let i = 0; i < 50; i++) {
    const out = execSync(`tasklist /FI "PID eq ${pid}" /NH`).toString();
    if (!out.includes(String(pid))) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  // helper processes release the single-instance lock right after
  await new Promise((r) => setTimeout(r, 1500));
}

async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 10, from.y + 10, { steps: 3 });
  await page.mouse.move(to.x, to.y, { steps: 10 });
  await page.mouse.up();
}

test('unsorted tray, paste, box select, zoomed-out view', async () => {
  const { app, page } = await launchApp('tray');
  await expect(page.getByTestId('board-title')).toHaveText('Home', { timeout: 20_000 });
  const box = (await page.getByTestId('canvas').boundingBox())!;

  // paste plain Markdown text onto the canvas -> a formatted note
  await page.mouse.move(box.x + 200, box.y + 150);
  await app.evaluate(({ clipboard }) => clipboard.writeText('## Packaging\n- Title ideas\n- [ ] Thumbnail sketch'));
  await page.keyboard.press('Control+v');
  const note = page.locator('[data-canvas-card].card-note');
  await expect(note).toHaveCount(1);
  await expect(note.locator('h2')).toHaveText('Packaging');
  await expect(note.locator('li[data-type="taskItem"]')).toHaveCount(1);

  // tick the checklist item without entering edit mode
  await note.locator('input[type="checkbox"]').click();
  await expect(note.locator('li[data-type="taskItem"]')).toHaveAttribute('data-checked', 'true');

  // drag the note into the Unsorted tray and back out
  const tray = (await page.locator('[data-drop="unsorted"]').boundingBox())!;
  const nb = (await note.boundingBox())!;
  await drag(page, { x: nb.x + 20, y: nb.y + 10 }, { x: tray.x + tray.width / 2, y: tray.y + 120 });
  await expect(page.locator('[data-tray-item]')).toHaveCount(1);
  await expect(page.locator('[data-canvas-card]')).toHaveCount(0);
  const ti = (await page.locator('[data-tray-item]').boundingBox())!;
  await drag(page, { x: ti.x + 20, y: ti.y + 10 }, { x: box.x + 300, y: box.y + 300 });
  await expect(page.locator('[data-tray-item]')).toHaveCount(0);
  await expect(page.locator('[data-canvas-card]')).toHaveCount(1);

  // two more notes, then box-select all three and move them together
  for (const [dx, dy] of [[600, 150], [600, 400]] as const) {
    await page.mouse.dblclick(box.x + dx, box.y + dy);
    await page.keyboard.type(`Note at ${dx},${dy}`);
    await page.keyboard.press('Escape');
  }
  await expect(page.locator('[data-canvas-card]')).toHaveCount(3);
  await page.mouse.move(box.x + 20, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(box.x + 200, box.y + 200, { steps: 3 });
  await page.mouse.move(box.x + box.width - 20, box.y + box.height - 20, { steps: 6 });
  await page.mouse.up();
  await expect(page.locator('[data-canvas-card].selected')).toHaveCount(3);
  await page.screenshot({ path: join(repoRoot, 'test-output/shots/08-box-select.png') });

  const before = await page.locator('[data-canvas-card]').evaluateAll((els) => els.map((e) => (e as HTMLElement).style.left));
  await page.keyboard.press('Shift+ArrowRight');
  const after = await page.locator('[data-canvas-card]').evaluateAll((els) => els.map((e) => (e as HTMLElement).style.left));
  expect(after.map((v, i) => parseFloat(v) - parseFloat(before[i]!))).toEqual([20, 20, 20]);

  // zoom far out -> simplified cards
  for (let i = 0; i < 8; i++) await page.keyboard.press('Control+-');
  await expect(page.locator('[data-canvas-card].lod').first()).toBeVisible();
  await page.screenshot({ path: join(repoRoot, 'test-output/shots/09-zoomed-out.png') });
  await page.keyboard.press('Control+0');

  // shortcuts sheet
  await page.keyboard.press('?');
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible();
  await page.waitForTimeout(200);
  await page.screenshot({ path: join(repoRoot, 'test-output/shots/10-shortcuts.png') });
  await page.keyboard.press('Escape');
  await app.close();
});

test('killing the app mid-save never corrupts the board', async () => {
  for (let round = 0; round < 3; round++) {
    const { app, page, home } = await launchApp('kill', { fresh: round === 0 });
    await expect(page.getByTestId('board-title')).toHaveText('Home', { timeout: 20_000 });
    const box = (await page.getByTestId('canvas').boundingBox())!;
    // some finished work…
    for (let i = 0; i < 6; i++) {
      await page.mouse.dblclick(box.x + 30 + (i % 3) * 300, box.y + 30 + round * 250 + Math.floor(i / 3) * 100);
      await page.keyboard.type(`r${round} n${i}`);
      await page.keyboard.press('Escape');
    }
    await page.waitForTimeout(1200);
    // …then non-stop typing (saves keep happening mid-edit) when the app dies
    await page.mouse.dblclick(box.x + 930, box.y + 30 + round * 250);
    const until = Date.now() + 2500 + Math.random() * 1500;
    while (Date.now() < until) await page.keyboard.type('lorem ipsum ', { delay: 5 });
    // hard kill of the whole app (like a crash or power cut): no chance to finish saving
    const pid = app.process().pid!;
    execSync(`taskkill /F /T /PID ${pid}`, { stdio: 'ignore' });
    await waitForExit(pid);

    const wsDir = join(home, 'data', 'workspaces', 'My Workspace');
    const ws = JSON.parse(readFileSync(join(wsDir, 'workspace.json'), 'utf8'));
    const text = readFileSync(join(wsDir, 'boards', `${ws.homeBoardId}.json`), 'utf8');
    const board = JSON.parse(text); // must never be half-written
    const notes = Object.values(board.elements) as { content: { html: string } }[];
    // everything finished before the typing burst survived
    for (let i = 0; i < 6; i++) expect(notes.some((n) => n.content.html.includes(`r${round} n${i}<`))).toBe(true);
  }
  // and it opens fine afterwards
  const { app, page } = await launchApp('kill', { fresh: false });
  await expect(page.locator('[data-canvas-card]').first()).toBeVisible({ timeout: 20_000 });
  await app.close();
});
