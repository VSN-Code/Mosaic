/**
 * What Mosaic needs to know across all boards:
 * due dates (for reminders and "Due soon"), links between cards (backlinks) and how far along each
 * board is (to-dos and status columns). Pure functions, so they can be tested and used anywhere.
 */
import type { Board, BoardCardContent, BoardElement, ColumnContent, ElementType, TodoContent } from './model';

/** A due date: a day ("2026-12-24") or a day and time ("2026-12-24T14:30"), in local time. */
export const DUE_RE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/;

/** Due date stored on any card (to-do items keep theirs on the item). */
export interface CardDue {
  at: string;
  done: boolean;
}

export type ColumnStatus = 'todo' | 'doing' | 'done';
export const COLUMN_STATUSES: { value: ColumnStatus; label: string }[] = [
  { value: 'todo', label: 'To do' },
  { value: 'doing', label: 'Doing' },
  { value: 'done', label: 'Done' }
];

export interface DueEntry {
  boardId: string;
  boardTitle: string;
  cardId: string;
  /** For a to-do item: its id (the card is the to-do list). */
  itemId: string | null;
  type: ElementType;
  text: string;
  due: string;
  done: boolean;
}

export interface LinkRef {
  fromBoardId: string;
  fromBoardTitle: string;
  fromCardId: string;
  /** A little of the linking card's text. */
  text: string;
  toBoardId: string;
  toCardId: string | null;
}

export interface Progress {
  done: number;
  total: number;
  /** Earliest open due date on the board (or inside it). */
  nextDue: string | null;
}

export interface IndexSnapshot {
  /** Rolled up: a board's own progress plus that of the boards inside it. */
  progress: Record<string, Progress>;
  /** Key: "boardId" (links to a board) or "boardId/cardId" (links to a card). */
  backlinks: Record<string, LinkRef[]>;
  dues: DueEntry[];
}

export const linkKey = (boardId: string, cardId: string | null): string => (cardId ? `${boardId}/${cardId}` : boardId);

/** Internal links inside note HTML: `#card/<boardId>/<cardId>` and `#board/<boardId>`. */
export const cardHref = (boardId: string, cardId: string) => `#card/${boardId}/${cardId}`;
export const boardHref = (boardId: string) => `#board/${boardId}`;
const ID = '[A-Za-z0-9_-]{1,64}';
const HREF_RE = new RegExp(`href="#(card|board)/(${ID})(?:/(${ID}))?"`, 'g');

export function parseInternalHref(href: string | null | undefined): { boardId: string; cardId: string | null } | null {
  if (!href) return null;
  const m = new RegExp(`^#(card|board)/(${ID})(?:/(${ID}))?$`).exec(href);
  if (!m) return null;
  if (m[1] === 'card') return m[3] ? { boardId: m[2]!, cardId: m[3] } : null;
  return { boardId: m[2]!, cardId: null };
}

export function cardDue(el: BoardElement): CardDue | null {
  const d = el.due as CardDue | null | undefined;
  return d && typeof d === 'object' && typeof d.at === 'string' && DUE_RE.test(d.at) ? { at: d.at, done: !!d.done } : null;
}

export function columnStatus(el: BoardElement | undefined): ColumnStatus | null {
  if (!el || el.type !== 'column') return null;
  const s = (el.content as ColumnContent).status;
  return s === 'todo' || s === 'doing' || s === 'done' ? s : null;
}

