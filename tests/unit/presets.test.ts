import { describe, expect, it } from 'vitest';
import {
  collectAssets, copyBoards, defaultValues, fillDeep, fillText, findPlaceholders, instantiatePreset, placeAt, planScaffold,
  presetContentSchema, presetLayout, presetManifestSchema, presetVariables, scaffoldFromText, scaffoldToText, todayIso,
  type PresetContent
} from '../../src/shared/presets';
import { starterPresets } from '../../src/shared/starterPresets';
import { makeElement } from '../../src/shared/boardOps';
import type { Board, BoardElement, LineContent } from '../../src/shared/model';

const blank = () => ({ elements: {} }) as unknown as Board;

function board(id: string, title: string, elements: BoardElement[]): Board {
  return {
    schemaVersion: 1, id, title, icon: null, cover: null, background: null, parentId: null,
    createdAt: '', updatedAt: '', elements: Object.fromEntries(elements.map((e) => [e.id, e]))
  };
}

describe('placeholders', () => {
  it('fills {{values}} and escapes them inside HTML', () => {
    expect(fillText('Video {{number}} - {{ project_name }}', { number: '42', project_name: 'Moon' })).toBe('Video 42 - Moon');
    expect(fillText('{{unknown}} stays', {})).toBe('{{unknown}} stays');
    const filled = fillDeep({ html: '<p>{{project_name}}</p>', title: '{{project_name}}' }, { project_name: 'Tom & <Jerry>' });
    expect(filled.html).toBe('<p>Tom &amp; &lt;Jerry&gt;</p>');
    expect(filled.title).toBe('Tom & <Jerry>');
  });

  it('finds placeholders everywhere and asks for them with labels and defaults', () => {
    const b = blank();
    const content: PresetContent = {
      title: '{{project_name}}',
      elements: [makeElement(b, { type: 'note', content: { html: '<p>{{client}} on {{date}}</p>' } })],
      boards: [],
      scaffold: [{ path: 'X\\{{number}}', kind: 'folder' }]
    };
    expect(findPlaceholders(content)).toEqual(['project_name', 'client', 'date', 'number']);
    const vars = presetVariables([{ key: 'number', label: 'Episode', default: '7' }], content);
    expect(vars.map((v) => v.label)).toEqual(['Episode', 'Project name', 'Client', 'Date']);
    const values = defaultValues(vars, new Date(2026, 11, 8));
    expect(values).toEqual({ number: '7', project_name: '', client: '', date: '2026-12-08' });
    expect(todayIso(new Date(2026, 0, 5))).toBe('2026-01-05');
  });
});

describe('inserting a preset', () => {
  it('gives fresh ids, keeps columns, lines and comments connected, and copies nested boards', () => {
    const b = blank();
    const col = makeElement(b, { type: 'column', id: 'col', content: { title: '{{project_name}}', collapsed: false } });
    const child = makeElement(b, { type: 'note', id: 'child', location: { section: 'column', parentId: 'col' } });
    const a = makeElement(b, { type: 'note', id: 'a', location: { x: 500, y: 300 } });
    const card = makeElement(b, { type: 'board', id: 'card', content: { boardId: 'sub' }, location: { x: 900, y: 300 } });
    const line = makeElement(b, {
      type: 'line', id: 'ln',
      content: { from: { elementId: 'a', x: 0, y: 0 }, to: { elementId: 'card', x: 10, y: 10 }, dash: 'solid', curve: 'straight', arrowStart: false, arrowEnd: true, label: '', color: null, width: 2 }
    });
    const deepCard = makeElement(b, { type: 'board', id: 'deepcard', content: { boardId: 'deep' } });
    const sub = board('sub', 'Inside {{project_name}}', [deepCard]);
    const deep = board('deep', 'Deeper', []);
    let n = 0;
    const res = instantiatePreset(
      { title: 'T', elements: [col, child, a, card, line], boards: [sub, deep], scaffold: [] },
      { project_name: 'Moon' }, 'parent', () => `b${++n}`
    );
    const ids = new Set(res.elements.map((e) => e.id));
    expect(ids.has('col') || ids.has('a') || ids.has('ln')).toBe(false);
    const newCol = res.elements.find((e) => e.type === 'column')!;
    expect(newCol.content.title).toBe('Moon');
    expect(res.elements.find((e) => e.location.section === 'column')!.location.parentId).toBe(newCol.id);
    const newLine = res.elements.find((e) => e.type === 'line')!.content as unknown as LineContent;
    expect(ids.has(newLine.from.elementId!) && ids.has(newLine.to.elementId!)).toBe(true);
    expect(res.boards.map((x) => x.title)).toEqual(['Inside Moon', 'Deeper']);
    const newCard = res.elements.find((e) => e.type === 'board')!;
    expect(newCard.content.boardId).toBe(res.boards[0]!.id);
    expect(res.boards[0]!.parentId).toBe('parent');
    expect(res.boards[1]!.parentId).toBe(res.boards[0]!.id);
    const innerCard = Object.values(res.boards[0]!.elements)[0]!;
    expect(innerCard.content.boardId).toBe(res.boards[1]!.id);
    // the original stays untouched
    expect(col.content.title).toBe('{{project_name}}');
  });

  it('makes an empty board for a board card whose board is missing', () => {
    const card = makeElement(blank(), { type: 'board', content: { boardId: 'gone' } });
    const res = copyBoards([card], [], 'home');
    expect(res.boards).toHaveLength(1);
    expect(res.boards[0]!.elements).toEqual({});
    expect(res.elements[0]!.content.boardId).toBe(res.boards[0]!.id);
  });

  it('places cards with their top-left corner at the drop point', () => {
    const b = blank();
    const x = makeElement(b, { type: 'note', location: { x: 100, y: 200 } });
    const y = makeElement(b, { type: 'note', location: { x: 400, y: 260 } });
    const tray = makeElement(b, { type: 'note', location: { section: 'unsorted' } });
    const out = placeAt([x, y, tray], { x: 1000, y: 1000 });
    expect(out.map((e) => [e.location.section, e.location.x, e.location.y])).toEqual([
      ['canvas', 1000, 1000], ['canvas', 1300, 1060], ['canvas', 1000, 1000]
    ]);
  });

  it('finds the pictures a preset needs', () => {
    const b = blank();
    const img = makeElement(b, { type: 'image', content: { asset: `${'a'.repeat(32)}.png`, caption: '' } });
    const file = makeElement(b, { type: 'file', content: { cover: { asset: `${'b'.repeat(32)}.jpg`, fit: 'cover' }, name: 'x.png' } });
    expect([...collectAssets([img.content, file.content])].sort()).toEqual([`${'a'.repeat(32)}.png`, `${'b'.repeat(32)}.jpg`]);
  });
});

