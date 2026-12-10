import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { defaultSettings, type Settings } from '@shared/settings';
import { DailyBackups, REPLACED_DIR } from '../../src/main/dailyBackups';
import { WorkspaceStore } from '../../src/main/workspaceStore';
import { tmpDir } from './helpers';

async function setup(over: Partial<Settings> = {}) {
  const root = tmpDir('daily');
  const ws = await WorkspaceStore.open(join(root, 'ws'), 'W');
  const settings = { ...defaultSettings(), ...over };
  const backups = new DailyBackups(join(root, 'backups'), () => ws, () => settings);
  return { root, ws, settings, backups };
}

describe('daily backups', () => {
  it('makes one backup a day, only when switched on', async () => {
    const t = await setup();
    const day = new Date(2026, 11, 8, 12, 0);
    expect(await t.backups.runIfDue(day)).toBe('mosaic-2026-12-08.zip');
    expect(await t.backups.runIfDue(day)).toBeNull();
    const list = await t.backups.list();
    expect(list.map((b) => b.date)).toEqual(['2026-12-08']);
    expect(list[0]!.size).toBeGreaterThan(100);

    t.settings.dailyBackups = false;
    expect(await t.backups.runIfDue(new Date(2026, 11, 9, 12, 0))).toBeNull();
  });

  it('keeps only the newest ones', async () => {
    const t = await setup({ keepDailyBackups: 3 });
    for (let d = 1; d <= 5; d++) await t.backups.runIfDue(new Date(2026, 11, d, 12, 0));
    expect((await t.backups.list()).map((b) => b.date)).toEqual(['2026-12-05', '2026-12-04', '2026-12-03']);
  });

  it('restores boards and pictures without deleting anything', async () => {
    const t = await setup();
    const board = await t.ws.createBoard('Storyboard', t.ws.workspace.homeBoardId);
    writeFileSync(join(t.ws.assetsDir, 'old.png'), 'old picture');
    await t.backups.runIfDue(new Date(2026, 11, 8, 12, 0));

    // after the backup: rename the board, add a board, add a picture, lose a picture
    await t.ws.renameBoard(board.id, 'Storyboard v2');
    const later = await t.ws.createBoard('Made later', null);
    writeFileSync(join(t.ws.assetsDir, 'new.png'), 'new picture');
    rmSync(join(t.ws.assetsDir, 'old.png'));

    const keptIn = await t.backups.restore('mosaic-2026-12-08.zip', new Date(2026, 11, 9, 8, 30));
    expect((await t.ws.loadBoard(board.id)).title).toBe('Storyboard');
    expect(t.ws.listBoards().some((b) => b.id === later.id)).toBe(false);
    expect(readFileSync(join(t.ws.assetsDir, 'old.png'), 'utf8')).toBe('old picture');
    expect(readFileSync(join(t.ws.assetsDir, 'new.png'), 'utf8')).toBe('new picture');

    // what was replaced is kept
    expect(keptIn).toContain(REPLACED_DIR);
    const kept = readdirSync(join(keptIn, 'boards'));
    expect(kept).toContain(`${later.id}.json`);
    expect(JSON.parse(readFileSync(join(keptIn, 'boards', `${board.id}.json`), 'utf8')).title).toBe('Storyboard v2');
    expect(existsSync(join(keptIn, 'workspace.json'))).toBe(true);

    // the next backup doesn't include the set-aside boards
    const name = await t.backups.backupNow(new Date(2026, 11, 9, 9, 0));
    expect(name).toBe('mosaic-2026-12-09-090000.zip');
  });

  it('refuses names that are not its own backups', async () => {
    const t = await setup();
    await expect(t.backups.restore('../settings.json')).rejects.toThrow();
    await expect(t.backups.restore('mosaic-2026-01-01.zip')).rejects.toThrow(/no longer there/);
  });
});
