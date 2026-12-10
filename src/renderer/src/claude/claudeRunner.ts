/**
 * The changes Claude asks for, carried out by the window: every change goes through
 * the same undo history as the user's own (`editAny`), tagged with the call's id so "Undo Claude's last
 * action" can take the whole call back. The board on screen updates live; new cards flash briefly.
 */
import type { Draft } from 'immer';
import type { WindowToolResult, CardSpec, BoardStructure, ColumnSpec } from '@shared/claudeTools';
import { addElements, canGoInColumn, columnChildren, findFreeSpot, makeElement, maxZ, moveElements, snap, unsortedItems, updateElement, canvasItems, type MoveTarget } from '@shared/boardOps';
import { layoutCards, type ImportCard } from '@shared/milanote';
import { newId } from '@shared/ids';
import type { Board, BoardElement, LineContent, TodoContent } from '@shared/model';
import { presetLayout, findPlaceholders, STANDARD_VARIABLES, defaultValues, type PresetVariable } from '@shared/presets';
import { sanitizeNoteHtml } from '../lib/sanitize';
import { markdownToHtml } from '../lib/markdown';
import { getBoard, useBoardStore } from '../store/boardStore';
import { ui } from '../store/uiStore';
import { settings } from '../store/settingsStore';
import { openBoard } from '../actions';
import { elementHeight, worldCenter } from '../canvas/viewport';
import { fileContent, folderContent } from '../files/addFiles';
import { normalizeUrl } from '../media';
import { flashCard } from '../search/jump';
import { usePresets } from '../presets/presetActions';
import { layoutSvg, svgToPng } from '../presets/PresetPanels';

type Args = Record<string, unknown>;
type Target = 'canvas' | 'column' | 'unsorted';

const GAP = 20;
const CLAUDE = 'Claude';

class ToolError extends Error {}

const store = () => useBoardStore.getState();
const title = (id: string) => store().summaries[id]?.title ?? 'a board';
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

async function loadBoard(id: string): Promise<Board> {
  const open = getBoard();
  if (open?.id === id) return open;
  if (!store().summaries[id]) {
    await store().refreshSummaries();
    if (!store().summaries[id]) throw new ToolError(`There is no board with the id “${id}”. Use list_boards to find it.`);
  }
  return window.mosaic.workspace.loadBoard(id);
}

/** The board a card is on: the given one, the open one, or found among the saved boards. */
async function boardOfCard(cardId: string, given?: unknown): Promise<Board> {
  if (typeof given === 'string') {
    const b = await loadBoard(given);
    if (!b.elements[cardId]) throw new ToolError(`There is no card “${cardId}” on the board “${b.title}”.`);
    return b;
  }
  const open = getBoard();
  if (open?.elements[cardId]) return open;
  const id = await window.mosaic.claude.findCard(cardId);
  if (!id) throw new ToolError(`There is no card with the id “${cardId}”. Use get_board to see the card ids.`);
  return loadBoard(id);
}

function edit(boardId: string, label: string, tag: string, recipe: (b: Draft<Board>) => void): Promise<boolean> {
  return store().editAny(boardId, `${CLAUDE}: ${label}`, recipe, { origin: 'claude', tag });
}

/** Flash the new cards if their board is on screen; otherwise offer to open it. */
function show(boardId: string, ids: string[], what: string): void {
  if (getBoard()?.id === boardId) {
    requestAnimationFrame(() => requestAnimationFrame(() => ids.forEach(flashCard)));
  } else {
    ui().showToast(`Claude ${what} on “${title(boardId)}”.`, { label: 'Open', run: () => void openBoard(boardId) });
  }
}

// ------------------------------------------------------------------ cards from specs

function noteHtml(text: string | undefined): string {
  const t = (text ?? '').trim();
  return t ? sanitizeNoteHtml(markdownToHtml(t)) : '';
}

function todoItems(items: CardSpec['items']): TodoContent['items'] {
  return (items ?? []).map((i) => (typeof i === 'string' ? { id: newId(), text: i, done: false, due: null } : { id: newId(), text: i.text, done: !!i.done, due: i.due ?? null }));
}

