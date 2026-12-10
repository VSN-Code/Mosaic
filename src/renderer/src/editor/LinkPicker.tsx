/**
 * Typing `[[` in a note opens a small list of boards and cards; picking one inserts a link to it.
 * Esc closes the list and leaves the `[[` as typed.
 */
import { useEffect, useImperativeHandle, useState, type Ref } from 'react';
import { createPortal } from 'react-dom';
import type { Editor } from '@tiptap/react';
import { boardHref, cardHref } from '@shared/boardIndex';
import { HIT_END, HIT_START } from '@shared/search';
import { useBoardStore } from '../store/boardStore';

export interface PickerAt {
  /** Document position of the first `[`. */
  start: number;
  query: string;
  x: number;
  y: number;
}

interface Choice {
  key: string;
  kind: 'board' | 'card';
  label: string;
  where: string;
  href: string;
}

export interface PickerHandle {
  /** Returns true when the picker used the key. */
  key(e: KeyboardEvent): boolean;
}

/** Where the picker should be (or null when it should close), from the editor's current text. */
export function pickerFromEditor(editor: Editor, start: number): PickerAt | null {
  const { state, view } = editor;
  const pos = state.selection.from;
  if (!state.selection.empty || pos < start + 2 || start < 0 || start + 2 > state.doc.content.size) return null;
  if (state.doc.textBetween(start, start + 2, '\n') !== '[[') return null;
  const query = state.doc.textBetween(start + 2, pos, '\n');
  if (query.length > 80 || /[\n\]]/.test(query)) return null;
  const c = view.coordsAtPos(start);
  return { start, query, x: c.left, y: c.bottom };
}

const clean = (s: string) => s.split(HIT_START).join('').split(HIT_END).join('');

export function LinkPicker({ editor, at, onClose, handle }: { editor: Editor; at: PickerAt; onClose(): void; handle: Ref<PickerHandle> }) {
  const summaries = useBoardStore((s) => s.summaries);
  const thisBoard = useBoardStore((s) => s.board?.id);
  const [choices, setChoices] = useState<Choice[]>([]);
  const [active, setActive] = useState(0);
  const q = at.query.trim();

  useEffect(() => {
    let live = true;
    const t = setTimeout(async () => {
      const boardTitle = (id: string) => summaries[id]?.title ?? 'Board';
      let boards: Choice[];
      let cards: Choice[] = [];
      if (!q) {
        boards = Object.values(summaries)
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
          .slice(0, 8)
          .map((s) => ({ key: `b:${s.id}`, kind: 'board', label: s.title, where: 'Board', href: boardHref(s.id) }));
      } else {
        const [bh, ch] = await Promise.all([window.mosaic.search.boards(q), window.mosaic.search.cards(q, 12)]);
        boards = bh.slice(0, 5).map((h) => ({ key: `b:${h.boardId}`, kind: 'board', label: h.title, where: 'Board', href: boardHref(h.boardId) }));
        cards = ch
          .filter((h) => h.type !== 'line' && h.type !== 'comment')
          .slice(0, 8)
          .map((h) => ({
            key: `c:${h.boardId}/${h.elementId}`,
            kind: 'card',
            label: clean(h.title) || clean(h.snippet).slice(0, 60) || 'Card',
            where: h.boardId === thisBoard ? 'This board' : boardTitle(h.boardId),
            href: cardHref(h.boardId, h.elementId)
          }));
      }
      if (live) {
        setChoices([...boards, ...cards]);
        setActive(0);
      }
    }, q ? 120 : 0);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q, summaries, thisBoard]);

  const choose = (c: Choice) => {
    const to = editor.state.selection.from;
    editor
      .chain()
      .focus()
      .insertContentAt({ from: at.start, to }, [
        { type: 'text', text: c.label, marks: [{ type: 'link', attrs: { href: c.href, target: null } }] },
        { type: 'text', text: ' ' }
      ])
      .run();
    onClose();
  };

  useImperativeHandle(handle, () => ({
    key(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        onClose();
        return true;
      }
      if (!choices.length) return false;
      if (e.key === 'ArrowDown') setActive((i) => (i + 1) % choices.length);
      else if (e.key === 'ArrowUp') setActive((i) => (i - 1 + choices.length) % choices.length);
      else if (e.key === 'Enter' || e.key === 'Tab') choose(choices[Math.min(active, choices.length - 1)]!);
      else return false;
      return true;
    }
  }));

  const left = Math.min(at.x, window.innerWidth - 330);
  const below = at.y + 300 < window.innerHeight;
  return createPortal(
    <div
      className="link-picker"
      role="listbox"
      aria-label="Link to a board or card"
      data-testid="link-picker"
      style={below ? { left, top: at.y + 4 } : { left, bottom: window.innerHeight - at.y + 24 }}
      onMouseDown={(e) => e.preventDefault()}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="link-picker-hint">{q ? `Link to “${q}”` : 'Link to a board or card — keep typing to search'}</div>
      {choices.length === 0 && q && <div className="link-picker-empty">Nothing found</div>}
      {choices.map((c, i) => (
        <div
          key={c.key}
          role="option"
          aria-selected={i === active}
          className={`link-picker-item ${i === active ? 'active' : ''}`}
          onMouseEnter={() => setActive(i)}
          onClick={() => choose(c)}
        >
          <span className={`link-picker-kind ${c.kind}`}>{c.kind === 'board' ? '▦' : '▤'}</span>
          <span className="link-picker-label">{c.label}</span>
          <span className="link-picker-where">{c.where}</span>
        </div>
      ))}
    </div>,
    document.body
  );
}
