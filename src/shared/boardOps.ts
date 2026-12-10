/**
 * Pure operations on a Board (usually an Immer draft).
 * Used by the UI and, later, by the Claude connector, so every change goes
 * through the same code and the same undo history.
 */
import { endpointCenter } from './lineGeom';
import { newId } from './ids';
import { nowIso, type Board, type BoardElement, type ElementType, type ElementLocation, type LineContent, type Size } from './model';

export const DEFAULT_SIZES: Partial<Record<ElementType, Size>> = {
  note: { w: 280, h: null },
  todo: { w: 280, h: null },
  column: { w: 300, h: null },
  board: { w: 120, h: null },
  heading: { w: 480, h: null },
  swatch: { w: 160, h: null },
  image: { w: 320, h: null },
  link: { w: 300, h: null },
  line: { w: 0, h: 0 },
  table: { w: 420, h: null },
  sketch: { w: 360, h: 260 },
  document: { w: 240, h: null },
  comment: { w: 220, h: null },
  frame: { w: 720, h: 480 },
  file: { w: 200, h: null },
  folder: { w: 240, h: null }
};

export interface NewElementInput {
  type: ElementType;
  content?: Record<string, unknown>;
  location?: Partial<ElementLocation>;
  size?: Partial<Size>;
  style?: BoardElement['style'];
  id?: string;
}

export function makeElement(board: Board, input: NewElementInput): BoardElement {
  const t = nowIso();
  const size = { ...(DEFAULT_SIZES[input.type] ?? { w: 280, h: null }), ...input.size };
  return {
    id: input.id ?? newId(),
    type: input.type,
    location: { parentId: null, section: 'canvas', x: 0, y: 0, index: 0, ...input.location },
    size,
    zIndex: maxZ(board) + 1,
    style: input.style ?? {},
    locked: false,
    labels: [],
    createdAt: t,
    updatedAt: t,
    content: input.content ?? defaultContent(input.type)
  };
}

export function defaultContent(type: ElementType): Record<string, unknown> {
  switch (type) {
    case 'note': return { html: '' };
    case 'column': return { title: '', collapsed: false };
    case 'heading': return { text: '' };
    case 'todo': return { title: '', items: [] };
    case 'swatch': return { color: '#7c8cff', name: '' };
    case 'image': return { asset: '', caption: '', naturalW: 0, naturalH: 0, crop: null };
    case 'link': return { url: '', title: '', description: '', siteName: '', image: null, fetchedAt: null };
    case 'line':
      return {
        from: { elementId: null, x: 0, y: 0 }, to: { elementId: null, x: 200, y: 0 },
        dash: 'solid', curve: 'straight', arrowStart: false, arrowEnd: true, label: '', color: null, width: 2
      };
    case 'table':
      return {
        rows: [[{ t: '' }, { t: '' }, { t: '' }], [{ t: '' }, { t: '' }, { t: '' }], [{ t: '' }, { t: '' }, { t: '' }]],
        colWidths: [1, 1, 1], header: true
      };
    case 'sketch': return { strokes: [], viewW: 360, viewH: 260 };
    case 'document': return { title: '', html: '' };
    case 'comment': return { text: '', targetId: null, resolved: false };
    case 'frame': return { title: '' };
    case 'file': return { alias: '', path: '', name: '', ext: '', size: null, mtime: null, cover: null, shortcut: null };
    case 'folder': return { alias: '', path: '', name: '', expanded: false, view: 'grid', filter: null, cover: null };
    default: return {};
  }
}

export function maxZ(board: Board): number {
  let z = 0;
  for (const e of Object.values(board.elements)) if (e.zIndex > z) z = e.zIndex;
  return z;
}

/** Children of a column, in order. */
export function columnChildren(board: Board, columnId: string): BoardElement[] {
  return Object.values(board.elements)
    .filter((e) => e.location.section === 'column' && e.location.parentId === columnId)
    .sort((a, b) => a.location.index - b.location.index);
}