async function cardFromSpec(board: Board, spec: CardSpec): Promise<BoardElement> {
  let el: BoardElement;
  switch (spec.type) {
    case 'note':
      el = makeElement(board, { type: 'note', content: { html: noteHtml(spec.text) } });
      break;
    case 'heading':
      el = makeElement(board, { type: 'heading', content: { text: (spec.text ?? spec.title ?? '').slice(0, 500) } });
      break;
    case 'todo':
      el = makeElement(board, { type: 'todo', content: { title: spec.title ?? '', items: todoItems(spec.items) } });
      break;
    case 'link': {
      const url = normalizeUrl(spec.url ?? '');
      if (!url) throw new ToolError(`“${spec.url ?? ''}” isn’t a web address.`);
      const host = new URL(url).hostname.replace(/^www\./, '');
      el = makeElement(board, { type: 'link', content: { url, title: spec.title || host, description: '', siteName: host, image: null, fetchedAt: null } });
      break;
    }
    case 'file':
    case 'folder': {
      if (!spec.path) throw new ToolError('A file or folder card needs a path.');
      const [info] = await window.mosaic.files.info([spec.path]);
      if (!info || info.kind === 'missing') throw new ToolError(`Nothing is at ${spec.path}.`);
      el = info.kind === 'folder'
        ? makeElement(board, { type: 'folder', content: folderContent(info) as unknown as Record<string, unknown> })
        : makeElement(board, { type: 'file', content: fileContent(info, null) as unknown as Record<string, unknown> });
      break;
    }
    case 'swatch':
      el = makeElement(board, { type: 'swatch', content: { color: (spec.hex ?? '#7c8cff').toLowerCase(), name: spec.title ?? '' } });
      break;
    case 'table': {
      const rows = spec.rows?.length ? spec.rows : [['', ''], ['', '']];
      const cols = Math.max(1, ...rows.map((r) => r.length));
      el = makeElement(board, {
        type: 'table',
        content: { rows: rows.map((r) => Array.from({ length: cols }, (_, i) => ({ t: r[i] ?? '' }))), colWidths: Array<number>(cols).fill(1), header: true },
        size: { w: Math.min(900, Math.max(240, 140 * cols)) }
      });
      break;
    }
    case 'document':
      el = makeElement(board, { type: 'document', content: { title: spec.title ?? '', html: noteHtml(spec.text) } });
      break;
  }
  if (spec.color) el.style = { ...el.style, color: spec.color };
  if (spec.due) el.due = { at: spec.due, done: false };
  return el;
}

/** Rough stand-in used only for laying cards out. */
function layoutStandIn(spec: CardSpec): ImportCard {
  const kind = spec.type === 'file' || spec.type === 'folder' ? 'image' : spec.type === 'swatch' ? 'board' : spec.type === 'document' ? 'link' : spec.type;
  return { kind, text: spec.text, items: (spec.items ?? []).map((i) => (typeof i === 'string' ? { text: i, done: false } : { text: i.text, done: !!i.done })), rows: spec.rows };
}

/** A column with its cards; cards a column can't hold go just to its right. */
async function columnFromSpec(board: Board, col: ColumnSpec, at: { x: number; y: number }): Promise<BoardElement[]> {
  const c = makeElement(board, { type: 'column', content: { title: col.title, collapsed: false, ...(col.status ? { status: col.status } : {}) }, location: at });
  if (col.color) c.style = { color: col.color };
  const out = [c];
  let index = 0;
  let besideY = at.y;
  for (const spec of col.cards) {
    const k = await cardFromSpec(board, spec);
    if (canGoInColumn(k.type)) {
      k.location = { ...k.location, section: 'column', parentId: c.id, index: index++ };
    } else {
      k.location = { ...k.location, x: at.x + c.size.w + GAP, y: besideY };
      besideY += 240;
    }
    out.push(k);
  }
  return out;
}

/** Cards (and columns) laid out tidily from `origin`; returns all the new elements. */
async function buildLayout(board: Board, s: BoardStructure, origin: { x: number; y: number }): Promise<{ els: BoardElement[]; top: BoardElement[] }> {
  const stand: ImportCard[] = [
    ...s.cards.map(layoutStandIn),
    ...s.columns.map((c): ImportCard => ({ kind: 'column', children: c.cards.map(layoutStandIn) }))
  ];
  const at = layoutCards(stand);
  const els: BoardElement[] = [];
  const top: BoardElement[] = [];
  const g = 20;
  const place = (p: { x: number; y: number }) => ({ x: snap(origin.x + p.x, g, true), y: snap(origin.y + p.y, g, true) });
  for (const [i, spec] of s.cards.entries()) {
    const el = await cardFromSpec(board, spec);
    el.location = { ...el.location, ...place(at[i]!) };
    els.push(el);
    top.push(el);
  }
  for (const [j, col] of s.columns.entries()) {
    const made = await columnFromSpec(board, col, place(at[s.cards.length + j]!));
    els.push(...made);
    top.push(made[0]!);
  }
  let z = maxZ(board);
  for (const e of els) e.zIndex = ++z;
  return { els, top };
}

