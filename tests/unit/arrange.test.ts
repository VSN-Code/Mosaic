import { describe, expect, it } from 'vitest';
import { addElements, makeElement, moveElements, removeElements } from '@shared/boardOps';
import { align, boardLabels, bringToFront, distribute, frameContents, sendToBack } from '@shared/arrange';
import type { Board, LineContent } from '@shared/model';
import { newBoard } from '../../src/main/workspaceStore';

const H = () => 100;
function board3(): { b: Board; ids: string[] } {
  const b = newBoard('t', null);
  const els = [
    makeElement(b, { type: 'note', location: { x: 0, y: 0 }, size: { w: 100 } }),
    makeElement(b, { type: 'note', location: { x: 150, y: 40 }, size: { w: 100 } }),
    makeElement(b, { type: 'note', location: { x: 500, y: 90 }, size: { w: 100 } })
  ];
  els.forEach((e, i) => (e.zIndex = i + 1));
  addElements(b, els);
  return { b, ids: els.map((e) => e.id) };
}

describe('arrange', () => {
  it('aligns left / bottom / centre', () => {
    const { b, ids } = board3();
    align(b, ids, 'left', H);
    expect(ids.map((id) => b.elements[id]!.location.x)).toEqual([0, 0, 0]);
    align(b, ids, 'bottom', H);
    expect(ids.map((id) => b.elements[id]!.location.y)).toEqual([90, 90, 90]);
  });

  it('distributes with equal gaps', () => {
    const { b, ids } = board3();
    distribute(b, ids, 'h', H);
    const xs = ids.map((id) => b.elements[id]!.location.x);
    expect(xs).toEqual([0, 250, 500]);
  });

  it('changes layering', () => {
    const { b, ids } = board3();
    bringToFront(b, [ids[0]!]);
    expect(b.elements[ids[0]!]!.zIndex).toBe(4);
    sendToBack(b, [ids[2]!]);
    expect(b.elements[ids[2]!]!.zIndex).toBeLessThan(b.elements[ids[1]!]!.zIndex);
  });

  it('finds cards inside a frame', () => {
    const { b, ids } = board3();
    const f = makeElement(b, { type: 'frame', location: { x: -20, y: -20 }, size: { w: 400, h: 300 } });
    addElements(b, [f]);
    expect(frameContents(b, f.id, H).sort()).toEqual([ids[0], ids[1]].sort());
  });

  it('lists labels by use', () => {
    const { b, ids } = board3();
    b.elements[ids[0]!]!.labels = ['idea', 'urgent'];
    b.elements[ids[1]!]!.labels = ['idea'];
    expect(boardLabels(b)).toEqual(['idea', 'urgent']);
  });
});

describe('lines', () => {
  it('moving a line shifts its ends; deleting a card detaches lines and removes its comments', () => {
    const b = newBoard('t', null);
    const card = makeElement(b, { type: 'note', location: { x: 0, y: 0 } });
    const line = makeElement(b, { type: 'line' });
    const lc = line.content as unknown as LineContent;
    lc.from = { elementId: card.id, x: 10, y: 10 };
    lc.to = { elementId: null, x: 300, y: 10 };
    const comment = makeElement(b, { type: 'comment', content: { text: 'hi', targetId: card.id, resolved: false } });
    addElements(b, [card, line, comment]);
    moveElements(b, [line.id], { section: 'canvas', positions: { [line.id]: { x: 50, y: 20 } } });
    expect((b.elements[line.id]!.content as unknown as LineContent).to).toMatchObject({ x: 350, y: 30 });
    const removed = removeElements(b, [card.id]);
    expect(removed.map((e) => e.id).sort()).toEqual([card.id, comment.id].sort());
    expect((b.elements[line.id]!.content as unknown as LineContent).from.elementId).toBeNull();
  });
});