describe('folder scaffolding', () => {
  const entries = scaffoldFromText('{VIDEOS}\\Video {{number}} - {{project_name}}\\\n{VIDEOS}\\Video {{number}} - {{project_name}}\\assets\\\n{VIDEOS}\\Video {{number}} - {{project_name}}\\script.md');

  it('reads and writes the one-path-per-line form', () => {
    expect(entries.map((e) => e.kind)).toEqual(['folder', 'folder', 'file']);
    expect(scaffoldToText(entries).split('\n')[1]).toBe('{VIDEOS}\\Video {{number}} - {{project_name}}\\assets\\');
  });

  it('resolves roots and placeholders into exact paths', () => {
    const plan = planScaffold(entries, { number: '7', project_name: 'Moon' }, [{ name: 'VIDEOS', path: 'E:\\Videos' }], null);
    expect(plan.problems).toEqual([]);
    expect(plan.items.map((i) => i.path)).toEqual([
      'E:\\Videos\\Video 7 - Moon', 'E:\\Videos\\Video 7 - Moon\\assets', 'E:\\Videos\\Video 7 - Moon\\script.md'
    ]);
  });

  it('asks for unknown roots, a base folder for relative paths, and refuses bad names', () => {
    expect(planScaffold(entries, { number: '7', project_name: 'Moon' }, [], null).unknownRoots).toEqual(['VIDEOS']);
    const rel = scaffoldFromText('Project {{number}}\\\nProject {{number}}\\notes.txt');
    expect(planScaffold(rel, { number: '1' }, [], null).needsBase).toBe(true);
    expect(planScaffold(rel, { number: '1' }, [], 'D:\\Work').items.map((i) => i.path)).toEqual(['D:\\Work\\Project 1', 'D:\\Work\\Project 1\\notes.txt']);
    const bad = planScaffold(rel, { number: 'a:b' }, [], 'D:\\Work');
    expect(bad.items).toEqual([]);
    expect(bad.problems.length).toBe(2);
    expect(planScaffold(scaffoldFromText('..\\escape\\'), {}, [], 'D:\\Work').problems.length).toBe(1);
    expect(planScaffold(rel, {}, [], 'D:\\Work').problems[0]).toMatch(/fill in/);
  });
});

describe('starter presets', () => {
  it('are valid presets with sensible previews', () => {
    const list = starterPresets();
    expect(list.map((p) => p.manifest.name)).toEqual([
      'YouTube video project', 'Weekly plan', 'Mood board', 'Blender asset project', 'Mod project', 'Simple kanban'
    ]);
    for (const p of list) {
      expect(presetManifestSchema.safeParse(p.manifest).success).toBe(true);
      expect(presetContentSchema.safeParse(p.content).success).toBe(true);
      expect(presetLayout(p.content.elements).length).toBeGreaterThan(0);
    }
  });

  it('the YouTube preset builds the full board and the video folders', () => {
    const yt = starterPresets()[0]!;
    const vars = presetVariables(yt.manifest.variables, yt.content);
    expect(vars.map((v) => v.key)).toEqual(['project_name', 'number', 'date']);
    const values = { project_name: 'Moon landing', number: '12', date: '2026-12-08' };
    const res = instantiatePreset(yt.content, values, 'home');
    expect(res.title).toBe('Video 12 – Moon landing');
    const cols = res.elements.filter((e) => e.type === 'column').map((e) => e.content.title);
    expect(cols).toEqual(['The video', 'Script beats', 'Key numbers', 'Packaging', 'Footage to-do', 'Graphics to-do', 'Before recording']);
    const folder = res.elements.find((e) => e.type === 'folder')!;
    expect(folder.content.alias).toBe('{VIDEOS}\\Video 12 - Moon landing');
    const plan = planScaffold(yt.content.scaffold, values, [{ name: 'VIDEOS', path: 'C:\\Videos' }], null);
    expect(plan.items.map((i) => i.path)).toEqual([
      'C:\\Videos\\Video 12 - Moon landing', 'C:\\Videos\\Video 12 - Moon landing\\assets', 'C:\\Videos\\Video 12 - Moon landing\\script.md'
    ]);
    expect(plan.items[2]!.content).toContain('# Video 12 – Moon landing');
  });
});