/** A free spot for new cards: where Claude said, in view on the open board, or below what's there. */
function startSpot(board: Board, position: unknown, w: number, h: number): { x: number; y: number } {
  if (position && typeof position === 'object') {
    const p = position as { x: number; y: number };
    return { x: snap(p.x, 20, true), y: snap(p.y, 20, true) };
  }
  const items = canvasItems(board);
  let start: { x: number; y: number };
  if (getBoard()?.id === board.id) {
    const c = worldCenter();
    start = { x: c.x - w / 2, y: c.y - h / 2 };
  } else if (items.length) {
    start = { x: Math.min(...items.map((e) => e.location.x)), y: Math.max(...items.map((e) => e.location.y + (e.size.h ?? 200))) + 80 };
  } else {
    start = { x: 0, y: 0 };
  }
  const spot = findFreeSpot(board, w, h, { x: snap(start.x, 20, true), y: snap(start.y, 20, true) }, elementHeight, 40);
  return spot;
}

function findColumn(board: Board, ref: unknown): BoardElement {
  const r = String(ref ?? '').trim();
  if (!r) throw new ToolError('Say which column (its id or title).');
  const cols = Object.values(board.elements).filter((e) => e.type === 'column');
  const hit = cols.find((c) => c.id === r) ?? cols.find((c) => String(c.content.title ?? '').toLowerCase() === r.toLowerCase());
  if (!hit) throw new ToolError(`There is no column “${r}” on “${board.title}”. Columns: ${cols.map((c) => `“${String(c.content.title ?? '') || c.id}”`).join(', ') || 'none'}.`);
  return hit;
}

/** Puts new top-level cards where they were asked to go (canvas spot, column or Unsorted). */
function placeNew(board: Board, els: BoardElement[], target: Target, column: unknown, position: unknown): void {
  if (target === 'column') {
    const col = findColumn(board, column);
    let index = columnChildren(board, col.id).length;
    for (const e of els) {
      if (!canGoInColumn(e.type)) throw new ToolError(`A ${e.type} card can’t go into a column.`);
      e.location = { ...e.location, section: 'column', parentId: col.id, index: index++, x: 0, y: 0 };
    }
    return;
  }
  if (target === 'unsorted') {
    let index = unsortedItems(board).length;
    for (const e of els) e.location = { ...e.location, section: 'unsorted', parentId: null, index: index++, x: 0, y: 0 };
    return;
  }
  // canvas: rows of up to four, from a free spot
  const perRow = Math.min(4, Math.max(1, Math.ceil(Math.sqrt(els.length))));
  const rows: BoardElement[][] = [];
  for (let i = 0; i < els.length; i += perRow) rows.push(els.slice(i, i + perRow));
  const height = (e: BoardElement) => e.size.h ?? (e.type === 'todo' ? 60 + ((e.content.items as unknown[] | undefined)?.length ?? 0) * 26 : 180);
  const w = Math.max(...rows.map((r) => r.reduce((s, e) => s + e.size.w + GAP, -GAP)));
  const h = rows.reduce((s, r) => s + Math.max(...r.map(height)) + GAP, -GAP);
  const at = startSpot(board, position, w, h);
  let y = at.y;
  let z = maxZ(board);
  for (const r of rows) {
    let x = at.x;
    for (const e of r) {
      e.location = { ...e.location, section: 'canvas', parentId: null, x: snap(x, 20, true), y: snap(y, 20, true) };
      e.zIndex = ++z;
      x += e.size.w + GAP;
    }
    y += Math.max(...r.map(height)) + GAP;
  }
}

// ------------------------------------------------------------------ the tools

