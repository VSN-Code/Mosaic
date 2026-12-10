import { describe, expect, it } from 'vitest';
import { borderPoint, resolveLine } from '@shared/lineGeom';
import { cloneElements, removeElements, moveElements, makeElement as mk } from '@shared/boardOps';
import type { LineContent } from '@shared/model';
import { newBoard as nb } from '../../src/main/workspaceStore';

describe('lines', () => {
  it('ends sit on the edge of the card, facing the other end', () => {
    const p = borderPoint({ x: 0, y: 0, w: 100, h: 50 }, { x: 300, y: 25 }, 0);
    expect(p).toEqual({ x: 100, y: 25 });
    const line = {
      from: { elementId: 'a', x: 0, y: 0 }, to: { elementId: null, x: 300, y: 25 },
      dash: 'solid', curve: 'straight', arrowStart: false, arrowEnd: true, label: '', color: null, width: 2
    } as LineContent;
    const { a, b } = resolveLine(line, (id) => (id === 'a' ? { x: 0, y: 0, w: 100, h: 50 } : null));
    expect(a.x).toBeGreaterThan(100);
    expect(b).toEqual({ x: 300, y: 25 });
  });

  it('copies stay attached to copied cards and let go of the rest; removal leaves a loose end', () => {
    const board = nb('B', null);
    const card = mk(board, { type: 'note', location: { x: 0, y: 0 } });
    const other = mk(board, { type: 'note', location: { x: 600, y: 0 } });
    board.elements[card.id] = card;
    board.elements[other.id] = other;
    const line = mk(board, {
      type: 'line',
      content: {
        from: { elementId: card.id, x: 0, y: 0 }, to: { elementId: other.id, x: 600, y: 0 },
        dash: 'solid', curve: 'straight', arrowStart: false, arrowEnd: true, label: '', color: null, width: 2
      },
      location: { x: 0, y: 0 }
    });
    board.elements[line.id] = line;
    const copies = cloneElements([card, line], board.elements, { x: 20, y: 20 });
    const lc = copies.find((c) => c.type === 'line')!.content as unknown as LineContent;
    const cc = copies.find((c) => c.type === 'note')!;
    expect(lc.from.elementId).toBe(cc.id);
    expect(lc.to.elementId).toBeNull();
    expect(lc.to.x).toBe(620);

    removeElements(board, [other.id]);
    const after = board.elements[line.id]!.content as unknown as LineContent;
    expect(after.to.elementId).toBeNull();
    expect(after.to.x).toBe(600 + other.size.w / 2);
  });

  it('comments stay pinned to their card when it moves, and let go when dragged off alone', () => {
    const board = nb('B', null);
    const card = mk(board, { type: 'note', location: { x: 0, y: 0 } });
    board.elements[card.id] = card;
    const cm = mk(board, { type: 'comment', content: { text: 'hi', targetId: card.id, resolved: false }, location: { x: 0, y: 0 } });
    board.elements[cm.id] = cm;
    moveElements(board, [card.id], { section: 'canvas', positions: { [card.id]: { x: 100, y: 100 } } });
    expect(board.elements[cm.id]!.location.x).toBe(100 + card.size.w - 18);
    moveElements(board, [cm.id], { section: 'canvas', positions: { [cm.id]: { x: 900, y: 900 } } });
    expect(board.elements[cm.id]!.content.targetId).toBeNull();
  });
});
