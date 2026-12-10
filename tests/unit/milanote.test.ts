import { describe, expect, it } from 'vitest';
import { countImport, layoutCards, parseMilanoteJson, parseMilanoteMarkdown, textFormat, type ImportCard } from '@shared/milanote';

const connectorReply = {
  id: 'B1',
  title: 'Video 12 – Moon base',
  elements: [
    { id: 'c1', type: 'CARD', text: '<p>Open on the <b>crater</b></p>', location: { position: { x: 400, y: 300 } }, width: 300 },
    { id: 'col', type: 'COLUMN', title: 'Shots', location: { position: { x: 800, y: 300 } } },
    { id: 'c2', type: 'CARD', text: 'Wide shot', location: { parentId: 'col', index: 1 } },
    { id: 'c3', type: 'CARD', text: 'Close-up', location: { parentId: 'col', index: 0 } },
    { id: 't1', type: 'TASK_LIST', title: 'To film', location: { position: { x: 400, y: 600 } } },
    { id: 't1a', type: 'TASK', text: 'Rocket', checked: true, location: { parentId: 't1', index: 0 } },
    { id: 't1b', type: 'TASK', text: 'Astronaut', location: { parentId: 't1', index: 1 } },
    { id: 'l1', type: 'LINK', url: 'https://example.com/moon', title: 'Moon facts', location: { position: { x: 1200, y: 300 } } },
    { id: 'i1', type: 'IMAGE', url: 'https://cdn.example.com/moon.jpg', caption: 'Reference', location: { position: { x: 1200, y: 500 } } },
    { id: 'd1', type: 'DOCUMENT', title: 'Script', text: '<p>INT. MOON BASE</p>', location: { position: { x: 1600, y: 300 } } },
    { id: 'tb', type: 'TABLE', rows: [['Shot', 'Length'], [{ text: 'Intro' }, 5]], location: { position: { x: 1600, y: 600 } } },
    { id: 'sb', type: 'BOARD', title: 'B-roll', boardId: 'B2', location: { position: { x: 2000, y: 300 } } },
    { id: 'line', type: 'LINE', location: { position: { x: 0, y: 0 } } },
    { id: 'odd', type: 'SOMETHING_NEW', text: 'Keep me anyway', location: { position: { x: 2000, y: 600 } } }
  ],
  boards: [{ id: 'B2', title: 'B-roll', elements: [{ id: 'x', type: 'CARD', text: 'Stars timelapse' }] }]
};

describe('Milanote connector JSON', () => {
  it('turns every element type into cards, columns and sub-boards', () => {
    const b = parseMilanoteJson(connectorReply);
    expect(b.title).toBe('Video 12 – Moon base');
    const kinds = b.cards.map((c) => c.kind);
    expect(kinds).toEqual(['note', 'column', 'todo', 'link', 'link', 'document', 'table', 'board', 'note']);

    const note = b.cards[0]!;
    expect(note).toMatchObject({ format: 'html', x: 400, y: 300, w: 300 });
    const col = b.cards[1]!;
    expect(col.title).toBe('Shots');
    expect(col.children!.map((c) => c.text)).toEqual(['Close-up', 'Wide shot']);
    expect(b.cards[2]!.items).toEqual([{ text: 'Rocket', done: true }, { text: 'Astronaut', done: false }]);
    expect(b.cards[3]).toMatchObject({ url: 'https://example.com/moon', title: 'Moon facts' });
    expect(b.cards[4]).toMatchObject({ kind: 'link', url: 'https://cdn.example.com/moon.jpg', title: 'Reference' });
    expect(b.cards[6]!.rows).toEqual([['Shot', 'Length'], ['Intro', '5']]);
    const sub = b.cards[7]!;
    expect(sub.board?.title).toBe('B-roll');
    expect(sub.board?.cards[0]?.text).toBe('Stars timelapse');
    expect(b.cards[8]!.text).toBe('Keep me anyway');
    expect(countImport(b)).toEqual({ boards: 2, cards: 12 });
  });

  it('reads a reply pasted as text, a bare element list, and nested boards', () => {
    const asText = parseMilanoteJson(JSON.stringify(connectorReply));
    expect(asText.cards).toHaveLength(9);
    const wrapped = parseMilanoteJson({ content: [{ type: 'text', text: JSON.stringify(connectorReply) }] });
    expect(wrapped.title).toBe('Video 12 – Moon base');
    const bare = parseMilanoteJson([{ type: 'card', content: { text: 'www.example.com' } }, { type: 'note', text: 'Hi' }]);
    expect(bare.cards.map((c) => [c.kind, c.url ?? c.text])).toEqual([['link', 'https://www.example.com'], ['note', 'Hi']]);
    const nested = parseMilanoteJson({ title: 'Top', elements: [{ type: 'BOARD', title: 'Inner', elements: [{ type: 'CARD', text: 'deep' }] }] });
    expect(nested.cards[0]!.board!.cards[0]!.text).toBe('deep');
  });

  it('refuses things that are not Milanote boards', () => {
    expect(() => parseMilanoteJson({ hello: 'world' })).toThrow(/No Milanote board/);
    expect(() => parseMilanoteJson('not json')).toThrow();
  });

  it('never follows a board inside itself forever', () => {
    const loop = { id: 'A', title: 'A', elements: [{ type: 'BOARD', boardId: 'A', title: 'A again' }] };
    const b = parseMilanoteJson(loop);
    expect(b.cards[0]!.board).toBe(b);
    expect(countImport(b)).toEqual({ boards: 1, cards: 1 });
  });
});