async function addCards(a: Args, tag: string, specs: CardSpec[], label: string): Promise<WindowToolResult> {
  const board = await loadBoard(String(a.boardId));
  const els: BoardElement[] = [];
  for (const s of specs) els.push(await cardFromSpec(board, s));
  placeNew(board, els, (a.target as Target) ?? 'canvas', a.column, a.position);
  await edit(board.id, label, tag, (b) => addElements(b, els));
  const ids = els.map((e) => e.id);
  show(board.id, ids, `added ${plural(ids.length, 'card')}`);
  for (const e of els) if (e.type === 'link') void fetchPreview(board.id, e.id, tag);
  return { message: `Added ${plural(ids.length, 'card')} to “${board.title}”.`, boardId: board.id, boardTitle: board.title, created: ids, undoable: true };
}

async function fetchPreview(boardId: string, id: string, tag: string): Promise<void> {
  if (!settings().linkPreviews) return;
  const b = await loadBoard(boardId).catch(() => null);
  const url = String(b?.elements[id]?.content.url ?? '');
  if (!url) return;
  try {
    const p = await window.mosaic.links.preview(url);
    await store().editAny(boardId, 'Link preview', (d) => {
      const e = d.elements[id];
      if (e) Object.assign(e.content, { title: p.title || e.content.title, description: p.description, siteName: p.siteName, image: p.image, fetchedAt: p.fetchedAt });
    }, { origin: 'system', tag });
  } catch {
    // no preview: the link card keeps its address as title
  }
}

async function createBoard(a: Args, tag: string): Promise<WindowToolResult> {
  const parentId = typeof a.parent === 'string' ? a.parent : getBoard()?.id ?? store().workspace?.workspace.homeBoardId;
  if (!parentId) throw new ToolError('No board is open to put the new board in; give `parent`.');
  const parent = await loadBoard(parentId);
  const structure = (a.structure as BoardStructure | undefined) ?? { cards: [], columns: [] };
  const created = await window.mosaic.workspace.createBoard(String(a.title).slice(0, 200), parent.id);
  store().setSummary({ id: created.id, title: created.title, icon: created.icon, parentId: created.parentId, updatedAt: created.updatedAt });
  const { els } = await buildLayout(created, structure, { x: 0, y: 0 });
  addElements(created, els);
  created.updatedAt = new Date().toISOString();
  store().setSummary(await window.mosaic.workspace.saveBoard(created));
  // the card for it on the parent board is the undoable part
  const card = makeElement(parent, { type: 'board', content: { boardId: created.id, color: null } });
  placeNew(parent, [card], 'canvas', null, null);
  await edit(parent.id, `Create board “${created.title}”`, tag, (b) => addElements(b, [card]));
  const count = els.filter((e) => e.location.section === 'canvas' || e.location.section === 'column').length;
  if (a.open !== false) {
    await openBoard(created.id);
  } else {
    show(parent.id, [card.id], `created the board “${created.title}”`);
  }
  return {
    message: `Created the board “${created.title}” with ${plural(count, 'card')} inside “${parent.title}”.`,
    boardId: created.id, boardTitle: created.title, parentId: parent.id, boardCardId: card.id, created: [created.id], undoable: true
  };
}