/** Plain text from HTML without a browser (good enough for snippets). */
export function stripHtml(html: string): string {
  return html
    .replace(/<(br|\/p|\/li|\/h\d|\/div)[^>]*>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

const clip = (s: string, n = 80) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** A short name for a card: its title, heading or first words. */
export function cardText(el: BoardElement): string {
  const c = el.content as Record<string, unknown>;
  const str = (k: string) => (typeof c[k] === 'string' ? (c[k] as string) : '');
  switch (el.type) {
    case 'note': return clip(stripHtml(str('html'))) || 'Note';
    case 'document': return clip(str('title') || stripHtml(str('html'))) || 'Document';
    case 'todo': return clip(str('title')) || 'To-do list';
    case 'column': case 'frame': return clip(str('title')) || (el.type === 'column' ? 'Column' : 'Frame');
    case 'heading': return clip(str('text')) || 'Heading';
    case 'link': return clip(str('title') || str('url')) || 'Link';
    case 'file': case 'folder': return clip(str('name')) || 'File';
    case 'image': return clip(str('caption')) || 'Picture';
    case 'swatch': return clip(str('name') || str('color')) || 'Colour';
    case 'comment': return clip(str('text')) || 'Comment';
    case 'table': return 'Table';
    case 'sketch': return 'Sketch';
    case 'board': return 'Board';
    default: return el.type;
  }
}

/** Every open or done due date on a board. Cards in a "Done" column count as done. */
export function extractDues(board: Board): DueEntry[] {
  const out: DueEntry[] = [];
  for (const el of Object.values(board.elements)) {
    const inDone = el.location.section === 'column' && columnStatus(board.elements[el.location.parentId ?? '']) === 'done';
    const d = cardDue(el);
    if (d) {
      out.push({ boardId: board.id, boardTitle: board.title, cardId: el.id, itemId: null, type: el.type, text: cardText(el), due: d.at, done: d.done || inDone });
    }
    if (el.type === 'todo') {
      const c = el.content as unknown as TodoContent;
      for (const it of c.items ?? []) {
        if (!it.due || !DUE_RE.test(it.due)) continue;
        out.push({
          boardId: board.id, boardTitle: board.title, cardId: el.id, itemId: it.id, type: 'todo',
          text: clip(it.text.trim()) || 'Task', due: it.due, done: it.done || inDone
        });
      }
    }
  }
  return out;
}

/** Links from cards on this board to other cards and boards. */
export function extractLinks(board: Board): LinkRef[] {
  const out: LinkRef[] = [];
  for (const el of Object.values(board.elements)) {
    const html = typeof el.content.html === 'string' ? el.content.html : '';
    if (!html.includes('href="#')) continue;
    const seen = new Set<string>();
    for (const m of html.matchAll(HREF_RE)) {
      const to = m[1] === 'card' ? (m[3] ? { b: m[2]!, c: m[3] } : null) : { b: m[2]!, c: null };
      if (!to || (to.b === board.id && to.c === el.id)) continue;
      const k = linkKey(to.b, to.c);
      if (seen.has(k)) continue;
      seen.add(k);
      out.push({ fromBoardId: board.id, fromBoardTitle: board.title, fromCardId: el.id, text: cardText(el), toBoardId: to.b, toCardId: to.c });
    }
  }
  return out;
}

/**
 * How far along a board is, by itself: cards in status columns (done when in a "Done" column) and
 * the tasks of to-do lists that aren't in a status column.
 */
export function ownProgress(board: Board): { done: number; total: number } {
  let done = 0;
  let total = 0;
  for (const el of Object.values(board.elements)) {
    const status = el.location.section === 'column' ? columnStatus(board.elements[el.location.parentId ?? '']) : null;
    if (status) {
      total++;
      if (status === 'done') done++;
      continue;
    }
    if (el.type === 'todo') {
      const items = (el.content as unknown as TodoContent).items ?? [];
      total += items.length;
      done += items.filter((i) => i.done).length;
    }
  }
  return { done, total };
}

/** Boards shown as cards on this board. */
export function childBoards(board: Board): string[] {
  return Object.values(board.elements)
    .filter((e) => e.type === 'board')
    .map((e) => (e.content as unknown as BoardCardContent).boardId)
    .filter((id): id is string => typeof id === 'string');
}

export interface BoardFacts {
  id: string;
  title: string;
  own: { done: number; total: number };
  children: string[];
  dues: DueEntry[];
  links: LinkRef[];
}

export function boardFacts(board: Board): BoardFacts {
  return { id: board.id, title: board.title, own: ownProgress(board), children: childBoards(board), dues: extractDues(board), links: extractLinks(board) };
}

/** Puts the per-board facts together: rolled-up progress, backlinks by target, and all due dates by date. */
export function buildSnapshot(facts: Iterable<BoardFacts>): IndexSnapshot {
  const byId = new Map<string, BoardFacts>();
  for (const f of facts) byId.set(f.id, f);
  const memo = new Map<string, Progress>();
  const roll = (id: string, path: Set<string>): Progress => {
    const hit = memo.get(id);
    if (hit) return hit;
    const f = byId.get(id);
    if (!f) return { done: 0, total: 0, nextDue: null };
    let done = f.own.done;
    let total = f.own.total;
    let nextDue = f.dues.filter((d) => !d.done).map((d) => d.due).sort()[0] ?? null;
    path.add(id);
    for (const c of f.children) {
      if (path.has(c)) continue; // a board inside itself (shouldn't happen) is counted once
      const p = roll(c, path);
      done += p.done;
      total += p.total;
      if (p.nextDue && (!nextDue || p.nextDue < nextDue)) nextDue = p.nextDue;
    }
    path.delete(id);
    const out = { done, total, nextDue };
    memo.set(id, out);
    return out;
  };
  const progress: Record<string, Progress> = {};
  const backlinks: Record<string, LinkRef[]> = {};
  const dues: DueEntry[] = [];
  for (const f of byId.values()) {
    progress[f.id] = roll(f.id, new Set());
    for (const l of f.links) (backlinks[linkKey(l.toBoardId, l.toCardId)] ??= []).push(l);
    dues.push(...f.dues);
  }
  dues.sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : a.text.localeCompare(b.text)));
  return { progress, backlinks, dues };
}

