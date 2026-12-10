/**
 * High-level user actions. Every board change goes through `command`, so it is undoable.
 */
import {
  addElements, cloneElements, columnChildren, DEFAULT_SIZES, findFreeSpot, makeElement, moveElements, removeElements, snap, updateElement
} from '@shared/boardOps';
import type { BoardElement, ElementType, LineContent } from '@shared/model';
import { command, getBoard, useBoardStore } from './store/boardStore';
import { ui, viewports } from './store/uiStore';
import { elementHeight, setViewport, worldCenter, zoomToFit } from './canvas/viewport';
import { htmlToText } from './lib/sanitize';
import { addLine } from './canvas/Lines';
import { addLinkCard, dropFiles, insertImagesFromPicker, isLinkText, normalizeUrl, pasteImageFiles, promptForLink } from './media';
import { addPaths, addPathsFromText, pickAndAddFiles, pickAndAddFolder } from './files/addFiles';
import { textToHtml } from './lib/markdown';

const grid = () => ({ size: ui().gridSize, on: ui().snapToGrid });

export async function createElementAt(
  type: ElementType,
  at: { x: number; y: number },
  opts: { edit?: boolean; content?: Record<string, unknown>; center?: boolean } = {}
): Promise<string | null> {
  const board = getBoard();
  if (!board) return null;
  if (type === 'image' && !opts.content?.asset) {
    await insertImagesFromPicker(at);
    return null;
  }
  if (type === 'link' && !opts.content?.url) {
    promptForLink(at);
    return null;
  }
  if (type === 'file' && !opts.content?.path) {
    await pickAndAddFiles(at);
    return null;
  }
  if (type === 'folder' && !opts.content?.path) {
    await pickAndAddFolder(at);
    return null;
  }
  if (type === 'line' && !opts.content?.from) {
    const y = at.y + 40;
    const content: LineContent = {
      from: { elementId: null, x: Math.round(at.x), y: Math.round(y) },
      to: { elementId: null, x: Math.round(at.x + 240), y: Math.round(y) },
      dash: 'solid', curve: 'straight', arrowStart: false, arrowEnd: true, label: '', color: null, width: 2
    };
    return addLine(board, content);
  }
  let content = opts.content;
  if (type === 'board' && !content?.boardId) {
    const child = await window.mosaic.workspace.createBoard('New board', board.id);
    useBoardStore.getState().setSummary({
      id: child.id, title: child.title, icon: child.icon, parentId: child.parentId, updatedAt: child.updatedAt
    });
    content = { boardId: child.id, color: null };
  }
  const g = grid();
  const el = makeElement(board, { type, content, location: { x: 0, y: 0 } });
  const x = opts.center ? at.x - el.size.w / 2 : at.x;
  const y = opts.center ? at.y - 40 : at.y;
  el.location.x = snap(x, g.size, g.on);
  el.location.y = snap(y, g.size, g.on);
  command(`Add ${type}`, (b) => addElements(b, [el]));
  ui().select([el.id]);
  if (opts.edit) ui().setEditing(el.id);
  return el.id;
}

const NEW_HEIGHTS: Partial<Record<ElementType, number>> = { note: 90, column: 180, board: 160, todo: 110, heading: 56 };
/** Types that open straight into typing when added. */
export const EDIT_ON_CREATE = new Set<ElementType>(['note', 'column', 'todo', 'heading', 'table', 'comment', 'swatch']);

/** Toolbar click: place at the free spot nearest the middle of the screen. */
export function placeAtCenter(type: ElementType): Promise<string | null> {
  const board = getBoard();
  const c = worldCenter();
  const w = DEFAULT_SIZES[type]?.w ?? 280;
  const h = NEW_HEIGHTS[type] ?? 120;
  const g = grid();
  const start = { x: snap(c.x - w / 2, g.size, true), y: snap(c.y - h / 2, g.size, true) };
  const spot = board ? findFreeSpot(board, w, h, start, elementHeight, g.size * 2) : start;
  return createElementAt(type, spot, { edit: EDIT_ON_CREATE.has(type) });
}

/** Fired after cards land in the trash, so an open trash list can refresh. */
export const TRASH_CHANGED = 'mosaic:trash-changed';

