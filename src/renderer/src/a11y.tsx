/**
 * Using a board without a mouse and with a screen reader:
 * - Tab / Shift+Tab on the board steps through the cards in reading order (top to bottom, left to right);
 *   past the last card, Tab moves on to the rest of the window as usual.
 * - The Menu key or Shift+F10 opens the right-click menu of the selected card.
 * - What is selected is read out by screen readers.
 */
import { useEffect, useState } from 'react';
import { cardDue, cardText, formatDue } from '@shared/boardIndex';
import type { Board, BoardElement } from '@shared/model';
import { getBoard, useBoardStore } from './store/boardStore';
import { ui, useUi } from './store/uiStore';
import { containerRect, elementHeight, setViewport } from './canvas/viewport';

const TYPE_NAMES: Partial<Record<BoardElement['type'], string>> = {
  note: 'Note', todo: 'To-do list', column: 'Column', board: 'Board', heading: 'Heading', link: 'Link', image: 'Picture',
  file: 'File', folder: 'Folder', line: 'Arrow', table: 'Table', sketch: 'Sketch', swatch: 'Colour', document: 'Document',
  comment: 'Comment', frame: 'Frame'
};

/** "Note: Send the trailer, due Today 23:59" — what a screen reader says for a card. */
export function cardLabel(el: BoardElement, board?: Board | null): string {
  const type = TYPE_NAMES[el.type] ?? 'Card';
  let text = cardText(el);
  if (el.type === 'board' && board !== undefined) {
    const id = el.content.boardId as string | undefined;
    text = (id && useBoardStore.getState().summaries[id]?.title) || text;
  }
  const due = cardDue(el);
  const parts = [text && text !== type ? `${type}: ${text}` : type];
  if (due) parts.push(due.done ? 'done' : `due ${formatDue(due.at)}`);
  if (el.locked) parts.push('locked');
  return parts.join(', ');
}

/** Cards in reading order: canvas cards by rows, each column followed by the cards inside it. */
export function readingOrder(board: Board): string[] {
  const all = Object.values(board.elements);
  const top = all
    .filter((e) => e.location.section === 'canvas' && e.type !== 'line')
    .sort((a, b) => {
      // same "row" when their tops are within 40 px
      const dy = a.location.y - b.location.y;
      return Math.abs(dy) > 40 ? dy : a.location.x - b.location.x;
    });
  const out: string[] = [];
  for (const e of top) {
    out.push(e.id);
    if (e.type === 'column') {
      all
        .filter((c) => c.location.section === 'column' && c.location.parentId === e.id)
        .sort((a, b) => a.location.index - b.location.index)
        .forEach((c) => out.push(c.id));
    }
  }
  return out;
}

/** Brings a card into view if it is off screen (without zooming). */
function reveal(el: BoardElement, board: Board): void {
  const holder = el.location.section === 'column' && el.location.parentId ? (board.elements[el.location.parentId] ?? el) : el;
  if (holder.location.section !== 'canvas') return;
  const vp = ui().viewport;
  const r = containerRect();
  const h = holder.size.h ?? elementHeight(holder.id);
  const x0 = holder.location.x * vp.zoom + vp.x;
  const y0 = holder.location.y * vp.zoom + vp.y;
  const inside = x0 >= 0 && y0 >= 0 && x0 + holder.size.w * vp.zoom <= r.width && y0 + Math.min(h, r.height / vp.zoom) * vp.zoom <= r.height;
  if (inside) return;
  setViewport({
    zoom: vp.zoom,
    x: r.width / 2 - (holder.location.x + holder.size.w / 2) * vp.zoom,
    y: r.height / 2 - (holder.location.y + Math.min(h, r.height / vp.zoom - 80) / 2) * vp.zoom
  });
}

/** Selects the next (or previous) card. Returns false at either end so Tab can leave the board. */
export function stepSelection(dir: 1 | -1): boolean {
  const board = getBoard();
  if (!board) return false;
  const order = readingOrder(board);
  if (!order.length) return false;
  const sel = ui().selection;
  const cur = sel.length ? order.indexOf(sel[sel.length - 1]!) : -1;
  const next = cur < 0 ? (dir === 1 ? 0 : order.length - 1) : cur + dir;
  if (next < 0 || next >= order.length) return false;
  const id = order[next]!;
  ui().select([id]);
  reveal(board.elements[id]!, board);
  return true;
}

/** The right-click menu for the selected card, from the keyboard. */
export function openMenuForSelection(): boolean {
  const id = ui().selection[0];
  if (!id) return false;
  const node = document.querySelector(`[data-eid="${CSS.escape(id)}"]`);
  const r = node?.getBoundingClientRect();
  const x = r ? r.left + Math.min(40, r.width / 2) : window.innerWidth / 2;
  const y = r ? r.top + Math.min(30, r.height / 2) : window.innerHeight / 2;
  ui().set({ contextMenu: { x, y, world: { x: 0, y: 0 }, targetId: id } });
  return true;
}

/** Reads out what is selected (screen readers only; nothing is shown). */
export function Announcer() {
  const selection = useUi((s) => s.selection);
  const board = useBoardStore((s) => s.board);
  const [text, setText] = useState('');
  useEffect(() => {
    if (!board) return;
    if (selection.length === 1) {
      const el = board.elements[selection[0]!];
      setText(el ? `${cardLabel(el, board)}. Selected.` : '');
    } else if (selection.length > 1) setText(`${selection.length} cards selected.`);
    else setText('');
    // only when the selection changes, not on every edit
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selection]);
  return (
    <div className="sr-only" aria-live="polite" aria-atomic="true" data-testid="announcer">
      {text}
    </div>
  );
}