export function unsortedItems(board: Board): BoardElement[] {
  return Object.values(board.elements)
    .filter((e) => e.location.section === 'unsorted')
    .sort((a, b) => a.location.index - b.location.index);
}

/** Puts new cards at the top of the Unsorted panel (newest first), keeping the order of the rest. */
export function addToUnsorted(board: Board, elements: BoardElement[]): void {
  const existing = unsortedItems(board);
  elements.forEach((e, i) => {
    e.location = { parentId: null, section: 'unsorted', x: 0, y: 0, index: i };
    board.elements[e.id] = e;
  });
  existing.forEach((e, i) => {
    e.location.index = elements.length + i;
  });
}

export function canvasItems(board: Board): BoardElement[] {
  return Object.values(board.elements).filter((e) => e.location.section === 'canvas');
}

/** Can this element type live inside a column? (Columns can't nest; lines are canvas-only.) */
export function canGoInColumn(type: ElementType): boolean {
  return type !== 'column' && type !== 'line' && type !== 'frame';
}

/** Moves a line by dx/dy: free ends move, attached ends keep following their card. */
/** Puts a comment on the top-right corner of the card it belongs to. */
export function pinComment(comment: BoardElement, target: BoardElement): void {
  if (target.location.section !== 'canvas') return;
  comment.location.x = target.location.x + target.size.w - 18;
  comment.location.y = target.location.y - 18;
}

/** Keeps a line's location/size equal to the box around its two ends (used for culling and fitting). */
export function syncLineBox(e: BoardElement): void {
  const c = e.content as unknown as LineContent;
  e.location.x = Math.min(c.from.x, c.to.x);
  e.location.y = Math.min(c.from.y, c.to.y);
  e.size = { w: Math.abs(c.to.x - c.from.x), h: Math.abs(c.to.y - c.from.y) };
}

export function shiftLine(e: BoardElement, dx: number, dy: number): void {
  const c = e.content as unknown as LineContent;
  for (const end of [c.from, c.to]) {
    end.x += dx;
    end.y += dy;
  }
  e.location.x += dx;
  e.location.y += dy;
}

function touch(e: BoardElement): void {
  e.updatedAt = nowIso();
}

function reindex(list: BoardElement[]): void {
  list.forEach((e, i) => {
    if (e.location.index !== i) e.location.index = i;
  });
}

function reindexColumn(board: Board, columnId: string): void {
  reindex(columnChildren(board, columnId));
}

function reindexUnsorted(board: Board): void {
  reindex(unsortedItems(board));
}

export function addElements(board: Board, elements: BoardElement[]): void {
  for (const e of elements) board.elements[e.id] = e;
  const cols = new Set(elements.filter((e) => e.location.section === 'column').map((e) => e.location.parentId));
  for (const c of cols) if (c) reindexColumn(board, c);
}

export function updateElement(board: Board, id: string, patch: Partial<Omit<BoardElement, 'id'>>): void {
  const e = board.elements[id];
  if (!e) return;
  for (const [k, v] of Object.entries(patch)) {
    if (k === 'content' || k === 'style' || k === 'location' || k === 'size') {
      Object.assign(e[k] as object, v as object);
    } else {
      (e as Record<string, unknown>)[k] = v;
    }
  }
  touch(e);
}