/** Delete = move to the app trash (restorable). */
export async function deleteSelection(): Promise<void> {
  const board = getBoard();
  const ids = ui().selection.filter((id) => board?.elements[id] && !board.elements[id]!.locked);
  if (!board || !ids.length) return;
  let removed: BoardElement[] = [];
  command(ids.length > 1 ? `Delete ${ids.length} cards` : 'Delete card', (b) => {
    removed = removeElements(b, ids);
  });
  ui().select([]);
  ui().setEditing(null);
  if (removed.length) {
    try {
      await window.mosaic.trash.putElements(board.id, removed);
      window.dispatchEvent(new Event(TRASH_CHANGED));
    } catch (err) {
      window.mosaic.app.log('error', `trash failed: ${String(err)}`);
    }
    ui().showToast(`Moved ${removed.length === 1 ? '1 card' : `${removed.length} cards`} to the trash. Ctrl+Z to undo.`);
  }
}

export function duplicateSelection(): void {
  const board = getBoard();
  if (!board) return;
  const src = ui().selection.map((id) => board.elements[id]).filter((e): e is BoardElement => !!e);
  if (!src.length) return;
  const copies = cloneElements(src, board.elements, { x: grid().size * 2, y: grid().size * 2 });
  insertCopies(copies, 'Duplicate');
}

function insertCopies(copies: BoardElement[], label: string): void {
  command(label, (b) => {
    let z = Object.values(b.elements).reduce((m, e) => Math.max(m, e.zIndex), 0);
    for (const c of copies) c.zIndex = ++z;
    // copies that sit in a column keep their place after the original
    addElements(b, copies);
  });
  const topLevel = copies.filter((c) => !(c.location.section === 'column' && copies.some((p) => p.id === c.location.parentId)));
  ui().select(topLevel.map((c) => c.id));
}

// ---------- clipboard ----------
const MIME = 'web application/x-mosaic+json';
const CUSTOM = 'application/x-mosaic+json';
let memoryClipboard: { text: string; elements: BoardElement[] } | null = null;

function selectedWithChildren(): BoardElement[] {
  const board = getBoard();
  if (!board) return [];
  const out: BoardElement[] = [];
  const seen = new Set<string>();
  for (const id of ui().selection) {
    const e = board.elements[id];
    if (!e || seen.has(id)) continue;
    seen.add(id);
    out.push(e);
    if (e.type === 'column') for (const c of columnChildren(board, id)) if (!seen.has(c.id)) { seen.add(c.id); out.push(c); }
  }
  return out;
}

function elementText(e: BoardElement): string {
  const c = e.content as Record<string, unknown>;
  if (typeof c.html === 'string') return htmlToText(c.html);
  if (typeof c.title === 'string') return c.title;
  if (typeof c.text === 'string') return c.text;
  return '';
}

export function copySelection(ev?: ClipboardEvent): boolean {
  const els = selectedWithChildren();
  if (!els.length) return false;
  const text = els.map(elementText).filter(Boolean).join('\n\n');
  memoryClipboard = { text, elements: JSON.parse(JSON.stringify(els)) as BoardElement[] };
  if (ev?.clipboardData) {
    ev.clipboardData.setData('text/plain', text);
    try {
      ev.clipboardData.setData(CUSTOM, JSON.stringify(els));
    } catch {
      // custom types may be unsupported; memory clipboard still works
    }
    ev.preventDefault();
  } else {
    void navigator.clipboard.writeText(text).catch(() => undefined);
  }
  return true;
}

export async function cutSelection(ev?: ClipboardEvent): Promise<void> {
  if (copySelection(ev)) await deleteSelection();
}

let pasteCount = 0;
export function pasteFromEvent(ev: ClipboardEvent, at?: { x: number; y: number }): void {
  const data = ev.clipboardData;
  if (!data) return;
  let els: BoardElement[] | null = null;
  const custom = data.getData(CUSTOM) || data.getData(MIME);
  const text = data.getData('text/plain');
  if (custom) {
    try {
      els = JSON.parse(custom) as BoardElement[];
    } catch {
      els = null;
    }
  } else if (memoryClipboard && text === memoryClipboard.text && text !== '') {
    els = memoryClipboard.elements;
  }
  ev.preventDefault();
  const target = at ?? worldCenter();
  if (els?.length) {
    pasteElements(els, target);
    return;
  }
  const files = Array.from(data.files ?? []);
  // files copied in Explorer arrive with their paths
  if (files.length && !text.trim() && files.some((f) => window.mosaic.files.pathFor(f))) {
    void dropFiles(files, target);
    return;
  }
  if (files.some((f) => f.type.startsWith('image/')) && !text.trim()) {
    void pasteImageFiles(files, target);
    return;
  }
  if (text.trim()) {
    const url = isLinkText(text) ? normalizeUrl(text) : null;
    if (url) {
      addLinkCard(url, target, true);
      return;
    }
    if (addPathsFromText(text, target)) return;
    void createElementAt('note', target, { content: { html: textToHtml(text) }, center: true });
  } else if (files.length) {
    void pasteImageFiles(files, target);
  } else {
    void pasteCopiedFiles(target);
  }
}

