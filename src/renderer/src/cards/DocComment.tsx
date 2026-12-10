import { memo, useEffect, useRef } from 'react';
import { updateElement } from '@shared/boardOps';
import type { BoardElement, CommentContent, DocumentContent } from '@shared/model';
import { command } from '../store/boardStore';
import { ui, useUi } from '../store/uiStore';
import { useElement } from './hooks';
import { htmlToText } from '../lib/sanitize';
import { takeTypeahead } from '../editor/typeahead';
import { NoteEditor } from '../editor/NoteEditor';
import { useRemoveIfEmptyOnExit } from './lifecycle';

// ---------------- document ----------------
export const DocumentBody = memo(function DocumentBody({ el }: { el: BoardElement }) {
  const c = el.content as unknown as DocumentContent;
  const text = htmlToText(c.html ?? '').trim();
  const words = text ? text.split(/\s+/).length : 0;
  return (
    <div className="doc-card">
      <div className="doc-icon" aria-hidden>
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
          <path d="M6 3h8l4 4v14H6z M14 3v4h4 M9 12h6 M9 16h6" />
        </svg>
      </div>
      <div className="doc-title">{c.title || 'Untitled document'}</div>
      {text && <div className="doc-snippet">{text.slice(0, 180)}</div>}
      <div className="doc-meta">
        {words === 1 ? '1 word' : `${words} words`}
        <button type="button" className="doc-open no-drag" onClick={() => ui().set({ documentId: el.id })}>Open</button>
      </div>
    </div>
  );
});

/** Full-window writing view for a document card. */
export function DocumentView() {
  const id = useUi((s) => s.documentId);
  const el = useElement(id ?? '');
  const titleRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!id) return;
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        ui().set({ documentId: null });
      }
    };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  }, [id]);
  if (!id || !el || el.type !== 'document') return null;
  const c = el.content as unknown as DocumentContent;
  const close = () => ui().set({ documentId: null });
  return (
    <div className="doc-view" role="dialog" aria-modal="true" aria-label="Document">
      <div className="doc-view-bar">
        <button type="button" className="btn" onClick={close}>← Back to board</button>
        <span className="muted">Saved automatically</span>
      </div>
      <div className="doc-page">
        <input
          ref={titleRef}
          className="doc-title-input"
          placeholder="Untitled document"
          value={c.title}
          aria-label="Document title"
          onChange={(e) => command('Rename document', (b) => updateElement(b, el.id, { content: { title: e.target.value.slice(0, 300) } }), { coalesceKey: `dt:${el.id}` })}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter') (document.querySelector('.doc-page .ProseMirror') as HTMLElement | null)?.focus();
          }}
        />
        <NoteEditor
          key={el.id}
          className="doc-editor"
          html={c.html}
          dockedToolbar
          placeholder="Start writing…"
          onChange={(html) => command('Edit document', (b) => updateElement(b, el.id, { content: { html } }), { coalesceKey: `doc:${el.id}` })}
          onExit={close}
        />
      </div>
    </div>
  );
}

// ---------------- comment ----------------
export const CommentBody = memo(function CommentBody({ el, editing }: { el: BoardElement; editing: boolean }) {
  const c = el.content as unknown as CommentContent;
  const ref = useRef<HTMLTextAreaElement>(null);
  useRemoveIfEmptyOnExit(el.id, editing, (cur) => !String(cur.content.text ?? '').trim());
  useEffect(() => {
    if (!editing || !ref.current) return;
    const typed = takeTypeahead().filter((k) => k.length === 1).join('');
    if (typed) setText(c.text + typed);
    ref.current.focus();
    ref.current.setSelectionRange(9999, 9999);
  }, [editing]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const t = ref.current;
    if (t) {
      t.style.height = '0px';
      t.style.height = `${t.scrollHeight}px`;
    }
  }, [c.text, editing]);
  const setText = (text: string) =>
    command('Edit comment', (b) => updateElement(b, el.id, { content: { text: text.slice(0, 5000) } }), { coalesceKey: `cm:${el.id}` });
  const finish = () => {
    if (ui().editingId !== el.id) return;
    ui().setEditing(null);
  };
  if (c.resolved && !editing) {
    return (
      <div className="comment resolved" title={c.text}>
        <span className="comment-pin" aria-hidden>✓</span>
      </div>
    );
  }
  return (
    <div className="comment">
      <div className="comment-head">
        <span className="comment-pin" aria-hidden>💬</span>
        <span className="muted">{new Date(el.updatedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</span>
        <button
          type="button"
          className="comment-resolve no-drag"
          title="Mark as resolved"
          onClick={() => command('Resolve comment', (b) => updateElement(b, el.id, { content: { resolved: true } }))}
        >
          Resolve
        </button>
      </div>
      {editing ? (
        <textarea
          ref={ref}
          className="comment-input"
          rows={1}
          placeholder="Write a comment…"
          value={c.text}
          aria-label="Comment"
          onPointerDown={(e) => e.stopPropagation()}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Escape' || (e.key === 'Enter' && !e.shiftKey)) {
              e.preventDefault();
              finish();
            }
          }}
          onBlur={finish}
        />
      ) : (
        <div className="comment-text">{c.text || <span className="muted">Empty comment</span>}</div>
      )}
    </div>
  );
});
