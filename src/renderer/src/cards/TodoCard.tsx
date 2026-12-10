import { memo, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { newId } from '@shared/ids';
import type { BoardElement, TodoContent, TodoItem } from '@shared/model';
import { command } from '../store/boardStore';
import { ui } from '../store/uiStore';
import { takeTypeahead } from '../editor/typeahead';
import { useRemoveIfEmptyOnExit } from './lifecycle';
import { formatDue } from '@shared/boardIndex';
import { dueClass } from '../panels/DuePanels';

function setTodo(id: string, label: string, fn: (c: TodoContent) => void, coalesceKey?: string) {
  command(label, (b) => {
    const e = b.elements[id];
    if (!e) return;
    fn(e.content as unknown as TodoContent);
    e.updatedAt = new Date().toISOString();
  }, { coalesceKey });
}

/** 'overdue', 'today', 'soon', 'later' or 'done' — the colour of a due date. */
export function dueState(due: string | null, done: boolean): string | null {
  return due ? dueClass(due, done) : null;
}

export const TodoBody = memo(function TodoBody({ el, editing }: { el: BoardElement; editing: boolean }) {
  const c = el.content as unknown as TodoContent;
  const items = c.items ?? [];
  const done = items.filter((i) => i.done).length;
  useRemoveIfEmptyOnExit(el.id, editing, (cur) => {
    const cc = cur.content as unknown as TodoContent;
    return !cc.title?.trim() && !(cc.items ?? []).some((i) => i.text.trim());
  });
  // drop empty rows when editing stops
  const wasEditing = useRef(editing);
  useEffect(() => {
    if (wasEditing.current && !editing && items.some((i) => !i.text.trim())) {
      setTodo(el.id, 'Tidy to-do', (cc) => { cc.items = cc.items.filter((i) => i.text.trim()); });
    }
    wasEditing.current = editing;
  }, [editing]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = (item: TodoItem) =>
    setTodo(el.id, item.done ? 'Untick task' : 'Tick task', (cc) => {
      const it = cc.items.find((i) => i.id === item.id);
      if (it) it.done = !it.done;
    });

  if (editing) return <TodoEditor el={el} />;
  return (
    <div className="todo">
      {c.title && <div className="todo-title">{c.title}</div>}
      {items.length === 0 && !c.title && <div className="empty-hint rich">Empty to-do list</div>}
      <ul className="todo-list">
        {items.map((it) => {
          const st = dueState(it.due, it.done);
          return (
            <li key={it.id} className={it.done ? 'done' : ''}>
              <input type="checkbox" checked={it.done} onChange={() => toggle(it)} aria-label={`Done: ${it.text}`} />
              <span className="todo-text">{it.text}</span>
              {it.due && (
                <button
                  type="button"
                  className={`due no-drag ${st ?? ''}`}
                  title="Due date — click to change"
                  onPointerDown={(e) => e.stopPropagation()}
                  onDoubleClick={(e) => e.stopPropagation()}
                  onClick={() => ui().set({ dueEdit: { id: el.id, itemId: it.id } })}
                >
                  {formatDue(it.due)}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {items.length > 0 && (
        <div className="todo-progress" aria-label={`${done} of ${items.length} done`}>
          <div className="bar"><div style={{ width: `${(done / items.length) * 100}%` }} /></div>
          <span>{done}/{items.length}</span>
        </div>
      )}
    </div>
  );
});

function TodoEditor({ el }: { el: BoardElement }) {
  const c = el.content as unknown as TodoContent;
  const items = c.items ?? [];
  const [focus, setFocus] = useState<string | null>(null);
  const refs = useRef(new Map<string, HTMLInputElement>());
  const newRef = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState(() => takeTypeahead().filter((k) => k.length === 1).join(''));

  useEffect(() => {
    if (focus) {
      const node = refs.current.get(focus);
      node?.focus();
      setFocus(null);
    }
  }, [focus, items.length]);
  useEffect(() => {
    if (!items.length) newRef.current?.focus();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const exit = () => ui().setEditing(null);
  const addItem = (text: string, after?: string) => {
    const id = newId();
    setTodo(el.id, 'Add task', (cc) => {
      const at = after ? cc.items.findIndex((i) => i.id === after) + 1 : cc.items.length;
      cc.items.splice(at, 0, { id, text, done: false, due: null });
    });
    return id;
  };

  const onItemKey = (e: KeyboardEvent<HTMLInputElement>, it: TodoItem, idx: number) => {
    e.stopPropagation();
    if (e.key === 'Escape') return exit();
    if (e.key === 'Enter') {
      e.preventDefault();
      setFocus(addItem('', it.id));
    }
    if (e.key === 'Backspace' && it.text === '') {
      e.preventDefault();
      setTodo(el.id, 'Remove task', (cc) => { cc.items = cc.items.filter((i) => i.id !== it.id); });
      const prev = items[idx - 1];
      if (prev) setFocus(prev.id);
      else newRef.current?.focus();
    }
    if (e.key === 'ArrowUp' && items[idx - 1]) setFocus(items[idx - 1]!.id);
    if (e.key === 'ArrowDown') {
      if (items[idx + 1]) setFocus(items[idx + 1]!.id);
      else newRef.current?.focus();
    }
  };

  return (
    <div className="todo editing" onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
      <input
        className="todo-title-input"
        placeholder="Title (optional)"
        value={c.title ?? ''}
        aria-label="To-do title"
        onChange={(e) => setTodo(el.id, 'Edit title', (cc) => { cc.title = e.target.value; }, `todo-title:${el.id}`)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape') exit();
          if (e.key === 'Enter' || e.key === 'ArrowDown') {
            e.preventDefault();
            if (items[0]) setFocus(items[0].id);
            else newRef.current?.focus();
          }
        }}
      />
      <ul className="todo-list">
        {items.map((it, idx) => (
          <li key={it.id} className={it.done ? 'done' : ''}>
            <input
              type="checkbox"
              checked={it.done}
              aria-label="Done"
              onChange={() => setTodo(el.id, 'Tick task', (cc) => { const x = cc.items.find((i) => i.id === it.id); if (x) x.done = !x.done; })}
            />
            <input
              ref={(n) => { if (n) refs.current.set(it.id, n); else refs.current.delete(it.id); }}
              className="todo-input"
              value={it.text}
              aria-label="Task"
              onChange={(e) => setTodo(el.id, 'Edit task', (cc) => { const x = cc.items.find((i) => i.id === it.id); if (x) x.text = e.target.value; }, `todo:${it.id}`)}
              onKeyDown={(e) => onItemKey(e, it, idx)}
            />
            <input
              type="date"
              className={`due-input ${it.due ? 'set' : ''}`}
              value={it.due?.slice(0, 10) ?? ''}
              title="Due date"
              aria-label="Due date"
              onChange={(e) => setTodo(el.id, 'Set due date', (cc) => { const x = cc.items.find((i) => i.id === it.id); if (x) x.due = e.target.value ? e.target.value + (x.due?.slice(10) ?? '') : null; })}
              onKeyDown={(e) => e.stopPropagation()}
            />
          </li>
        ))}
      </ul>
      <input
        ref={newRef}
        className="todo-input new"
        placeholder="Add a task…"
        value={draft}
        aria-label="New task"
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape') {
            if (draft.trim()) addItem(draft.trim());
            setDraft('');
            exit();
          }
          if (e.key === 'Enter' && draft.trim()) {
            addItem(draft.trim());
            setDraft('');
          }
          if (e.key === 'ArrowUp' && items.length) setFocus(items[items.length - 1]!.id);
          if (e.key === 'Backspace' && !draft && items.length) {
            e.preventDefault();
            setFocus(items[items.length - 1]!.id);
          }
        }}
        onBlur={() => {
          if (draft.trim()) {
            addItem(draft.trim());
            setDraft('');
          }
        }}
      />
    </div>
  );
}