/** Files copied in Explorer that the paste event didn't carry. */
async function pasteCopiedFiles(at: { x: number; y: number }): Promise<boolean> {
  const paths = await window.mosaic.files.clipboardPaths().catch(() => []);
  if (!paths.length) return false;
  await addPaths(paths, at);
  return true;
}

function pasteElements(els: BoardElement[], at: { x: number; y: number }): void {
  if (!getBoard()) return;
  const byId = new Map(els.map((e) => [e.id, e]));
  // roots = everything except children of a column that is also being pasted
  const roots = els.filter((e) => !(e.location.section === 'column' && e.location.parentId && byId.has(e.location.parentId)));
  const pos = roots.map((e, i) => (e.location.section === 'canvas' ? { x: e.location.x, y: e.location.y } : { x: i * 24, y: i * 24 }));
  const minX = Math.min(...pos.map((p) => p.x));
  const minY = Math.min(...pos.map((p) => p.y));
  const normalized = roots.map((e, i) => ({
    ...e,
    location: { ...e.location, section: 'canvas' as const, parentId: null, x: pos[i]!.x - minX, y: pos[i]!.y - minY }
  }));
  const all = Object.fromEntries([...els, ...normalized].map((e) => [e.id, e]));
  const shift = (pasteCount++ % 5) * 20;
  const g = grid();
  const copies = cloneElements(normalized, all, { x: snap(at.x + shift, g.size, g.on), y: snap(at.y + shift, g.size, g.on) });
  // nested board cards pasted elsewhere keep pointing at the same board
  insertCopies(copies, 'Paste');
}

// ---------- editing helpers ----------
export function nudgeSelection(dx: number, dy: number): void {
  const board = getBoard();
  if (!board) return;
  const ids = ui().selection.filter((id) => board.elements[id]?.location.section === 'canvas' && !board.elements[id]?.locked);
  if (!ids.length) return;
  command('Move', (b) => {
    for (const id of ids) {
      const e = b.elements[id]!;
      updateElement(b, id, { location: { ...e.location, x: e.location.x + dx, y: e.location.y + dy } });
    }
  }, { coalesceKey: `nudge:${ids.join(',')}` });
}

export function selectAll(): void {
  const board = getBoard();
  if (!board) return;
  ui().select(Object.values(board.elements).filter((e) => e.location.section === 'canvas').map((e) => e.id));
}

export function moveSelectionToUnsorted(): void {
  const ids = ui().selection;
  if (!ids.length) return;
  command('Move to Unsorted', (b) => moveElements(b, ids, { section: 'unsorted', index: 0 }));
  ui().select([]);
}

// ---------- navigation ----------
export async function openBoard(id: string, opts: { push?: boolean } = {}): Promise<void> {
  const st = useBoardStore.getState();
  const current = st.board;
  if (current?.id === id) return;
  if (!st.summaries[id]) {
    await st.refreshSummaries();
    if (!useBoardStore.getState().summaries[id]) {
      ui().showToast('That board could not be found (it may be in the trash).');
      return;
    }
  }
  if (current && opts.push !== false) ui().set({ back: [...ui().back, current.id], forward: [] });
  ui().set({ selection: [], editingId: null });
  await st.open(id);
  const vp = viewports.get(id);
  if (vp) setViewport(vp);
  else requestAnimationFrame(() => zoomToFit());
}

export async function goBack(): Promise<void> {
  const back = ui().back;
  const prev = back[back.length - 1];
  const cur = getBoard();
  if (!prev || !cur) return;
  ui().set({ back: back.slice(0, -1), forward: [...ui().forward, cur.id] });
  await openBoard(prev, { push: false });
}

export async function goForward(): Promise<void> {
  const fwd = ui().forward;
  const next = fwd[fwd.length - 1];
  const cur = getBoard();
  if (!next || !cur) return;
  ui().set({ forward: fwd.slice(0, -1), back: [...ui().back, cur.id] });
  await openBoard(next, { push: false });
}

