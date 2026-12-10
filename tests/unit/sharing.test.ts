import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

// the main-process modules import electron; these tests run in plain Node
vi.mock('electron', () => ({
  app: { isPackaged: false, getPath: () => '', getAppPath: () => '' },
  dialog: { showMessageBox: async () => ({ response: 0 }) },
  shell: { trashItem: async () => undefined },
  BrowserWindow: class {}
}));

const { writeZip, readZip, textOf } = await import('../../src/main/zipio');
const { PresetStore, readPresetFile } = await import('../../src/main/presetStore');
const { exportBoardPackage, importBoardPackage } = await import('../../src/main/boardPackage');
const { WorkspaceStore } = await import('../../src/main/workspaceStore');
const { filesFromArgv, openCommand, registryEntries } = await import('../../src/main/fileTypes');
const { boardToMarkdown, htmlToMarkdown } = await import('../../src/shared/markdownExport');
const { makeElement } = await import('../../src/shared/boardOps');
const { tmpDir } = await import('./helpers');
import type { Board, BoardElement } from '../../src/shared/model';

// a 1×1 transparent PNG
const PNG = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'));

async function workspace(name: string) {
  return WorkspaceStore.open(join(tmpDir(name), 'W'), 'W');
}

function add(board: Board, input: Parameters<typeof makeElement>[1]): BoardElement {
  const el = makeElement(board, input);
  board.elements[el.id] = el;
  return el;
}

describe('zip files', () => {
  it('round-trips stored and compressed entries, in memory and on disk', async () => {
    const dir = tmpDir('zip');
    const big = new Uint8Array(300_000).map((_, i) => i % 251);
    const src = join(dir, 'source.bin');
    writeFileSync(src, big);
    const zip = join(dir, 'a.zip');
    await writeZip(zip, [
      { name: 'manifest.json', data: new TextEncoder().encode('{"hello":"world"}') },
      { name: 'assets/pic.png', data: PNG, store: true },
      { name: 'files/0/source.bin', file: src, store: true }
    ]);
    const out = join(dir, 'out.bin');
    const parts = await readZip(zip, {
      maxMemory: 1e7,
      maxEntries: 10,
      route: (n) => (n === 'files/0/source.bin' ? { file: out } : 'memory')
    });
    expect(JSON.parse(textOf(parts.get('manifest.json'))!)).toEqual({ hello: 'world' });
    expect(Buffer.from(parts.get('assets/pic.png')!).equals(Buffer.from(PNG))).toBe(true);
    expect(Buffer.from(readFileSync(out)).equals(Buffer.from(big))).toBe(true);
  });

  it('refuses archives over the size limit', async () => {
    const dir = tmpDir('zip');
    const zip = join(dir, 'big.zip');
    await writeZip(zip, [{ name: 'x.bin', data: new Uint8Array(50_000) }]);
    await expect(readZip(zip, { maxMemory: 1000, maxEntries: 10, route: () => 'memory' })).rejects.toThrow();
  });
});

