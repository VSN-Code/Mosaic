import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkWorkspaceFolder, folderStats, moveWorkspace, planMove } from '../../src/main/workspaceMove';
import { tmpDir } from './helpers';

function fakeWorkspace(base: string): string {
  const ws = join(base, 'Main');
  mkdirSync(join(ws, 'boards'), { recursive: true });
  mkdirSync(join(ws, 'assets'), { recursive: true });
  writeFileSync(join(ws, 'workspace.json'), JSON.stringify({ id: 'w1', name: 'Main', homeBoardId: 'b1' }));
  writeFileSync(join(ws, 'boards', 'b1.json'), JSON.stringify({ id: 'b1', title: 'Home' }));
  writeFileSync(join(ws, 'assets', 'pic.png'), Buffer.alloc(5000, 7));
  return ws;
}

describe('moving the workspace folder', () => {
  it('plans the new place and refuses odd ones', async () => {
    const base = tmpDir('wsmove');
    const ws = fakeWorkspace(base);
    const target = join(base, 'Sync');
    expect(await planMove(ws, target)).toEqual({ dest: join(target, 'Main') });
    expect(await planMove(ws, base)).toMatchObject({ error: expect.stringMatching(/already in that folder/) });
    expect(await planMove(ws, join(ws, 'boards'))).toMatchObject({ error: expect.stringMatching(/inside the workspace/) });
    mkdirSync(join(target, 'Main'), { recursive: true });
    writeFileSync(join(target, 'Main', 'other.txt'), 'x');
    expect(await planMove(ws, target)).toMatchObject({ error: expect.stringMatching(/already a folder/) });
  });

  it('copies everything, checks it, and keeps the old folder under a new name', async () => {
    const base = tmpDir('wsmove');
    const ws = fakeWorkspace(base);
    const dest = join(base, 'Sync', 'Main');
    const res = await moveWorkspace(ws, dest, new Date('2026-12-08T10:00:00Z'));
    expect(res.stats).toEqual({ files: 3, bytes: (await folderStats(dest)).bytes });
    expect(readFileSync(join(dest, 'boards', 'b1.json'), 'utf8')).toContain('Home');
    expect(res.oldKeptAs).toBe(`${ws} (moved 2026-12-08)`);
    expect(existsSync(join(res.oldKeptAs!, 'boards', 'b1.json'))).toBe(true);
    expect(existsSync(ws)).toBe(false);
  });

  it('accepts only real workspace folders to use', async () => {
    const base = tmpDir('wsmove');
    const ws = fakeWorkspace(base);
    expect(await checkWorkspaceFolder(ws)).toEqual({ name: 'Main' });
    expect(await checkWorkspaceFolder(join(ws, 'boards'))).toMatchObject({ error: expect.stringMatching(/workspace\.json/) });
  });
});
