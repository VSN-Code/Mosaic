import { memo, useCallback, useEffect, useMemo, useRef, type MouseEvent } from 'react';
import { removeElements, updateElement } from '@shared/boardOps';
import type { BoardElement } from '@shared/model';
import { command, getBoard } from '../store/boardStore';
import { ui } from '../store/uiStore';
import { NoteEditor } from '../editor/NoteEditor';
import { isHtmlEmpty, sanitizeNoteHtml } from '../lib/sanitize';

function toggleTask(html: string, index: number): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const items = doc.querySelectorAll('li[data-type="taskItem"]');
  const li = items[index];
  if (!li) return html;
  const checked = li.getAttribute('data-checked') === 'true';
  li.setAttribute('data-checked', String(!checked));
  const box = li.querySelector('input[type="checkbox"]');
  if (box) {
    if (checked) box.removeAttribute('checked');
    else box.setAttribute('checked', 'checked');
  }
  return doc.body.innerHTML;
}

export const NoteBody = memo(function NoteBody({ el, editing }: { el: BoardElement; editing: boolean }) {
  const html = (el.content.html as string) ?? '';
  const wasEditing = useRef(editing);
  const safe = useMemo(() => sanitizeNoteHtml(html), [html]);

  // When editing ends on an empty note, remove it (like Milanote).
  useEffect(() => {
    if (wasEditing.current && !editing) {
      const current = getBoard()?.elements[el.id];
      const h = (current?.content.html as string | undefined) ?? '';
      if (current && isHtmlEmpty(h)) command('Remove empty note', (b) => void removeElements(b, [el.id]));
    }
    wasEditing.current = editing;
  }, [editing, el.id]);

  const onChange = useCallback(
    (next: string) => command('Edit note', (b) => updateElement(b, el.id, { content: { html: next } }), { coalesceKey: `note:${el.id}` }),
    [el.id]
  );
  const onExit = useCallback(() => ui().setEditing(null), []);

  const onClick = (e: MouseEvent) => {
    const t = e.target as HTMLElement;
    const box = t.closest('li[data-type="taskItem"] input[type="checkbox"]');
    if (box) {
      e.preventDefault();
      const all = [...(e.currentTarget as HTMLElement).querySelectorAll('li[data-type="taskItem"] input[type="checkbox"]')];
      const idx = all.indexOf(box);
      command('Tick item', (b) => updateElement(b, el.id, { content: { html: toggleTask(html, idx) } }));
      return;
    }
    const a = t.closest('a[href]');
    if (a) {
      e.preventDefault();
      window.open((a as HTMLAnchorElement).href, '_blank');
    }
  };

  if (editing) return <NoteEditor html={html} onChange={onChange} onExit={onExit} />;
  if (!safe || isHtmlEmpty(safe)) return <div className="rich empty-hint">Empty note</div>;
  return <div className="rich" onClick={onClick} dangerouslySetInnerHTML={{ __html: safe }} />;
});
