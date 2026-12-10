import { describe, expect, it } from 'vitest';
import {
  addElements, cloneElements, columnChildren, makeElement, moveElements, removeElements, unsortedItems, updateElement, snap
} from '@shared/boardOps';
import { emptyHistory, redo, runCommand, undo } from '@shared/history';
import type { Board } from '@shared/model';
import { newBoard } from '../../src/main/workspaceStore';

function setup() {
  let board: Board = newBoard('Test', null);
  let history = emptyHistory();
  const cmd = (label: string, fn: (b: Board) => void, key?: string) => {
    const r = runCommand(board, history, label, fn, { coalesceKey: key });
    board = r.state;
    history = r.history;
  };
  return { get board() { return board; }, get history() { return history; }, cmd,
    undo: () => { const r = undo(board, history); board = r.state; history = r.history; },
    redo: () => { const r = redo(board, history); board = r.state; history = r.history; } };
}

describe('board operations + history', () => {
  it('adds, updates and undoes/redoes', () => {
    const t = setup();
    const note = makeElement(t.board, { type: 'note', location: { x: 10, y: 20 } });
    t.cmd('add', (b) => addElements(b, [note]));
    t.cmd('edit', (b) => updateElement(b, note.id, { content: { html: '<p>hi</p>' } }));
    expect(t.board.elements[note.id]?.content.html).toBe('<p>hi</p>');
    t.undo();
    expect(t.board.elements[note.id]?.content.html).toBe('');
    t.undo();
    expect(t.board.elements[note.id]).toBeUndefined();
    t.redo();
    t.redo();
    expect(t.board.elements[note.id]?.content.html).toBe('<p>hi</p>');
  });

  it('coalesces typing into one undo step', () => {
    const t = setup();
    const note = makeElement(t.board, { type: 'note' });
    t.cmd('add', (b) => addElements(b, [note]));
    for (const s of ['a', 'ab', 'abc']) t.cmd('type', (b) => updateElement(b, note.id, { content: { html: s } }), `note:${note.id}`);
    expect(t.history.undo).toHaveLength(2);
    t.undo();
    expect(t.board.elements[note.id]?.content.html).toBe('');
  });

  it('moves cards into and out of columns, keeping order, with undo', () => {
    const t = setup();
    const col = makeElement(t.board, { type: 'column' });
    const a = makeElement(t.board, { type: 'note' });
    const b = makeElement(t.board, { type: 'note' });
    const c = makeElement(t.board, { type: 'note' });
    t.cmd('add', (bd) => addElements(bd, [col, a, b, c]));
    t.cmd('into col', (bd) => moveElements(bd, [a.id, b.id], { section: 'column', columnId: col.id, index: 0 }));
    t.cmd('insert', (bd) => moveElements(bd, [c.id], { section: 'column', columnId: col.id, index: 1 }));
    expect(columnChildren(t.board, col.id).map((e) => e.id)).toEqual([a.id, c.id, b.id]);
    t.cmd('out', (bd) => moveElements(bd, [c.id], { section: 'canvas', positions: { [c.id]: { x: 500, y: 40 } } }));
    expect(columnChildren(t.board, col.id).map((e) => e.location.index)).toEqual([0, 1]);
    expect(t.board.elements[c.id]?.location).toMatchObject({ section: 'canvas', x: 500, y: 40, parentId: null });
    t.undo();
    expect(columnChildren(t.board, col.id).map((e) => e.id)).toEqual([a.id, c.id, b.id]);
  });

  it('reorders within a column', () => {
    const t = setup();
    const col = makeElement(t.board, { type: 'column' });
    const [a, b, c] = [0, 1, 2].map(() => makeElement(t.board, { type: 'note' }));
    t.cmd('add', (bd) => addElements(bd, [col, a!, b!, c!]));
    t.cmd('in', (bd) => moveElements(bd, [a!.id, b!.id, c!.id], { section: 'column', columnId: col.id, index: 0 }));
    t.cmd('reorder', (bd) => moveElements(bd, [c!.id], { section: 'column', columnId: col.id, index: 0 }));
    expect(columnChildren(t.board, col.id).map((e) => e.id)).toEqual([c!.id, a!.id, b!.id]);
  });

  it('never nests columns', () => {
    const t = setup();
    const c1 = makeElement(t.board, { type: 'column' });
    const c2 = makeElement(t.board, { type: 'column' });
    t.cmd('add', (bd) => addElements(bd, [c1, c2]));
    t.cmd('nest', (bd) => moveElements(bd, [c2.id], { section: 'column', columnId: c1.id, index: 0 }));
    expect(t.board.elements[c2.id]?.location.section).toBe('canvas');
  });

  it('removing a column removes its children too', () => {
    const t = setup();
    const col = makeElement(t.board, { type: 'column' });
    const a = makeElement(t.board, { type: 'note', location: { section: 'column', parentId: col.id } });
    t.cmd('add', (bd) => addElements(bd, [col, a]));
    let removed: unknown[] = [];
    t.cmd('rm', (bd) => { removed = removeElements(bd, [col.id]); });
    expect(removed).toHaveLength(2);
    expect(Object.keys(t.board.elements)).toEqual([]);
    t.undo();
    expect(Object.keys(t.board.elements)).toHaveLength(2);
  });

  it('unsorted tray keeps order', () => {
    const t = setup();
    const [a, b] = [0, 1].map(() => makeElement(t.board, { type: 'note' }));
    t.cmd('add', (bd) => addElements(bd, [a!, b!]));
    t.cmd('tray', (bd) => moveElements(bd, [a!.id], { section: 'unsorted', index: 0 }));
    t.cmd('tray', (bd) => moveElements(bd, [b!.id], { section: 'unsorted', index: 0 }));
    expect(unsortedItems(t.board).map((e) => e.id)).toEqual([b!.id, a!.id]);
  });

  it('clones with fresh ids, including column children', () => {
    const t = setup();
    const col = makeElement(t.board, { type: 'column', location: { x: 100, y: 100 } });
    const a = makeElement(t.board, { type: 'note', location: { section: 'column', parentId: col.id } });
    t.cmd('add', (bd) => addElements(bd, [col, a]));
    const copies = cloneElements([t.board.elements[col.id]!], t.board.elements, { x: 20, y: 20 });
    expect(copies).toHaveLength(2);
    const newCol = copies.find((e) => e.type === 'column')!;
    expect(newCol.id).not.toBe(col.id);
    expect(newCol.location).toMatchObject({ x: 120, y: 120 });
    expect(copies.find((e) => e.type === 'note')!.location.parentId).toBe(newCol.id);
  });

  it('snaps to grid', () => {
    expect(snap(29, 20, true)).toBe(20);
    expect(snap(31, 20, true)).toBe(40);
    expect(snap(31.4, 20, false)).toBe(31);
  });
});

describe('findFreeSpot', () => {
  it('returns the start when free, otherwise the nearest non-overlapping spot', async () => {
    const { findFreeSpot } = await import('@shared/boardOps');
    const b = newBoard('t', null);
    expect(findFreeSpot(b, 100, 100, { x: 0, y: 0 }, () => 100)).toEqual({ x: 0, y: 0 });
    const blocker = makeElement(b, { type: 'note', location: { x: 0, y: 0 }, size: { w: 200, h: 200 } });
    b.elements[blocker.id] = blocker;
    const spot = findFreeSpot(b, 100, 100, { x: 0, y: 0 }, () => 200);
    const overlaps = spot.x < 220 && spot.x + 120 > 0 && spot.y < 220 && spot.y + 120 > 0;
    expect(overlaps).toBe(false);
  });
});