describe('Milanote Markdown export', () => {
  const md = [
    '# Trip plan',
    '',
    'Pack light this time.',
    '',
    '## Places',
    'Lisbon tram 28',
    '',
    'https://example.com/porto',
    '',
    '- [x] Book flights',
    '- [ ] Book hotel',
    '',
    '![Map](images/map.png)',
    '',
    '---',
    '',
    '**Budget:** 900'
  ].join('\n');

  it('makes a board with a column per heading', () => {
    const b = parseMilanoteMarkdown(md, 'fallback', { 'images/map.png': 'abc.png' });
    expect(b.title).toBe('Trip plan');
    expect(b.cards.map((c) => c.kind)).toEqual(['note', 'column', 'note']);
    const col = b.cards[1]!;
    expect(col.title).toBe('Places');
    expect(col.children!.map((c) => c.kind)).toEqual(['note', 'link', 'todo', 'image']);
    expect(col.children![2]!.items).toEqual([{ text: 'Book flights', done: true }, { text: 'Book hotel', done: false }]);
    expect(col.children![3]!.asset).toBe('abc.png');
    expect(b.cards[2]!.format).toBe('markdown');
  });

  it('uses the file name when there is no title, and links pictures it does not have', () => {
    const b = parseMilanoteMarkdown('Just a note\n\n![x](https://example.com/a.png)', 'My board');
    expect(b.title).toBe('My board');
    expect(b.cards[1]).toMatchObject({ kind: 'link', url: 'https://example.com/a.png' });
  });
});

describe('placing imported cards', () => {
  it('keeps positions when the source has them', () => {
    const cards: ImportCard[] = [{ kind: 'note', x: 500, y: 200 }, { kind: 'note', x: 900, y: 260 }, { kind: 'note' }];
    const at = layoutCards(cards);
    expect(at[0]).toEqual({ x: 0, y: 0 });
    expect(at[1]).toEqual({ x: 400, y: 60 });
    expect(at[2]!.y).toBeGreaterThan(60);
  });

  it('lays cards out in rows, with columns side by side below', () => {
    const cards: ImportCard[] = [{ kind: 'note', text: 'a' }, { kind: 'column', children: [] }, { kind: 'note', text: 'b' }, { kind: 'column', children: [] }];
    const at = layoutCards(cards);
    expect(at[0]).toEqual({ x: 0, y: 0 });
    expect(at[2]!.y).toBe(0);
    expect(at[1]!.y).toBe(at[3]!.y);
    expect(at[3]!.x).toBeGreaterThan(at[1]!.x);
    expect(at[1]!.y).toBeGreaterThan(0);
  });

  it('tells HTML, Markdown and plain text apart', () => {
    expect(textFormat('<p>Hi</p>')).toBe('html');
    expect(textFormat('- one\n- two')).toBe('markdown');
    expect(textFormat('Just words')).toBe('plain');
  });
});