/** Removes elements. Removing a column also removes its children. Returns everything removed. */
export function removeElements(board: Board, ids: string[]): BoardElement[] {
  const removed: BoardElement[] = [];
  const affectedCols = new Set<string>();
  const queue = [...ids];
  const seen = new Set<string>();
  while (queue.length) {
    const id = queue.shift()!;
    if (seen.has(id)) continue;
    seen.add(id);
    const e = board.elements[id];
    if (!e) continue;
    if (e.type === 'column') for (const c of columnChildren(board, id)) queue.push(c.id);
    if (e.location.section === 'column' && e.location.parentId) affectedCols.add(e.location.parentId);
    removed.push(JSON.parse(JSON.stringify(e)) as BoardElement);
    delete board.elements[id];
  }
  for (const c of affectedCols) if (board.elements[c]) reindexColumn(board, c);
  reindexUnsorted(board);
  // lines attached to removed cards stay, now ending where the card was; comments on them go too
  for (const e of Object.values(board.elements)) {
    if (e.type === 'line') {
      const c = e.content as unknown as LineContent;
      for (const end of [c.from, c.to]) {
        if (!end.elementId || !seen.has(end.elementId)) continue;
        const gone = removed.find((r) => r.id === end.elementId);
        if (gone && gone.location.section === 'canvas') Object.assign(end, endpointCenter(gone));
        end.elementId = null;
      }
    } else if (e.type === 'comment' && typeof e.content.targetId === 'string' && seen.has(e.content.targetId)) {
      removed.push(JSON.parse(JSON.stringify(e)) as BoardElement);
      delete board.elements[e.id];
    }
  }
  return removed;
}

export type MoveTarget =
  | { section: 'canvas'; positions: Record<string, { x: number; y: number }> }
  | { section: 'column'; columnId: string; index: number }
  | { section: 'unsorted'; index: number };

/**
 * Moves elements between canvas, columns and the unsorted tray.
 * Moved canvas items come to the front.
 */
export function moveElements(board: Board, ids: string[], target: MoveTarget): void {
  const items = ids.map((id) => board.elements[id]).filter((e): e is BoardElement => !!e);
  const prevCols = new Set<string>();
  for (const e of items) if (e.location.section === 'column' && e.location.parentId) prevCols.add(e.location.parentId);

  if (target.section === 'canvas') {
    let z = maxZ(board);
    for (const e of items) {
      const p = target.positions[e.id];
      if (!p) continue;
      if (e.type === 'line') {
        shiftLine(e, p.x - e.location.x, p.y - e.location.y);
        touch(e);
        continue;
      }
      e.location = { parentId: null, section: 'canvas', x: p.x, y: p.y, index: 0 };
      // frames stay behind the cards they hold
      if (e.type !== 'frame') e.zIndex = ++z;
      touch(e);
    }
    // remember where attached line ends are, in case their card is later removed
    const moved = new Set(Object.keys(target.positions));
    // comments stay pinned to their card; a comment dragged away on its own lets go
    for (const cm of Object.values(board.elements)) {
      if (cm.type !== 'comment' || cm.location.section !== 'canvas') continue;
      const tid = typeof cm.content.targetId === 'string' ? cm.content.targetId : null;
      if (!tid) continue;
      const t = board.elements[tid];
      if (moved.has(cm.id) && !moved.has(tid)) cm.content.targetId = null;
      else if (t && moved.has(tid)) pinComment(cm, t);
    }
    for (const l of Object.values(board.elements)) {
      if (l.type !== 'line') continue;
      const c = l.content as unknown as LineContent;
      for (const end of [c.from, c.to]) {
        const card = end.elementId && moved.has(end.elementId) ? board.elements[end.elementId] : undefined;
        if (card && card.location.section === 'canvas') Object.assign(end, endpointCenter(card));
      }
    }
  } else if (target.section === 'column') {
    const col = board.elements[target.columnId];
    if (!col || col.type !== 'column') return;
    const movable = items.filter((e) => canGoInColumn(e.type) && e.id !== target.columnId);
    const movingIds = new Set(movable.map((e) => e.id));
    const others = columnChildren(board, target.columnId).filter((e) => !movingIds.has(e.id));
    const at = Math.max(0, Math.min(target.index, others.length));
    const ordered = [...others.slice(0, at), ...movable, ...others.slice(at)];
    for (const e of movable) {
      e.location = { parentId: target.columnId, section: 'column', x: 0, y: 0, index: 0 };
      touch(e);
    }
    reindex(ordered);
  } else {
    const movable = items.filter((e) => e.type !== 'line');
    const movingIds = new Set(movable.map((e) => e.id));
    // a column moved to the tray takes its children with it (they stay inside it)
    const others = unsortedItems(board).filter((e) => !movingIds.has(e.id));
    const at = Math.max(0, Math.min(target.index, others.length));
    const ordered = [...others.slice(0, at), ...movable, ...others.slice(at)];
    for (const e of movable) {
      e.location = { parentId: null, section: 'unsorted', x: 0, y: 0, index: 0 };
      touch(e);
    }
    reindex(ordered);
  }
  for (const c of prevCols) if (board.elements[c]) reindexColumn(board, c);
  if (target.section !== 'unsorted') reindexUnsorted(board);
}

