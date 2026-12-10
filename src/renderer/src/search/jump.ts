/** Opening a search result: go to its board, bring the card into view, select it and make it flash. */
import { openBoard } from '../actions';
import { containerRect, elementHeight, setViewport } from '../canvas/viewport';
import { getBoard } from '../store/boardStore';
import { ui } from '../store/uiStore';

const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

/** Briefly highlights a card wherever it is shown (canvas, column or Unsorted tray). */
export function flashCard(id: string): void {
  const node = document.querySelector(`[data-eid="${CSS.escape(id)}"]`);
  if (!node) return;
  node.classList.remove('flash');
  void (node as HTMLElement).offsetWidth; // restart the animation
  node.classList.add('flash');
  node.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  setTimeout(() => node.classList.remove('flash'), 1800);
}

export async function jumpToCard(boardId: string, elementId: string): Promise<void> {
  await openBoard(boardId);
  // opening a board may fit it to the screen on the next frame; centre on the card after that
  await nextFrame();
  await nextFrame();
  const board = getBoard();
  if (!board || board.id !== boardId) return;
  const el = board.elements[elementId];
  if (!el) {
    ui().showToast('That card is no longer on this board.');
    return;
  }
  const holder = el.location.section === 'column' && el.location.parentId ? (board.elements[el.location.parentId] ?? el) : el;
  if (holder.location.section === 'unsorted') {
    ui().set({ unsortedOpen: true });
  } else {
    const r = containerRect();
    const z = Math.min(1, Math.max(ui().viewport.zoom, 0.75));
    const cx = holder.location.x + holder.size.w / 2;
    const cy = holder.location.y + Math.min(holder.size.h ?? elementHeight(holder.id), r.height / z - 80) / 2;
    setViewport({ zoom: z, x: r.width / 2 - cx * z, y: r.height / 2 - cy * z });
  }
  ui().select([el.id]);
  await nextFrame();
  flashCard(el.id);
}