export async function renameBoard(id: string, title: string): Promise<void> {
  const clean = title.trim() || 'Untitled board';
  const s = await window.mosaic.workspace.renameBoard(id, clean);
  useBoardStore.getState().setSummary(s);
  const b = getBoard();
  if (b?.id === id) useBoardStore.setState({ board: { ...b, title: clean } });
}

// ---------- trash ----------
export async function restoreTrashEntry(entryId: string): Promise<void> {
  const entry = await window.mosaic.trash.take(entryId);
  const board = getBoard();
  if (board && board.id === entry.boardId) {
    const existing = new Set(Object.keys(board.elements));
    const fresh = entry.elements.filter((e) => !existing.has(e.id));
    // children whose column didn't come back go to the canvas
    const ids = new Set([...existing, ...fresh.map((e) => e.id)]);
    for (const e of fresh) {
      if (e.location.section === 'column' && (!e.location.parentId || !ids.has(e.location.parentId))) {
        e.location = { ...e.location, section: 'canvas', parentId: null };
      }
    }
    command('Restore from trash', (b) => addElements(b, fresh));
    ui().select(fresh.filter((e) => e.location.section !== 'column').map((e) => e.id));
    ui().showToast('Restored.');
  } else {
    await window.mosaic.trash.restoreToClosedBoard(entry.boardId, entry.elements);
    ui().showToast(`Restored to “${entry.boardTitle || 'its board'}”.`);
  }
}

// ---------- card styling, labels, lock, layering, arrange ----------
import { align as alignOp, bringToFront as frontOp, distribute as distOp, sendToBack as backOp, type Align } from '@shared/arrange';

const selectedIds = () => ui().selection.filter((id) => getBoard()?.elements[id]);

export function setColor(color: string | null): void {
  const ids = selectedIds();
  if (!ids.length) return;
  command(color ? 'Colour card' : 'Remove colour', (b) => {
    for (const id of ids) updateElement(b, id, { style: { color } });
  });
}

export function toggleLabel(label: string): void {
  const ids = selectedIds();
  const board = getBoard();
  if (!ids.length || !board) return;
  const all = ids.every((id) => board.elements[id]!.labels.includes(label));
  command(all ? `Remove label “${label}”` : `Add label “${label}”`, (b) => {
    for (const id of ids) {
      const e = b.elements[id]!;
      const has = e.labels.includes(label);
      if (all && has) e.labels = e.labels.filter((l) => l !== label);
      if (!all && !has) e.labels = [...e.labels, label];
    }
  });
}

export function toggleLock(): void {
  const ids = selectedIds();
  const board = getBoard();
  if (!ids.length || !board) return;
  const lock = !ids.every((id) => board.elements[id]!.locked);
  command(lock ? 'Lock' : 'Unlock', (b) => {
    for (const id of ids) b.elements[id]!.locked = lock;
  });
}

export const bringSelectionToFront = () => command('Bring to front', (b) => frontOp(b, selectedIds()));
export const sendSelectionToBack = () => command('Send to back', (b) => backOp(b, selectedIds()));
export const alignSelection = (how: Align) => command('Align', (b) => alignOp(b, selectedIds(), how, elementHeight));
export const distributeSelection = (axis: 'h' | 'v') => command('Distribute', (b) => distOp(b, selectedIds(), axis, elementHeight));

/** Copy/paste from the right-click menu (no keyboard event to carry the data). */
export async function pasteFromMenu(at: { x: number; y: number }): Promise<void> {
  if (await pasteCopiedFiles(at)) return;
  // pictures on the clipboard (screenshots, "Copy image")
  try {
    const items = await navigator.clipboard.read();
    const files: File[] = [];
    for (const it of items) {
      const type = it.types.find((t) => t.startsWith('image/'));
      if (type) files.push(new File([await it.getType(type)], 'pasted', { type }));
    }
    if (files.length && (await pasteImageFiles(files, at))) return;
  } catch {
    // clipboard had no pictures, or reading it was not allowed
  }
  const text = await navigator.clipboard.readText().catch(() => '');
  if (memoryClipboard && text === memoryClipboard.text) {
    pasteElements(memoryClipboard.elements, at);
    return;
  }
  const dt = new DataTransfer();
  dt.setData('text/plain', text);
  pasteFromEvent(new ClipboardEvent('paste', { clipboardData: dt }), at);
}
