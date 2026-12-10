/**
 * Due dates, "Due soon", project progress and backlinks.
 */
import { useEffect, useMemo, useState, type MouseEvent } from 'react';
import {
  cardDue, DUE_BUCKETS, DUE_RE, dueBucket, formatDue, linkKey, type DueBucket, type DueEntry, type LinkRef
} from '@shared/boardIndex';
import type { Board, BoardElement, TodoContent } from '@shared/model';
import { useBoardStore } from '../store/boardStore';
import { ui, useUi } from '../store/uiStore';
import { refreshIndex, useIndex } from '../store/indexStore';
import { editBoard } from '../boardEdit';
import { jumpToCard } from '../search/jump';
import { openBoard } from '../actions';
import { Modal } from './Overlays';
import { Icon } from './Icon';

// ---------------------------------------------------------------- changing due dates

function applyDue(b: Board, cardId: string, itemId: string | null, due: string | null, done?: boolean): void {
  const el = b.elements[cardId];
  if (!el) return;
  if (itemId) {
    const it = (el.content as unknown as TodoContent).items?.find((i) => i.id === itemId);
    if (!it) return;
    it.due = due;
    if (done !== undefined) it.done = done;
  } else if (due) {
    el.due = { at: due, done: done ?? cardDue(el)?.done ?? false };
  } else {
    delete el.due;
  }
  el.updatedAt = new Date().toISOString();
}

export async function setDue(boardId: string, cardId: string, itemId: string | null, due: string | null, done?: boolean): Promise<void> {
  await editBoard(boardId, due ? 'Set due date' : 'Remove due date', (b) => applyDue(b, cardId, itemId, due, done));
  void refreshIndex();
}

export async function setDone(d: DueEntry, done: boolean): Promise<void> {
  await setDue(d.boardId, d.cardId, d.itemId, d.due, done);
}

/** "today", "overdue"… for a due date that isn't done. */
export function dueClass(due: string, done: boolean): string {
  if (done) return 'done';
  const b = dueBucket(due);
  return b === 'week' || b === 'tomorrow' ? 'soon' : b;
}

// ---------------------------------------------------------------- badges on cards

