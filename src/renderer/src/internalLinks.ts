/**
 * Links made with `[[` point inside Mosaic (`#card/<board>/<card>`, `#board/<board>`).
 * One listener for the whole window opens them wherever they are shown; inside a note that is
 * being edited, Ctrl+click follows the link (a plain click just places the cursor).
 */
import { parseInternalHref } from '@shared/boardIndex';
import { openBoard } from './actions';
import { jumpToCard } from './search/jump';
import { ui } from './store/uiStore';

export function openInternalHref(href: string | null): boolean {
  const target = parseInternalHref(href);
  if (!target) return false;
  ui().set({ documentId: null, backlinksId: null, dueOpen: false, projectsOpen: false });
  if (target.cardId) void jumpToCard(target.boardId, target.cardId);
  else void openBoard(target.boardId);
  return true;
}

export function installInternalLinks(): () => void {
  const onClick = (e: MouseEvent) => {
    if (e.button !== 0 || !(e.target instanceof Element)) return;
    const a = e.target.closest('a[href]');
    if (!a) return;
    const href = a.getAttribute('href');
    if (!parseInternalHref(href)) return;
    const editing = !!a.closest('.ProseMirror[contenteditable="true"]');
    e.preventDefault();
    if (editing && !e.ctrlKey) return;
    e.stopPropagation();
    openInternalHref(href);
  };
  window.addEventListener('click', onClick, true);
  return () => window.removeEventListener('click', onClick, true);
}