async function updateCard(a: Args, tag: string): Promise<WindowToolResult> {
  const id = String(a.id);
  const board = await boardOfCard(id, a.boardId);
  const el = board.elements[id]!;
  const ch = a.changes as Record<string, unknown>;
  const problems: string[] = [];
  if (ch.status !== undefined && el.type !== 'column') problems.push('status is only for columns');
  if (ch.url !== undefined && el.type !== 'link') problems.push('url is only for link cards');
  if (ch.hex !== undefined && el.type !== 'swatch') problems.push('hex is only for swatches');
  const url = ch.url !== undefined ? normalizeUrl(String(ch.url)) : null;
  if (ch.url !== undefined && !url) problems.push(`“${String(ch.url)}” isn’t a web address`);
  if (problems.length) throw new ToolError(`Can’t change that: ${problems.join('; ')}.`);
  await edit(board.id, 'Change card', tag, (b) => {
    const e = b.elements[id];
    if (!e) return;
    const c = e.content as Record<string, unknown>;
    if (ch.text !== undefined) {
      if (e.type === 'note' || e.type === 'document') c.html = noteHtml(String(ch.text));
      else if (e.type === 'heading') c.text = String(ch.text);
      else if (e.type === 'comment') c.text = String(ch.text);
      else if (e.type === 'table') { /* tables change through their rows; ignore */ }
      else c.title = String(ch.text);
    }
    if (ch.title !== undefined) {
      if (e.type === 'swatch') c.name = String(ch.title);
      else if (e.type === 'heading') c.text = String(ch.title);
      else c.title = String(ch.title);
    }
    if (url) c.url = url;
    if (ch.hex !== undefined) c.color = String(ch.hex).toLowerCase();
    if (ch.color !== undefined) e.style = { ...e.style, color: ch.color as string | null };
    if (ch.due !== undefined) {
      if (ch.due === null) delete e.due;
      else e.due = { at: String(ch.due), done: !!(e.due as { done?: boolean } | undefined)?.done };
    }
    if (ch.done !== undefined && e.due) (e.due as { done: boolean }).done = !!ch.done;
    if (ch.status !== undefined) {
      if (ch.status === null) delete c.status;
      else c.status = ch.status;
    }
    if (e.location.section === 'canvas') {
      if (typeof ch.x === 'number') e.location.x = snap(ch.x, 20, true);
      if (typeof ch.y === 'number') e.location.y = snap(ch.y, 20, true);
    }
    if (typeof ch.w === 'number') e.size.w = Math.round(ch.w);
    e.updatedAt = new Date().toISOString();
  });
  show(board.id, [id], 'changed a card');
  return { message: `Changed the ${el.type} card on “${board.title}”.`, boardId: board.id, boardTitle: board.title, undoable: true };
}

async function moveCards(a: Args, tag: string): Promise<WindowToolResult> {
  const ids = a.ids as string[];
  const board = await boardOfCard(ids[0]!, a.boardId);
  const missing = ids.filter((i) => !board.elements[i]);
  if (missing.length) throw new ToolError(`These cards aren’t on “${board.title}”: ${missing.join(', ')}.`);
  const target = (a.target as Target) ?? 'canvas';
  let mt: MoveTarget;
  if (target === 'column') {
    const col = findColumn(board, a.column);
    const bad = ids.find((i) => !canGoInColumn(board.elements[i]!.type) || i === col.id);
    if (bad) throw new ToolError(`The ${board.elements[bad]!.type} card “${bad}” can’t go into a column.`);
    mt = { section: 'column', columnId: col.id, index: columnChildren(board, col.id).length };
  } else if (target === 'unsorted') {
    mt = { section: 'unsorted', index: unsortedItems(board).length };
  } else {
    const copies = ids.map((i) => ({ ...board.elements[i]!, location: { ...board.elements[i]!.location } }));
    placeNew({ ...board, elements: Object.fromEntries(Object.entries(board.elements).filter(([k]) => !ids.includes(k))) }, copies, 'canvas', null, a.position);
    mt = { section: 'canvas', positions: Object.fromEntries(copies.map((c) => [c.id, { x: c.location.x, y: c.location.y }])) };
  }
  await edit(board.id, `Move ${plural(ids.length, 'card')}`, tag, (b) => moveElements(b, ids, mt));
  show(board.id, ids, `moved ${plural(ids.length, 'card')}`);
  return { message: `Moved ${plural(ids.length, 'card')} on “${board.title}” to the ${target === 'column' ? 'column' : target}.`, boardId: board.id, boardTitle: board.title, undoable: true };
}

async function setTodoDone(a: Args, tag: string): Promise<WindowToolResult> {
  const id = String(a.id);
  const board = await boardOfCard(id, a.boardId);
  const el = board.elements[id]!;
  if (el.type !== 'todo') throw new ToolError(`“${id}” is a ${el.type} card, not a todo list.`);
  const items = (el.content as unknown as TodoContent).items;
  const idx = typeof a.item === 'number' ? a.item : items.findIndex((i) => i.text.trim().toLowerCase() === String(a.item).trim().toLowerCase());
  const item = items[idx];
  if (!item) throw new ToolError(`That todo list has no item ${typeof a.item === 'number' ? `number ${a.item}` : `“${String(a.item)}”`} (it has ${items.length}).`);
  await edit(board.id, a.done ? 'Tick item' : 'Untick item', tag, (b) => {
    const t = b.elements[id]?.content as unknown as TodoContent | undefined;
    const it = t?.items.find((x) => x.id === item.id);
    if (it) it.done = !!a.done;
  });
  show(board.id, [id], a.done ? 'ticked an item' : 'unticked an item');
  return { message: `${a.done ? 'Ticked' : 'Unticked'} “${item.text}” on “${board.title}”.`, boardId: board.id, boardTitle: board.title, undoable: true };
}

