import { addElements, makeElement, pinComment } from '@shared/boardOps';
import type { BoardElement } from '@shared/model';
import { command, getBoard } from '../store/boardStore';
import { ui } from '../store/uiStore';

export function openLink(el: BoardElement): void {
  const url = el.content.url;
  if (typeof url === 'string' && /^https?:\/\//i.test(url)) window.open(url, '_blank');
}

/** Adds a comment pinned to a card. */
export function addCommentTo(targetId: string): void {
  const board = getBoard();
  const target = board?.elements[targetId];
  if (!board || !target) return;
  const c = makeElement(board, {
    type: 'comment',
    content: { text: '', targetId, resolved: false },
    location: { x: target.location.x + target.size.w - 10, y: target.location.y - 10 }
  });
  pinComment(c, target);
  c.zIndex = Math.max(c.zIndex, target.zIndex + 1);
  command('Add comment', (b) => addElements(b, [c]));
  ui().select([c.id]);
  ui().setEditing(c.id);
}