// ---------------- due dates in time ----------------

/** When a due date is due: its time, or `reminderTime` ("09:00") on that day. Local time. */
export function dueMoment(due: string, reminderTime = '09:00'): Date {
  const [d, t] = due.split('T');
  const [y, m, day] = d!.split('-').map(Number);
  const [hh, mm] = (t ?? reminderTime).split(':').map(Number);
  return new Date(y!, m! - 1, day!, hh ?? 9, mm ?? 0, 0, 0);
}

export type DueBucket = 'overdue' | 'today' | 'tomorrow' | 'week' | 'later';
export const DUE_BUCKETS: { key: DueBucket; label: string }[] = [
  { key: 'overdue', label: 'Overdue' },
  { key: 'today', label: 'Today' },
  { key: 'tomorrow', label: 'Tomorrow' },
  { key: 'week', label: 'Next 7 days' },
  { key: 'later', label: 'Later' }
];

const dayStart = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/** Whole days from today to the due date (negative = in the past). */
export function daysUntil(due: string, now = new Date()): number {
  return Math.round((dayStart(dueMoment(due, '00:00')) - dayStart(now)) / 86_400_000);
}

export function dueBucket(due: string, now = new Date()): DueBucket {
  const days = daysUntil(due, now);
  if (days < 0 || (days === 0 && due.includes('T') && dueMoment(due) < now)) return 'overdue';
  if (days === 0) return 'today';
  if (days === 1) return 'tomorrow';
  if (days <= 7) return 'week';
  return 'later';
}

/** "Today 14:30", "Tomorrow", "Fri 12 Dec", "3 days ago"… */
export function formatDue(due: string, now = new Date(), locale?: string): string {
  const days = daysUntil(due, now);
  const time = due.includes('T') ? ` ${due.slice(11, 16)}` : '';
  if (days === 0) return `Today${time}`;
  if (days === 1) return `Tomorrow${time}`;
  if (days === -1) return `Yesterday${time}`;
  const d = dueMoment(due, '00:00');
  const opts: Intl.DateTimeFormatOptions = Math.abs(days) < 7
    ? { weekday: 'short', day: 'numeric', month: 'short' }
    : { day: 'numeric', month: 'short', ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) };
  return `${d.toLocaleDateString(locale, opts)}${time}`;
}

/** Key that identifies one reminder (changing the date makes it a new reminder). */
export const reminderKey = (d: DueEntry) => `${d.boardId}/${d.cardId}/${d.itemId ?? ''}@${d.due}`;

/** The reminders that should be shown now (pure, for tests). */
export function dueNow(dues: DueEntry[], shown: Set<string>, reminderTime: string, now: Date): DueEntry[] {
  return dues.filter((d) => {
    if (d.done || shown.has(reminderKey(d))) return false;
    const at = dueMoment(d.due, reminderTime).getTime();
    return at <= now.getTime();
  });
}