async function addLine(a: Args, tag: string): Promise<WindowToolResult> {
  const from = String(a.from);
  const to = String(a.to);
  const board = await boardOfCard(from, a.boardId);
  if (!board.elements[to]) throw new ToolError(`“${to}” isn’t on the same board as “${from}” (“${board.title}”).`);
  if (from === to) throw new ToolError('A line needs two different cards.');
  const A = board.elements[from]!;
  const B = board.elements[to]!;
  if (A.location.section !== 'canvas' || B.location.section !== 'canvas') throw new ToolError('Lines connect cards on the board itself, not inside columns or Unsorted.');
  const content: LineContent = {
    from: { elementId: from, x: A.location.x + A.size.w / 2, y: A.location.y + 40 },
    to: { elementId: to, x: B.location.x + B.size.w / 2, y: B.location.y + 40 },
    dash: 'solid', curve: 'curved', arrowStart: false, arrowEnd: true, label: String(a.label ?? ''), color: null, width: 2
  };
  const line = makeElement(board, { type: 'line', content: content as unknown as Record<string, unknown> });
  line.zIndex = 0;
  await edit(board.id, 'Connect cards', tag, (b) => addElements(b, [line]));
  return { message: `Connected two cards on “${board.title}”.`, boardId: board.id, boardTitle: board.title, created: [line.id], undoable: true };
}

async function setCover(a: Args, tag: string): Promise<WindowToolResult> {
  const id = String(a.elementId);
  const board = await boardOfCard(id, a.boardId);
  const el = board.elements[id]!;
  if (!['file', 'folder', 'board'].includes(el.type)) throw new ToolError(`Covers are for file, folder and board cards (this is a ${el.type} card).`);
  const [res] = await window.mosaic.assets.importImages([String(a.imagePath)]);
  if (!res?.asset) throw new ToolError(`${String(a.imagePath)} couldn’t be used as a picture.`);
  const asset = res.asset;
  await edit(board.id, 'Set cover', tag, (b) => updateElement(b, id, { content: { ...b.elements[id]!.content, cover: { asset, fit: 'cover' } } }));
  show(board.id, [id], 'set a cover');
  return { message: `Set the cover of a ${el.type} card on “${board.title}”.`, boardId: board.id, boardTitle: board.title, undoable: true };
}

async function applyPreset(a: Args, tag: string): Promise<WindowToolResult> {
  await usePresets.getState().refresh();
  const list = usePresets.getState().list;
  const want = String(a.name).trim().toLowerCase();
  const p = list.find((x) => x.manifest.id.toLowerCase() === want) ?? list.find((x) => x.manifest.name.toLowerCase() === want)
    ?? list.find((x) => x.manifest.name.toLowerCase().includes(want));
  if (!p) throw new ToolError(`There is no preset called “${String(a.name)}”. Presets: ${list.map((x) => `“${x.manifest.name}”`).join(', ')}.`);
  const board = await loadBoard(String(a.boardId));
  const given = (a.variables as Record<string, string>) ?? {};
  const values: Record<string, string> = { ...defaultValues(p.variables) };
  for (const [k, v] of Object.entries(given)) values[k] = v;
  const missing = p.variables.filter((v) => !values[v.key]?.trim()).map((v) => v.key);
  if (missing.length) throw new ToolError(`This preset needs: ${missing.join(', ')}.`);
  const mode = (a.mode as 'cards' | 'board' | undefined) ?? p.manifest.insertAs;
  const res = await window.mosaic.presets.insert(p.manifest.id, values, mode, board.id);
  for (const s of res.boards) store().setSummary(s);
  // keep the preset's own arrangement, moved to a free spot
  const els = res.elements;
  const top = els.filter((e) => e.location.section === 'canvas');
  const minX = Math.min(0, ...top.map((e) => e.location.x));
  const minY = Math.min(0, ...top.map((e) => e.location.y));
  const w = Math.max(160, ...top.map((e) => e.location.x - minX + e.size.w));
  const h = Math.max(160, ...top.map((e) => e.location.y - minY + (e.size.h ?? 200)));
  const at = startSpot(board, null, w, h);
  const base = maxZ(board);
  for (const e of els) {
    e.zIndex += base;
    if (e.location.section === 'canvas') e.location = { ...e.location, x: at.x + e.location.x - minX, y: at.y + e.location.y - minY };
  }
  await edit(board.id, `Insert “${p.manifest.name}”`, tag, (b) => addElements(b, els));
  show(board.id, top.map((e) => e.id), `added the preset “${p.manifest.name}”`);
  return {
    message: `Added the preset “${p.manifest.name}” to “${board.title}”${mode === 'board' ? ' as a new board' : ''}.`,
    boardId: board.id, boardTitle: board.title, created: top.map((e) => e.id), undoable: true,
    presetId: p.manifest.id, values
  };
}

