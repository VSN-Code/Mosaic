import { describe, expect, it } from 'vitest';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  buildExclusions, cardMatchQuery, elementText, excludedAnywhere, htmlToText, isExcluded, nameMatchQuery,
  parseEverythingCsv, passesFilters, scoreLabel, scoreName, DEFAULT_EXCLUSIONS, HIT_END, HIT_START, type FileHit, type IndexStatus
} from '../../src/shared/search';
import { parentKey, pathKey, SearchIndex } from '../../src/main/search/indexDb';
import { FileScanner } from '../../src/main/search/scanner';
import { defaultContent } from '../../src/shared/boardOps';
import type { BoardElement } from '../../src/shared/model';
import { tmpDir } from './helpers';

const el = (type: BoardElement['type'], content: Record<string, unknown>): BoardElement =>
  ({ id: 'e1', type, content: { ...defaultContent(type), ...content } }) as unknown as BoardElement;

describe('card text', () => {
  it('turns editor HTML into plain text', () => {
    expect(htmlToText('<h1>Video idea</h1><p>Hook in <strong>5&nbsp;seconds</strong> &amp; more</p>')).toBe('Video idea\nHook in 5 seconds & more');
    expect(htmlToText('<p>caf&#233; &#x263A;</p>')).toBe('café ☺');
  });

  it('finds the words in every kind of card', () => {
    expect(elementText(el('note', { html: '<p>Script beats</p><p>Intro</p>' }))).toMatchObject({ title: 'Script beats', body: 'Script beats\nIntro' });
    expect(elementText(el('todo', { title: 'Shots', items: [{ id: 'a', text: 'Drone', done: false, due: null }] }))?.body).toBe('Drone');
    expect(elementText(el('table', { rows: [[{ t: 'Name' }, { t: 'Cost' }], [{ t: 'Lens' }, { t: '200' }]] }))).toMatchObject({ title: 'Name | Cost', body: 'Lens | 200' });
    expect(elementText(el('file', { name: 'Donut1.blend', path: 'D:\\Blender\\Donut1.blend' }))?.title).toBe('Donut1.blend');
    expect(elementText(el('link', { url: 'https://example.com', title: '', description: 'An example' }))?.title).toBe('https://example.com');
    expect(elementText(el('note', { html: '' }))).toBeNull();
    expect(elementText(el('sketch', {}))).toBeNull();
  });
});

describe('queries and ranking', () => {
  it('builds safe full-text queries', () => {
    expect(cardMatchQuery('drone shot')).toBe('"drone" AND "shot"*');
    expect(cardMatchQuery('  "quote" (x) ')).toBe('"quote" AND "x"*');
    expect(cardMatchQuery('   ')).toBeNull();
    expect(nameMatchQuery('tv render')).toBe('"render"');
    expect(nameMatchQuery('ab')).toBeNull();
  });

  it('ranks exact names over starts of names over starts of words over anywhere', () => {
    const names = ['Old donut.blend', 'Donut1.blend', 'donut.blend', 'mydonutfile.blend', 'Donut render final.png'];
    const ranked = [...names].sort((a, b) => scoreName('donut', b) - scoreName('donut', a));
    expect(ranked[0]).toBe('donut.blend');
    expect(ranked.indexOf('Donut1.blend')).toBeLessThan(ranked.indexOf('Old donut.blend'));
    expect(ranked.indexOf('Old donut.blend')).toBeLessThan(ranked.indexOf('mydonutfile.blend'));
    expect(scoreName('donut cake', 'Donut1.blend')).toBe(0);
    expect(scoreName('tv render', 'TV Render.blend')).toBeGreaterThan(scoreName('tv render', 'Render of a TV.blend'));
  });

  it('matches command names loosely', () => {
    expect(scoreLabel('new note', 'New note')).toBeGreaterThan(scoreLabel('new note', 'New board'));
    expect(scoreLabel('nn', 'New note')).toBeGreaterThan(0);
    expect(scoreLabel('zz', 'New note')).toBe(0);
  });

  it('applies filters', () => {
    const now = Date.parse('2026-12-08T12:00:00Z');
    const hit: FileHit = { path: 'D:\\Art\\cat.png', name: 'cat.png', ext: 'png', kind: 'file', size: 50_000, mtime: now - 3 * 86_400_000, score: 1 };
    expect(passesFilters(hit, { text: '', category: 'image' }, now)).toBe(true);
    expect(passesFilters(hit, { text: '', category: 'video' }, now)).toBe(false);
    expect(passesFilters(hit, { text: '', category: 'folder' }, now)).toBe(false);
    expect(passesFilters(hit, { text: '', ext: '.PNG' }, now)).toBe(true);
    expect(passesFilters(hit, { text: '', size: 'small' }, now)).toBe(true);
    expect(passesFilters(hit, { text: '', size: 'large' }, now)).toBe(false);
    expect(passesFilters(hit, { text: '', modified: 'week' }, now)).toBe(true);
    expect(passesFilters(hit, { text: '', modified: 'day' }, now)).toBe(false);
    expect(passesFilters(hit, { text: '', location: 'd:\\art' }, now)).toBe(true);
    expect(passesFilters(hit, { text: '', location: 'D:\\Ar' }, now)).toBe(false);
  });
});