describe('preset files', () => {
  it('saves cards with pictures and nested boards, lists, and inserts them with fresh ids', async () => {
    const ws = await workspace('preset');
    const home = await ws.loadBoard(ws.workspace.homeBoardId);
    const asset = (await import('../../src/main/assets')).saveAssetBuffer;
    const pic = await asset(join(ws.dir, 'assets'), PNG, 'png');
    const inner = await ws.createBoard('Inside {{project_name}}', home.id);
    add(inner, { type: 'note', content: { html: '<p>Deep note</p>' } });
    await ws.saveBoard(inner);
    const elements = [
      add(home, { type: 'note', content: { html: '<p>Hello {{project_name}}</p>' }, location: { x: 100, y: 100 } }),
      add(home, { type: 'image', content: { asset: pic, alt: '' }, location: { x: 400, y: 100 } }),
      add(home, { type: 'board', content: { boardId: inner.id, color: null }, location: { x: 100, y: 300 } })
    ];

    const store = new PresetStore(tmpDir('presets'));
    const saved = await store.save(
      {
        name: 'Test preset', description: 'd', author: 'me', insertAs: 'cards', title: '{{project_name}}',
        variables: [], scaffold: [], elements, preview: PNG
      },
      ws
    );
    expect(saved.cardCount).toBe(3);
    expect(saved.boardCount).toBe(1);
    expect(saved.variables.map((v) => v.key)).toContain('project_name');

    const listed = await store.list();
    expect(listed.filter((p) => p.builtIn)).toHaveLength(6);
    expect(listed.some((p) => p.manifest.id === saved.manifest.id)).toBe(true);

    // insert into a different workspace: pictures and boards come along
    const ws2 = await workspace('preset2');
    const res = await store.insert(saved.manifest.id, { project_name: 'Moon' }, 'cards', ws2.workspace.homeBoardId, ws2);
    expect(res.elements).toHaveLength(3);
    expect(res.elements.map((e) => e.id)).not.toContain(elements[0]!.id);
    const note = res.elements.find((e) => e.type === 'note')!;
    expect(note.content.html).toBe('<p>Hello Moon</p>');
    const img = res.elements.find((e) => e.type === 'image')!;
    expect(existsSync(join(ws2.dir, 'assets', img.content.asset as string))).toBe(true);
    const boardCard = res.elements.find((e) => e.type === 'board')!;
    const newInner = await ws2.loadBoard(boardCard.content.boardId as string);
    expect(newInner.title).toBe('Inside Moon');
    expect(newInner.parentId).toBe(ws2.workspace.homeBoardId);
    expect(Object.values(newInner.elements)[0]?.content.html).toBe('<p>Deep note</p>');

    // as a new board: one board card holding everything
    const asBoard = await store.insert(saved.manifest.id, { project_name: 'Sun' }, 'board', ws2.workspace.homeBoardId, ws2);
    expect(asBoard.elements).toHaveLength(1);
    expect(asBoard.title).toBe('Sun');
    const holder = await ws2.loadBoard(asBoard.elements[0]!.content.boardId as string);
    expect(Object.keys(holder.elements)).toHaveLength(3);
  });

  it('imports a shared preset file and gives a clashing copy its own id', async () => {
    const ws = await workspace('preset');
    const home = await ws.loadBoard(ws.workspace.homeBoardId);
    const store = new PresetStore(tmpDir('presets'));
    const saved = await store.save(
      {
        name: 'Shared', description: '', author: '', insertAs: 'cards', title: 'Shared', variables: [], scaffold: [],
        elements: [add(home, { type: 'note', content: { html: '<p>x</p>' } })], preview: null
      },
      ws
    );
    const shared = join(tmpDir('out'), 'Shared.mosaicpreset');
    await store.exportTo(saved.manifest.id, shared);
    const loaded = await readPresetFile(shared, true);
    expect(loaded.manifest.name).toBe('Shared');
    const again = await store.importFile(shared);
    expect(again.manifest.id).not.toBe(saved.manifest.id);
    expect((await store.list()).filter((p) => p.manifest.name === 'Shared')).toHaveLength(2);
  });

  it('turns a broken file into a clear error', async () => {
    const bad = join(tmpDir('bad'), 'Broken.mosaicpreset');
    writeFileSync(bad, 'not a zip');
    await expect(readPresetFile(bad, false)).rejects.toThrow();
  });

  it('inserts the YouTube starter preset as a full board', async () => {
    const ws = await workspace('yt');
    const store = new PresetStore(tmpDir('presets'));
    const res = await store.insert('builtin-youtube-video', { project_name: 'Moon Base', number: '42' }, 'board', ws.workspace.homeBoardId, ws);
    expect(res.title).toContain('Moon Base');
    const b = await ws.loadBoard(res.elements[0]!.content.boardId as string);
    const columns = Object.values(b.elements).filter((e) => e.type === 'column').map((e) => e.content.title);
    expect(columns).toEqual(expect.arrayContaining(['The video', 'Script beats', 'Key numbers', 'Packaging', 'Footage to-do', 'Graphics to-do', 'Before recording']));
    const folder = Object.values(b.elements).find((e) => e.type === 'folder')!;
    expect(folder.content.alias).toBe('{VIDEOS}\\Video 42 - Moon Base');
  });
});

describe('shared boards (.mosaicboard)', () => {
  it('round-trips a board with nested boards, pictures and embedded files', async () => {
    const ws = await workspace('pkg');
    const filesDir = tmpDir('pkgfiles');
    const real = join(filesDir, 'notes.txt');
    writeFileSync(real, 'hello there');
    const top = await ws.createBoard('Trip', ws.workspace.homeBoardId);
    const sub = await ws.createBoard('Day 1', top.id);
    add(sub, { type: 'note', content: { html: '<p>Beach</p>' } });
    await ws.saveBoard(sub);
    const pic = await (await import('../../src/main/assets')).saveAssetBuffer(join(ws.dir, 'assets'), PNG, 'png');
    add(top, { type: 'image', content: { asset: pic, alt: '' } });
    add(top, { type: 'board', content: { boardId: sub.id, color: null } });
    add(top, { type: 'file', content: { alias: real, path: real, name: 'notes.txt', ext: 'txt', size: 11, mtime: null, cover: null, shortcut: null } });
    await ws.saveBoard(top);

    const out = tmpDir('pkgout');
    const dest = await exportBoardPackage(null, ws, [], 'me', top.id, 'embed', async (name) => join(out, name));
    expect(dest).toBe(join(out, 'Trip.mosaicboard'));

    const ws2 = await workspace('pkg2');
    const res = await importBoardPackage(dest!, ws2.workspace.homeBoardId, ws2, []);
    expect(res.title).toBe('Trip');
    expect(res.boards).toHaveLength(2);
    expect(res.embeddedFiles).toBe(1);
    const trip = await ws2.loadBoard(res.element.content.boardId as string);
    expect(trip.parentId).toBe(ws2.workspace.homeBoardId);
    const fileCard = Object.values(trip.elements).find((e) => e.type === 'file')!;
    const copied = fileCard.content.path as string;
    expect(copied.startsWith(join(ws2.dir, 'files'))).toBe(true);
    expect(readFileSync(copied, 'utf8')).toBe('hello there');
    const img = Object.values(trip.elements).find((e) => e.type === 'image')!;
    expect(existsSync(join(ws2.dir, 'assets', img.content.asset as string))).toBe(true);
    const day = await ws2.loadBoard(Object.values(trip.elements).find((e) => e.type === 'board')!.content.boardId as string);
    expect(day.title).toBe('Day 1');
    expect(day.parentId).toBe(trip.id);
  });

  it('keeps file references as they were in reference mode', async () => {
    const ws = await workspace('pkg');
    const top = await ws.createBoard('Refs', ws.workspace.homeBoardId);
    add(top, { type: 'file', content: { alias: 'C:\\nowhere\\a.txt', path: 'C:\\nowhere\\a.txt', name: 'a.txt', ext: 'txt', size: 1, mtime: null, cover: null, shortcut: null } });
    await ws.saveBoard(top);
    const out = tmpDir('pkgout');
    const dest = await exportBoardPackage(null, ws, [], '', top.id, 'reference', async (name) => join(out, name));
    const ws2 = await workspace('pkg2');
    const res = await importBoardPackage(dest!, ws2.workspace.homeBoardId, ws2, []);
    expect(res.embeddedFiles).toBe(0);
    const b = await ws2.loadBoard(res.element.content.boardId as string);
    expect(Object.values(b.elements)[0]?.content.path).toBe('C:\\nowhere\\a.txt');
  });
});