async function saveAsPreset(a: Args): Promise<WindowToolResult> {
  const board = await loadBoard(String(a.boardId));
  const elements = Object.values(board.elements);
  if (!elements.length) throw new ToolError(`“${board.title}” is empty.`);
  const keys = findPlaceholders({ title: board.title, elements, boards: [], scaffold: [] });
  const variables: PresetVariable[] = keys.map((k) => ({ key: k, label: STANDARD_VARIABLES[k] || k.replace(/_/g, ' '), default: '' }));
  const preview = await svgToPng(layoutSvg(presetLayout(elements), 480, 300), 480, 300);
  const saved = await window.mosaic.presets.save({
    name: String(a.name), description: String(a.description ?? ''), author: settings().authorName, insertAs: 'board',
    variables, scaffold: [], title: board.title, elements, preview
  });
  await usePresets.getState().refresh();
  ui().showToast(`Claude saved “${board.title}” as the preset “${saved.manifest.name}”.`);
  return { message: `Saved “${board.title}” as the preset “${saved.manifest.name}” (id ${saved.manifest.id}).`, boardId: board.id, boardTitle: board.title, presetId: saved.manifest.id };
}

async function undo(a: Args): Promise<WindowToolResult> {
  const n = await store().undoTagged(String(a.tag));
  if (!n) throw new ToolError('That change can’t be undone any more (Mosaic was restarted, or its undo history was cleared).');
  ui().showToast('Undid Claude’s last change.');
  return { message: `Undone on ${plural(n, 'board')}.` };
}

/** Runs one change Claude asked for. Throws with a message Claude can read when it can't. */
export async function runClaudeTool(tool: string, a: Args, tag: string): Promise<WindowToolResult> {
  switch (tool) {
    case 'flush':
      await store().flush();
      return { message: 'saved' };
    case 'undo': return undo(a);
    case 'open_board': {
      const b = await loadBoard(String(a.id));
      await openBoard(b.id);
      return { message: `Showing “${b.title}”.`, boardId: b.id, boardTitle: b.title };
    }
    case 'create_board': return createBoard(a, tag);
    case 'add_cards': {
      const cards = a.cards as CardSpec[];
      return addCards(a, tag, cards, `Add ${plural(cards.length, 'card')}`);
    }
    case 'add_todo':
      return addCards({ ...a, target: a.column ? 'column' : 'canvas' }, tag, [{ type: 'todo', title: a.title as string | undefined, items: a.items as CardSpec['items'] }], 'Add todo list');
    case 'add_link':
      return addCards(a, tag, [{ type: 'link', url: String(a.url) }], 'Add link');
    case 'add_file_cards': {
      const paths = a.paths as string[];
      return addCards(a, tag, paths.map((p) => ({ type: 'file' as const, path: p })), `Add ${plural(paths.length, 'file')}`);
    }
    case 'update_card': return updateCard(a, tag);
    case 'move_cards': return moveCards(a, tag);
    case 'set_todo_done': return setTodoDone(a, tag);
    case 'add_line': return addLine(a, tag);
    case 'set_cover': return setCover(a, tag);
    case 'apply_preset': return applyPreset(a, tag);
    case 'save_board_as_preset': return saveAsPreset(a);
    default: throw new ToolError(`Mosaic’s window doesn’t know “${tool}”.`);
  }
}

/** Starts listening for Claude's changes; tells Mosaic once the open board is loaded. */
export function installClaudeRunner(): () => void {
  const off = window.mosaic.claude.onRun((tool, args, tag) => runClaudeTool(tool, args, tag));
  const signal = () => {
    if (store().board) window.mosaic.claude.ready();
    else setTimeout(signal, 200);
  };
  signal();
  return off;
}