describe('exclusions', () => {
  const ex = buildExclusions([...DEFAULT_EXCLUSIONS, 'D:\\Private', '*.tmp-cache'], ['D:\\Apps\\Mosaic']);
  it('skips names anywhere and whole folders by path', () => {
    expect(isExcluded('D:\\code\\node_modules', 'node_modules', ex, true)).toBe(true);
    expect(isExcluded('C:\\Program Files', 'Program Files', ex, true)).toBe(true);
    expect(isExcluded('D:\\Private', 'Private', ex, true)).toBe(true);
    expect(isExcluded('D:\\Private\\x', 'x', ex, true)).toBe(true);
    expect(isExcluded('D:\\Privateer', 'Privateer', ex, true)).toBe(false);
    expect(isExcluded('D:\\Apps\\Mosaic\\data', 'data', ex, true)).toBe(true);
    expect(isExcluded('D:\\a\\b.tmp-cache', 'b.tmp-cache', ex, true)).toBe(true);
    expect(isExcluded('D:\\a\\desktop.ini', 'desktop.ini', ex, false)).toBe(true);
    expect(isExcluded('D:\\$Recycle.Bin', '$Recycle.Bin', ex, true)).toBe(true);
    expect(isExcluded('D:\\Art\\cat.png', 'cat.png', ex, false)).toBe(false);
  });
  it('checks every folder on the way', () => {
    expect(excludedAnywhere('D:\\code\\node_modules\\react\\index.js', ex, false)).toBe(true);
    expect(excludedAnywhere('D:\\Art\\cat.png', ex, false)).toBe(false);
  });
});

describe('Everything output', () => {
  it('reads es.exe CSV output', () => {
    const csv = [
      'Filename,Size,Date Modified,Attributes',
      '"D:\\Blender\\Donut1.blend",812345,2026-11-26T10:12:00,A',
      '"D:\\Blender\\Old, ""best"" renders",,2026-01-02T03:04:05,D'
    ].join('\r\n');
    const rows = parseEverythingCsv(csv);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ name: 'Donut1.blend', ext: 'blend', kind: 'file', size: 812345 });
    expect(rows[0]!.mtime).toBe(Date.parse('2026-11-26T10:12:00'));
    expect(rows[1]).toMatchObject({ name: 'Old, "best" renders', kind: 'folder', size: null, ext: '' });
  });
});