export function CardBadges({ el }: { el: BoardElement }) {
  const boardId = useBoardStore((s) => s.board?.id);
  const target = el.type === 'board' && typeof el.content.boardId === 'string' ? el.content.boardId : null;
  const links = useIndex((s) => (boardId ? (s.backlinks[linkKey(boardId, el.id)]?.length ?? 0) + (target ? s.backlinks[linkKey(target, null)]?.length ?? 0 : 0) : 0));
  const due = cardDue(el);
  if (!due && !links) return null;
  const stop = (e: MouseEvent) => e.stopPropagation();
  return (
    <div className="card-badges no-drag" onPointerDown={stop} onDoubleClick={stop}>
      {due && (
        <button
          type="button"
          className={`due-chip ${dueClass(due.at, due.done)}`}
          title="Due date — click to change"
          data-testid="due-chip"
          onClick={() => ui().set({ dueEdit: { id: el.id, itemId: null } })}
        >
          <Icon name="bell" size={12} />
          {due.done ? '✓ ' : ''}{formatDue(due.at)}
        </button>
      )}
      {links > 0 && (
        <button
          type="button"
          className="backlink-chip"
          title={`Linked from ${links} card${links > 1 ? 's' : ''}`}
          data-testid="backlink-chip"
          onClick={() => ui().set({ backlinksId: el.id })}
        >
          <Icon name="backlink" size={12} />
          {links}
        </button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- the due date dialog

export function DueDialog() {
  const edit = useUi((s) => s.dueEdit);
  const board = useBoardStore((s) => s.board);
  const el = edit && board ? board.elements[edit.id] : undefined;
  const current = useMemo(() => {
    if (!el || !edit) return null;
    if (edit.itemId) {
      const it = (el.content as unknown as TodoContent).items?.find((i) => i.id === edit.itemId);
      return it ? { at: it.due, done: it.done } : null;
    }
    const d = cardDue(el);
    return { at: d?.at ?? null, done: d?.done ?? false };
  }, [el, edit]);
  const [date, setDate] = useState('');
  const [time, setTime] = useState('');
  const [done, setDoneBox] = useState(false);

  useEffect(() => {
    if (!current) return;
    const at = current.at ?? '';
    const today = new Date();
    const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    setDate(at.slice(0, 10) || iso);
    setTime(at.length > 10 ? at.slice(11, 16) : '');
    setDoneBox(current.done);
  }, [current]);

  if (!edit || !el || !board || !current) return null;
  const close = () => ui().set({ dueEdit: null });
  const value = date ? (time ? `${date}T${time}` : date) : '';
  const save = () => {
    if (!DUE_RE.test(value)) return;
    void setDue(board.id, el.id, edit.itemId, value, done);
    close();
  };
  return (
    <Modal title={edit.itemId ? 'Task due date' : 'Due date'} onClose={close}>
      <div className="due-dialog" data-testid="due-dialog">
        <label className="field">
          <span>Day</span>
          <input type="date" className="text-input" value={date} onChange={(e) => setDate(e.target.value)} data-testid="due-date" />
        </label>
        <label className="field">
          <span>Time <span className="muted">(optional)</span></span>
          <input type="time" className="text-input" value={time} onChange={(e) => setTime(e.target.value)} data-testid="due-time" />
        </label>
        <label className="check">
          <input type="checkbox" checked={done} onChange={(e) => setDoneBox(e.target.checked)} />
          Done
        </label>
        <p className="muted small">Mosaic reminds you with a Windows notification when it’s due (at the reminder time in Settings if you leave the time empty).</p>
        <div className="dialog-buttons">
          {current.at && (
            <button type="button" className="btn danger-btn" onClick={() => { void setDue(board.id, el.id, edit.itemId, null); close(); }}>
              Remove
            </button>
          )}
          <span className="spacer" />
          <button type="button" className="btn" onClick={close}>Cancel</button>
          <button type="button" className="btn primary" disabled={!DUE_RE.test(value)} onClick={save} data-testid="due-save">Save</button>
        </div>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- "Due soon" and "Projects"

function DueRow({ d }: { d: DueEntry }) {
  return (
    <div className={`due-row ${d.done ? 'is-done' : ''}`} data-testid="due-row">
      <input
        type="checkbox"
        checked={d.done}
        aria-label={`Mark “${d.text}” done`}
        onChange={(e) => {
          const on = e.target.checked;
          void setDone(d, on).then(() =>
            ui().showToast(on ? `Done: ${d.text}` : `Not done: ${d.text}`, { label: 'Undo', run: () => void setDone(d, !on) })
          );
        }}
      />
      <button type="button" className="due-open" onClick={() => { ui().set({ dueOpen: false, projectsOpen: false }); void jumpToCard(d.boardId, d.cardId); }}>
        <span className="due-text">{d.text}</span>
        <span className="due-where muted">{d.boardTitle}</span>
      </button>
      <span className={`due-chip ${dueClass(d.due, d.done)}`}>{formatDue(d.due)}</span>
    </div>
  );
}

function DueList() {
  const dues = useIndex((s) => s.dues);
  const groups = useMemo(() => {
    const m = new Map<DueBucket, DueEntry[]>();
    for (const d of dues) {
      if (d.done) continue;
      const b = dueBucket(d.due);
      if (!m.has(b)) m.set(b, []);
      m.get(b)!.push(d);
    }
    return DUE_BUCKETS.map((b) => ({ ...b, items: m.get(b.key) ?? [] })).filter((g) => g.items.length);
  }, [dues]);
  if (!groups.length) {
    return (
      <div className="empty-state">
        <p>Nothing is due.</p>
        <p className="muted small">Give a card a due date with right-click → <b>Due date…</b>, or set one on a task in a to-do list.</p>
      </div>
    );
  }
  return (
    <div className="due-list">
      {groups.map((g) => (
        <section key={g.key} className={`due-group ${g.key}`}>
          <h3>{g.label} <span className="muted">{g.items.length}</span></h3>
          {g.items.map((d) => <DueRow key={`${d.cardId}/${d.itemId ?? ''}`} d={d} />)}
        </section>
      ))}
    </div>
  );
}

export function ProgressBar({ done, total, compact = false }: { done: number; total: number; compact?: boolean }) {
  const pct = total ? Math.round((done / total) * 100) : 0;
  return (
    <div className={`progress ${compact ? 'compact' : ''} ${total && done === total ? 'complete' : ''}`} role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} aria-label={`${done} of ${total} done`}>
      <div className="progress-fill" style={{ width: `${pct}%` }} />
    </div>
  );
}

function ProjectsList() {
  const progress = useIndex((s) => s.progress);
  const summaries = useBoardStore((s) => s.summaries);
  const rows = useMemo(
    () =>
      Object.entries(progress)
        .filter(([id, p]) => p.total > 0 && summaries[id])
        .map(([id, p]) => ({ id, title: summaries[id]!.title, ...p }))
        .sort((a, b) => Number(a.done === a.total) - Number(b.done === b.total) || a.title.localeCompare(b.title)),
    [progress, summaries]
  );
  if (!rows.length) {
    return (
      <div className="empty-state">
        <p>No project progress yet.</p>
        <p className="muted small">
          Boards show progress when they have to-do lists, or columns used as statuses (right-click a column → <b>To do</b>, <b>Doing</b> or <b>Done</b>).
        </p>
      </div>
    );
  }
  return (
    <div className="projects-list">
      {rows.map((r) => (
        <button key={r.id} type="button" className="project-row" data-testid="project-row" onClick={() => { ui().set({ dueOpen: false, projectsOpen: false }); void openBoard(r.id); }}>
          <span className="project-title">{r.title}</span>
          <ProgressBar done={r.done} total={r.total} />
          <span className="project-count">{r.done} of {r.total} done</span>
          <span className={`project-due ${r.nextDue ? dueClass(r.nextDue, false) : ''}`}>{r.nextDue ? `Next: ${formatDue(r.nextDue)}` : ''}</span>
        </button>
      ))}
    </div>
  );
}

export function DuePanel() {
  const dueOpen = useUi((s) => s.dueOpen);
  const projectsOpen = useUi((s) => s.projectsOpen);
  useEffect(() => {
    if (dueOpen || projectsOpen) void refreshIndex();
  }, [dueOpen, projectsOpen]);
  if (!dueOpen && !projectsOpen) return null;
  const tab = projectsOpen ? 'projects' : 'due';
  const close = () => ui().set({ dueOpen: false, projectsOpen: false });
  return (
    <Modal title="Plans" onClose={close} wide>
      <div className="plans-panel" data-testid="plans-panel">
        <div className="theme-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={tab === 'due'} className={tab === 'due' ? 'active' : ''} onClick={() => ui().set({ dueOpen: true, projectsOpen: false })}>
            Due soon
          </button>
          <button type="button" role="tab" aria-selected={tab === 'projects'} className={tab === 'projects' ? 'active' : ''} onClick={() => ui().set({ dueOpen: false, projectsOpen: true })}>
            Projects
          </button>
        </div>
        {tab === 'due' ? <DueList /> : <ProjectsList />}
      </div>
    </Modal>
  );
}

/** Number of open things due today or earlier (for the bell in the top bar). */
export function useDueCount(): number {
  const dues = useIndex((s) => s.dues);
  return useMemo(() => dues.filter((d) => !d.done && ['overdue', 'today'].includes(dueBucket(d.due))).length, [dues]);
}

// ---------------------------------------------------------------- backlinks

export function BacklinksDialog() {
  const id = useUi((s) => s.backlinksId);
  const board = useBoardStore((s) => s.board);
  const all = useIndex((s) => s.backlinks);
  if (!id || !board) return null;
  const el = board.elements[id];
  const target = el?.type === 'board' && typeof el.content.boardId === 'string' ? el.content.boardId : null;
  const refs: LinkRef[] = [...(all[linkKey(board.id, id)] ?? []), ...(target ? all[linkKey(target, null)] ?? [] : [])];
  const close = () => ui().set({ backlinksId: null });
  return (
    <Modal title="Linked from" onClose={close}>
      <div className="backlinks" data-testid="backlinks">
        {refs.length === 0 && <p className="muted">No other card links here.</p>}
        {refs.map((r) => (
          <button key={`${r.fromBoardId}/${r.fromCardId}/${r.toCardId ?? ''}`} type="button" className="backlink-row" onClick={() => { close(); void jumpToCard(r.fromBoardId, r.fromCardId); }}>
            <span className="due-text">{r.text}</span>
            <span className="due-where muted">{r.fromBoardTitle}</span>
          </button>
        ))}
        <p className="muted small">To link here from a note, write <b>[[</b> and the name of this card or board.</p>
      </div>
    </Modal>
  );
}