/**
 * Deep-copies elements (and the children of copied columns) with fresh ids.
 * Positions are shifted by `offset` for canvas items.
 */
export function cloneElements(
  source: BoardElement[],
  allSourceElements: Record<string, BoardElement>,
  offset: { x: number; y: number }
): BoardElement[] {
  const idMap = new Map<string, string>();
  const list: BoardElement[] = [];
  const add = (e: BoardElement) => {
    if (idMap.has(e.id)) return;
    idMap.set(e.id, newId());
    list.push(e);
    if (e.type === 'column') {
      Object.values(allSourceElements)
        .filter((c) => c.location.section === 'column' && c.location.parentId === e.id)
        .forEach(add);
    }
  };
  source.forEach(add);
  const t = nowIso();
  return list.map((e) => {
    const copy = JSON.parse(JSON.stringify(e)) as BoardElement;
    copy.id = idMap.get(e.id)!;
    copy.createdAt = t;
    copy.updatedAt = t;
    if (copy.location.section === 'column' && copy.location.parentId) {
      const newParent = idMap.get(copy.location.parentId);
      if (newParent) copy.location.parentId = newParent;
      else copy.location = { ...copy.location, section: 'canvas', parentId: null, x: offset.x, y: offset.y };
    } else if (copy.location.section === 'canvas') {
      copy.location.x += offset.x;
      copy.location.y += offset.y;
    }
    if (copy.type === 'line') {
      const c = copy.content as unknown as LineContent;
      for (const end of [c.from, c.to]) {
        end.x += offset.x;
        end.y += offset.y;
        // stay attached to copied cards; let go of cards that were not copied
        if (end.elementId) end.elementId = idMap.get(end.elementId) ?? null;
      }
    }
    if (copy.type === 'comment' && typeof copy.content.targetId === 'string') {
      copy.content.targetId = idMap.get(copy.content.targetId) ?? copy.content.targetId;
    }
    return copy;
  });
}

export function snap(v: number, grid: number, on: boolean): number {
  return on ? Math.round(v / grid) * grid : Math.round(v);
}

export interface Rect { x: number; y: number; w: number; h: number }

/**
 * Finds the free spot nearest to `start` where a w×h card doesn't overlap any canvas card.
 * `heightOf` gives the real (measured) height of auto-height cards.
 */
export function findFreeSpot(
  board: Board, w: number, h: number, start: { x: number; y: number },
  heightOf: (id: string) => number, step = 40, gap = 20
): { x: number; y: number } {
  const rects: Rect[] = canvasItems(board).map((e) => ({ x: e.location.x, y: e.location.y, w: e.size.w, h: e.size.h ?? heightOf(e.id) }));
  const free = (x: number, y: number) =>
    rects.every((r) => x + w + gap <= r.x || x >= r.x + r.w + gap || y + h + gap <= r.y || y >= r.y + r.h + gap);
  if (free(start.x, start.y)) return start;
  for (let ring = 1; ring <= 40; ring++) {
    let best: { x: number; y: number; d: number } | null = null;
    for (let i = -ring; i <= ring; i++) {
      for (const [dx, dy] of [[i, -ring], [i, ring], [-ring, i], [ring, i]] as const) {
        const x = start.x + dx * step;
        const y = start.y + dy * step;
        if (!free(x, y)) continue;
        const d = Math.hypot(dx * 1.4, dy); // prefer placing to the side over below
        if (!best || d < best.d) best = { x, y, d };
      }
    }
    if (best) return { x: best.x, y: best.y };
  }
  return start;
}