describe('search index', () => {
  it('keys paths without case and finds parents', () => {
    expect(pathKey('D:\\Art\\')).toBe('d:\\art');
    expect(pathKey('D:\\')).toBe('d:\\');
    expect(parentKey('D:\\Art\\cat.png')).toBe('d:\\art');
    expect(parentKey('D:\\Art')).toBe('d:\\');
    expect(parentKey('D:\\')).toBe('');
  });

  it('finds card text across boards, with highlighted snippets', () => {
    const db = new SearchIndex(':memory:');
    db.useWorkspace('ws1');
    db.replaceBoard('b1', 'Video plan', 't1', [
      { id: 'n1', type: 'note', title: 'Hook', body: 'Open with the drone shot over the lake' },
      { id: 'n2', type: 'heading', title: 'Script beats', body: '' }
    ]);
    db.replaceBoard('b2', 'Moodboard', 't1', [{ id: 'n3', type: 'note', title: 'Colours', body: 'Warm orange drones at dusk' }]);
    const hits = db.searchCards('drone');
    expect(hits.map((h) => h.elementId).sort()).toEqual(['n1', 'n3']);
    const h1 = hits.find((h) => h.elementId === 'n1')!;
    expect(h1.boardTitle).toBe('Video plan');
    expect(h1.snippet).toContain(`${HIT_START}drone${HIT_END}`);
    expect(db.searchCards('script be').map((h) => h.elementId)).toEqual(['n2']);
    // replacing a board's cards drops the old ones
    db.replaceBoard('b1', 'Video plan', 't2', [{ id: 'n4', type: 'note', title: 'x', body: 'nothing here' }]);
    expect(db.searchCards('drone').map((h) => h.elementId)).toEqual(['n3']);
    expect(db.boardStamps().get('b1')).toBe('t2');
    expect(db.searchBoards('mood').map((b) => b.boardId)).toEqual(['b2']);
    // another workspace starts empty
    db.useWorkspace('ws2');
    expect(db.searchCards('drones')).toEqual([]);
    db.close();
  });

  it('finds files by any part of the name, with filters', () => {
    const db = new SearchIndex(':memory:');
    const now = Date.now();
    const add = (path: string, isDir = false, size: number | null = 1000, age = 0) =>
      db.upsert({ path, name: path.slice(path.lastIndexOf('\\') + 1), isDir, size: isDir ? null : size, mtime: now - age * 86_400_000 });
    add('D:\\Blender', true);
    add('D:\\Blender\\Donut1.blend', false, 800_000);
    add('D:\\Blender\\TV Render.blend', false, 2_000_000, 40);
    add('D:\\Blender\\renders', true);
    add('D:\\Blender\\renders\\donut_final.png', false, 3_000_000, 2);
    add('D:\\Music\\ab.mp3', false, 4_000_000);
    expect(db.searchFiles({ text: 'donut' }).map((h) => h.name)).toEqual(['Donut1.blend', 'donut_final.png']);
    expect(db.searchFiles({ text: 'nut' }).length).toBe(2);
    expect(db.searchFiles({ text: 'tv render' }).map((h) => h.name)).toEqual(['TV Render.blend']);
    expect(db.searchFiles({ text: 'ab' }).map((h) => h.name)).toEqual(['ab.mp3']);
    expect(db.searchFiles({ text: 'render', category: 'folder' }).map((h) => h.name)).toEqual(['renders']);
    expect(db.searchFiles({ text: 'donut', category: 'image' }).map((h) => h.name)).toEqual(['donut_final.png']);
    expect(db.searchFiles({ text: '', category: 'blend', modified: 'week' }).map((h) => h.name)).toEqual(['Donut1.blend']);
    expect(db.searchFiles({ text: 'blend', sort: 'size' }).map((h) => h.name)).toEqual(['TV Render.blend', 'Donut1.blend', 'Blender']);
    expect(db.searchFiles({ text: 'donut', location: 'D:\\Blender\\renders' }).map((h) => h.name)).toEqual(['donut_final.png']);
    expect(db.counts()).toEqual({ files: 4, folders: 2 });
    db.removeTree('D:\\Blender\\renders');
    expect(db.searchFiles({ text: 'donut' }).map((h) => h.name)).toEqual(['Donut1.blend']);
    db.keepOnly(['D:\\Music']);
    expect(db.counts()).toEqual({ files: 1, folders: 0 });
    db.close();
  });

  it('finds words inside text files when that is switched on', () => {
    const db = new SearchIndex(':memory:');
    const id = db.upsert({ path: 'D:\\notes\\ideas.txt', name: 'ideas.txt', isDir: false, size: 10, mtime: 1 });
    db.setText(id, 'a video about bioluminescent mushrooms');
    expect(db.searchFiles({ text: 'mushrooms' })).toEqual([]);
    expect(db.searchFiles({ text: 'mushrooms' }, { withText: true }).map((h) => [h.name, h.inText])).toEqual([['ideas.txt', true]]);
    db.removeTree('D:\\notes\\ideas.txt');
    expect(db.searchFiles({ text: 'mushrooms' }, { withText: true })).toEqual([]);
    db.close();
  });
});