describe('opening files from Explorer', () => {
  it('writes per-user registry keys for both file types', () => {
    const cmd = openCommand('C:\\Apps\\Mosaic\\Mosaic.exe', null);
    expect(cmd).toBe('"C:\\Apps\\Mosaic\\Mosaic.exe" "%1"');
    const entries = registryEntries(cmd, 'C:\\Apps\\Mosaic\\Mosaic.exe');
    expect(entries.every(([k]) => k.startsWith('HKCU\\Software\\Classes\\'))).toBe(true);
    expect(entries).toContainEqual(['HKCU\\Software\\Classes\\.mosaicpreset', null, 'Mosaic.Preset']);
    expect(entries).toContainEqual(['HKCU\\Software\\Classes\\Mosaic.Board\\shell\\open\\command', null, cmd]);
  });

  it('picks preset and board files out of the command line', () => {
    const dir = tmpDir('argv');
    const p = join(dir, 'a.mosaicpreset');
    const b = join(dir, 'B.MosaicBoard');
    writeFileSync(p, '');
    writeFileSync(b, '');
    expect(filesFromArgv(['Mosaic.exe', '--flag', p, b, join(dir, 'missing.mosaicpreset')])).toEqual([
      { path: p, kind: 'preset' },
      { path: b, kind: 'board' }
    ]);
  });
});

describe('Markdown export', () => {
  it('converts rich text', () => {
    expect(htmlToMarkdown('<h2>Plan</h2><p>Some <strong>bold</strong> and <em>soft</em> text with <a href="https://x.org">a link</a>.</p>')).toBe(
      '### Plan\n\nSome **bold** and *soft* text with [a link](https://x.org).'
    );
    expect(htmlToMarkdown('<ul><li><p>one</p></li><li><p>two</p></li></ul>')).toBe('- one\n- two');
    expect(htmlToMarkdown('<ul data-type="taskList"><li data-checked="true"><p>done</p></li><li data-checked="false"><p>open</p></li></ul>')).toBe(
      '- [x] done\n- [ ] open'
    );
    expect(htmlToMarkdown('<p>a &amp; b</p><blockquote><p>quoted</p></blockquote>')).toBe('a & b\n\n> quoted');
  });

  it('writes a board in reading order with columns as sections and pictures as files', () => {
    const b = { elements: {}, title: 'Video' } as unknown as Board;
    add(b, { type: 'note', content: { html: '<p>Second</p>' }, location: { x: 500, y: 0 } });
    add(b, { type: 'note', content: { html: '<p>First</p>' }, location: { x: 0, y: 10 } });
    const col = add(b, { type: 'column', content: { title: 'Script beats' }, location: { x: 0, y: 400 } });
    add(b, { type: 'note', content: { html: '<p>Hook</p>' }, location: { section: 'column', parentId: col.id, index: 0 } });
    add(b, { type: 'image', content: { asset: 'abc123.png', alt: '' }, location: { x: 0, y: 900 } });
    const { markdown, assets } = boardToMarkdown(b, {}, () => '');
    expect(markdown.indexOf('First')).toBeLessThan(markdown.indexOf('Second'));
    expect(markdown).toMatch(/## Script beats[\s\S]*Hook/);
    expect(markdown).toContain('{{FILES}}/abc123.png');
    expect(assets).toContain('abc123.png');
  });
});
