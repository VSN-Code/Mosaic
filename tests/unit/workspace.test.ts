import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { WorkspaceStore, sanitizeWorkspaceName } from '../../src/main/workspaceStore';
import { SettingsStore } from '../../src/main/settingsStore';
import { tmpDir } from './helpers';

describe('WorkspaceStore', () => {
  it('creates a new workspace with a Home board', async () => {
    const dir = join(tmpDir('ws'), 'My Workspace');
    const ws = await WorkspaceStore.open(dir, 'My Workspace');
    expect(ws.workspace.name).toBe('My Workspace');
    const boards = ws.listBoards();
    expect(boards).toHaveLength(1);
    expect(boards[0]?.title).toBe('Home');
    expect(existsSync(join(dir, 'assets'))).toBe(true);
    expect(existsSync(join(dir, 'trash'))).toBe(true);
  });

  it('reopens an existing workspace and keeps boards', async () => {
    const dir = join(tmpDir('ws'), 'W');
    const ws = await WorkspaceStore.open(dir, 'W');
    const child = await ws.createBoard('Video 12', ws.workspace.homeBoardId);
    const again = await WorkspaceStore.open(dir, 'W');
    expect(again.workspace.id).toBe(ws.workspace.id);
    const loaded = await again.loadBoard(child.id);
    expect(loaded.title).toBe('Video 12');
    expect(loaded.parentId).toBe(ws.workspace.homeBoardId);
  });

  it('moves trashed boards to the trash folder instead of deleting', async () => {
    const dir = join(tmpDir('ws'), 'W');
    const ws = await WorkspaceStore.open(dir, 'W');
    const b = await ws.createBoard('Temp', null);
    await ws.trashBoard(b.id);
    expect(ws.listBoards().some((x) => x.id === b.id)).toBe(false);
    expect(readdirSync(join(dir, 'trash')).some((f) => f.includes(b.id))).toBe(true);
    await expect(ws.trashBoard(ws.workspace.homeBoardId)).rejects.toThrow();
  });

  it('rejects unsafe board ids (no path tricks)', async () => {
    const ws = await WorkspaceStore.open(join(tmpDir('ws'), 'W'), 'W');
    await expect(ws.loadBoard('../../settings')).rejects.toThrow(/Invalid board id/);
  });

  it('loads a damaged board from its backup', async () => {
    const dir = join(tmpDir('ws'), 'W');
    const ws = await WorkspaceStore.open(dir, 'W');
    const b = await ws.createBoard('One', null);
    await ws.saveBoard({ ...b, title: 'Two' });
    writeFileSync(join(dir, 'boards', `${b.id}.json`), '{ broken');
    const loaded = await ws.loadBoard(b.id);
    expect(loaded.title).toBe('One');
  });
});

describe('sanitizeWorkspaceName', () => {
  it('strips characters Windows does not allow', () => {
    expect(sanitizeWorkspaceName('a<b>:c"d/e\\f|g?h*')).toBe('abcdefgh');
    expect(sanitizeWorkspaceName('CON')).toBe('Workspace');
    expect(sanitizeWorkspaceName('name. ')).toBe('name');
  });
});

describe('SettingsStore', () => {
  it('creates defaults, saves updates, and keeps unknown keys', async () => {
    const f = join(tmpDir('settings'), 'settings.json');
    const s = new SettingsStore(f);
    expect((await s.load()).gridSize).toBe(20);
    await s.update({ gridSize: 40, futureKey: 'kept' });
    const s2 = new SettingsStore(f);
    const loaded = await s2.load();
    expect(loaded.gridSize).toBe(40);
    expect(loaded.futureKey).toBe('kept');
  });
});

describe('app trash', () => {
  it('stores, lists and gives back deleted elements', async () => {
    const ws = await WorkspaceStore.open(join(tmpDir('trash'), 'W'), 'W');
    const home = ws.workspace.homeBoardId;
    const el = {
      id: 'e1', type: 'note' as const, location: { parentId: null, section: 'canvas' as const, x: 0, y: 0, index: 0 },
      size: { w: 200, h: null }, zIndex: 1, style: {}, locked: false, labels: [], createdAt: 'x', updatedAt: 'x',
      content: { html: '<p>Hello <b>there</b></p>' }
    };
    const entry = await ws.trashElements(home, [el]);
    const list = await ws.listTrash();
    expect(list).toHaveLength(1);
    expect(list[0]?.preview).toBe('Hello there');
    const taken = await ws.takeTrashEntry(entry.id);
    expect(taken.elements[0]?.id).toBe('e1');
    expect(await ws.listTrash()).toHaveLength(0);
    await ws.addElementsToBoard(home, taken.elements);
    expect((await ws.loadBoard(home)).elements.e1).toBeDefined();
  });

  it('renames boards', async () => {
    const ws = await WorkspaceStore.open(join(tmpDir('trash'), 'W'), 'W');
    const b = await ws.createBoard('Old', null);
    await ws.renameBoard(b.id, 'New');
    expect(ws.listBoards().find((x) => x.id === b.id)?.title).toBe('New');
  });
});