describe('folder scanner', () => {
  const waitFor = async (fn: () => boolean, ms = 8000) => {
    const end = Date.now() + ms;
    while (!fn()) {
      if (Date.now() > end) throw new Error('timed out');
      await new Promise((r) => setTimeout(r, 50));
    }
  };

  it('indexes a folder tree, skips exclusions, notices changes and survives a restart', async () => {
    const root = tmpDir('scan');
    mkdirSync(join(root, 'Project', 'renders'), { recursive: true });
    mkdirSync(join(root, 'Project', 'node_modules', 'lib'), { recursive: true });
    mkdirSync(join(root, 'Private'), { recursive: true });
    writeFileSync(join(root, 'Project', 'scene.blend'), 'x');
    writeFileSync(join(root, 'Project', 'renders', 'frame_001.png'), 'png');
    writeFileSync(join(root, 'Project', 'node_modules', 'lib', 'index.js'), 'js');
    writeFileSync(join(root, 'Private', 'secret.txt'), 'shh');
    writeFileSync(join(root, 'Project', 'notes.md'), 'remember the glowing mushrooms');

    const dbFile = join(root, '..', `scan-${Date.now()}.sqlite`);
    let db = new SearchIndex(dbFile);
    let last: IndexStatus | null = null;
    let scanner = new FileScanner(db, (s) => (last = s), () => {});
    const cfg = { folders: [root], exclusions: [...DEFAULT_EXCLUSIONS, join(root, 'Private')], alwaysSkip: [], fileText: true };
    scanner.configure(cfg);
    await waitFor(() => last?.state === 'watching');
    const names = () => db.searchFiles({ text: '', category: 'any', modified: 'year', limit: 100 }).map((h) => h.name).sort();
    expect(names()).toEqual(['Project', 'frame_001.png', 'notes.md', 'renders', 'scene.blend', root.slice(root.lastIndexOf('\\') + 1)].sort());
    expect(db.searchFiles({ text: 'mushrooms' }, { withText: true }).map((h) => h.name)).toEqual(['notes.md']);

    // a new file and a deleted folder are noticed by the watcher
    writeFileSync(join(root, 'Project', 'renders', 'frame_002.png'), 'png');
    await waitFor(() => db.searchFiles({ text: 'frame_002' }).length === 1);
    rmSync(join(root, 'Project', 'renders'), { recursive: true });
    await waitFor(() => db.searchFiles({ text: 'frame' }).length === 0);

    // after a restart, unchanged folders aren't read again but changes made meanwhile are found
    scanner.stop();
    db.close();
    writeFileSync(join(root, 'Project', 'edit.prproj'), 'p');
    db = new SearchIndex(dbFile);
    last = null;
    scanner = new FileScanner(db, (s) => (last = s), () => {});
    scanner.configure(cfg);
    await waitFor(() => last?.state === 'watching');
    expect(db.searchFiles({ text: 'edit' }).map((h) => h.name)).toEqual(['edit.prproj']);

    // removing the folder from the list forgets it
    scanner.configure({ ...cfg, folders: [] });
    expect(db.counts()).toEqual({ files: 0, folders: 0 });
    scanner.stop();
    db.close();
  }, 30_000); // the file watcher can be slow on a busy or shared machine
});
