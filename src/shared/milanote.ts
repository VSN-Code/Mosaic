/**
 * Reading boards exported from Milanote into a neutral outline that
 * the window then turns into Mosaic boards. Two sources:
 *
 * 1. Milanote's own Markdown export (.md, .txt, or a .zip of them with pictures).
 * 2. The JSON a Milanote connector returns for a board (`get_board`): elements typed CARD, COLUMN,
 *    BOARD, TASK_LIST, LINK, IMAGE, DOCUMENT, TABLE… with positions, text and parents, sub-boards
 *    nested or listed beside it. Field names vary, so every field is looked for under several names
 *    and anything unknown that has text becomes a note — nothing with words in it is dropped.
 *
 * Pure: no DOM, no Node. Text is kept as it came (plain, Markdown or HTML) and marked so the window
 * can clean it with its HTML sanitizer.
 */

export type TextFormat = 'plain' | 'markdown' | 'html';

export interface ImportCard {
  kind: 'note' | 'heading' | 'todo' | 'link' | 'image' | 'document' | 'table' | 'column' | 'board' | 'swatch';
  text?: string;
  format?: TextFormat;
  title?: string;
  url?: string;
  /** Picture already stored in the workspace's assets (from a zip). */
  asset?: string;
  items?: { text: string; done: boolean; due?: string }[];
  rows?: string[][];
  color?: string;
  /** Position and width on the board, when the source has them. */
  x?: number;
  y?: number;
  w?: number;
  /** Cards inside a column. */
  children?: ImportCard[];
  /** The board a board card opens. */
  board?: ImportBoard;
}

export interface ImportBoard {
  title: string;
  cards: ImportCard[];
}

export interface ImportStats {
  boards: number;
  cards: number;
}

export function countImport(b: ImportBoard, seen = new Set<ImportBoard>()): ImportStats {
  if (seen.has(b)) return { boards: 0, cards: 0 };
  seen.add(b);
  const out = { boards: 1, cards: 0 };
  const walk = (cards: ImportCard[]) => {
    for (const c of cards) {
      out.cards++;
      if (c.children) walk(c.children);
      if (c.board) {
        const s = countImport(c.board, seen);
        out.boards += s.boards;
        out.cards += s.cards;
      }
    }
  };
  walk(b.cards);
  return out;
}

// ------------------------------------------------------------------ helpers

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v : undefined);
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(Number(v)) ? Number(v) : undefined);

/** The first value found under any of the paths ("a.b.c"). */
function pick(o: Obj, paths: string[]): unknown {
  for (const p of paths) {
    let cur: unknown = o;
    for (const k of p.split('.')) cur = isObj(cur) ? cur[k] : undefined;
    if (cur !== undefined && cur !== null && cur !== '') return cur;
  }
  return undefined;
}
const pickStr = (o: Obj, paths: string[]) => {
  for (const p of paths) {
    const v = str(pick(o, [p]));
    if (v) return v;
  }
  return undefined;
};
const pickNum = (o: Obj, paths: string[]) => {
  for (const p of paths) {
    const v = num(pick(o, [p]));
    if (v !== undefined) return v;
  }
  return undefined;
};

const HTML_RE = /<\/?(p|br|b|strong|i|em|u|s|ul|ol|li|h[1-6]|a|span|div|blockquote|code|pre)\b[^>]*>/i;
export const textFormat = (t: string): TextFormat =>
  HTML_RE.test(t) ? 'html' : /(^|\n)\s{0,3}(#{1,6}\s|[-*+]\s|\d+\.\s|>\s|- \[[ xX]\]\s)|\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\)/.test(t) ? 'markdown' : 'plain';

const URL_RE = /^(https?:\/\/[^\s<>"]+|www\.[^\s<>"]+\.[^\s<>"]+)$/i;
const cleanUrl = (u: string) => (/^www\./i.test(u) ? `https://${u}` : u);
const isSafeUrl = (u: string) => /^(https?:\/\/|mailto:)/i.test(u);

/** Plain text of a bit of HTML (for titles). */
export const plainOf = (t: string): string =>
  t.replace(/<(br|\/p|\/li|\/h\d|\/div)[^>]*>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\n{3,}/g, '\n\n').trim();

// ------------------------------------------------------------------ the connector's JSON

const MAX_DEPTH = 12;
const MAX_CARDS = 20_000;

interface RawEl {
  id: string;
  type: string;
  raw: Obj;
  parent?: string;
  index?: number;
  x?: number;
  y?: number;
}

function elementList(v: unknown): Obj[] {
  if (Array.isArray(v)) return v.filter(isObj);
  if (isObj(v)) return Object.entries(v).filter(([, e]) => isObj(e)).map(([k, e]) => ({ id: k, ...(e as Obj) }));
  return [];
}

/** Boards found in the JSON: the one asked for, plus any sub-boards included beside or inside it. */
interface RawBoard {
  id?: string;
  title: string;
  elements: Obj[];
}

function boardsIn(root: unknown): RawBoard[] {
  const out: RawBoard[] = [];
  const asBoard = (o: Obj, fallback: string): RawBoard | null => {
    const holder = isObj(o.board) ? (o.board as Obj) : o;
    const els = elementList(pick(o, ['elements', 'board.elements', 'data.elements', 'items', 'cards', 'content.elements']) ?? []);
    if (!els.length && !str(pick(holder, ['title', 'name']))) return null;
    return { id: pickStr(holder, ['id', 'boardId', 'board_id']), title: pickStr(holder, ['title', 'name', 'boardTitle']) ?? fallback, elements: els };
  };
  if (Array.isArray(root)) {
    // a list of boards, or simply the elements of one board
    if (root.some((r) => isObj(r) && (Array.isArray(r.elements) || isObj(r.board)))) {
      root.filter(isObj).forEach((r, i) => {
        const b = asBoard(r, i ? `Board ${i + 1}` : 'Imported from Milanote');
        if (b) out.push(b);
      });
    } else {
      out.push({ title: 'Imported from Milanote', elements: elementList(root) });
    }
    return out;
  }
  if (!isObj(root)) return out;
  // a connector reply may wrap the result: { result: {...} } or { content: [{ text: "{json}" }] }
  const inner = pick(root, ['result', 'data.board']) ;
  if (isObj(inner) && !Array.isArray(root.elements)) return boardsIn(inner);
  const main = asBoard(root, 'Imported from Milanote');
  if (main) out.push(main);
  for (const extra of elementList(pick(root, ['boards', 'subBoards', 'sub_boards', 'children']) ?? [])) {
    const b = asBoard(extra, 'Board');
    if (b) out.push(b);
  }
  return out;
}

function rawEl(o: Obj, i: number): RawEl {
  return {
    id: pickStr(o, ['id', 'elementId', 'element_id', 'uuid']) ?? `#${i}`,
    type: (pickStr(o, ['type', 'elementType', 'element_type', 'kind']) ?? '').toUpperCase().replace(/[\s-]/g, '_'),
    raw: o,
    parent: pickStr(o, ['location.parentId', 'location.parent_id', 'parentId', 'parent_id', 'columnId', 'column_id', 'parent', 'containerId', 'location.columnId']),
    index: pickNum(o, ['location.index', 'location.position.index', 'index', 'position.index', 'order', 'sortIndex']),
    x: pickNum(o, ['location.position.x', 'location.x', 'position.x', 'x', 'left']),
    y: pickNum(o, ['location.position.y', 'location.y', 'position.y', 'y', 'top'])
  };
}

const TEXT_PATHS = ['text', 'content.text', 'html', 'content.html', 'body', 'content.body', 'textContent', 'plainText', 'markdown', 'content', 'value'];
const TITLE_PATHS = ['title', 'name', 'content.title', 'caption', 'content.caption', 'heading', 'label'];

function taskItems(e: RawEl, byParent: Map<string, RawEl[]>): { text: string; done: boolean }[] {
  const listed = elementList(pick(e.raw, ['tasks', 'items', 'content.tasks', 'content.items', 'checklist']) ?? []);
  const kids = byParent.get(e.id) ?? [];
  const src = listed.length ? listed : kids.map((k) => k.raw);
  return src
    .map((t) => {
      const text = pickStr(t, ['text', 'title', 'content.text', 'content', 'name', 'label']) ?? '';
      const done = !!pick(t, ['done', 'checked', 'completed', 'isComplete', 'isCompleted', 'complete', 'content.checked', 'content.done']);
      return { text: plainOf(text), done };
    })
    .filter((t) => t.text);
}

function tableRows(o: Obj): string[][] | undefined {
  const rows = pick(o, ['rows', 'cells', 'content.rows', 'content.cells', 'data', 'table']);
  if (!Array.isArray(rows)) return undefined;
  const out = rows
    .filter(Array.isArray)
    .map((r) => (r as unknown[]).map((c) => (typeof c === 'string' ? c : isObj(c) ? (pickStr(c, ['text', 'value', 't', 'content']) ?? '') : c == null ? '' : String(c))));
  return out.length ? out.slice(0, 200).map((r) => r.slice(0, 30)) : undefined;
}

function toCard(e: RawEl, byParent: Map<string, RawEl[]>, ctx: { boards: Map<string, RawBoard>; built: Map<string, ImportBoard>; depth: number; count: { n: number } }): ImportCard | null {
  if (++ctx.count.n > MAX_CARDS) return null;
  const o = e.raw;
  const text = pickStr(o, TEXT_PATHS);
  const title = pickStr(o, TITLE_PATHS);
  const url = pickStr(o, ['url', 'link', 'href', 'content.url', 'source', 'src', 'content.src', 'image.url', 'imageUrl', 'image']);
  const w = pickNum(o, ['width', 'size.width', 'size.w', 'location.width', 'w']);
  const color = pickStr(o, ['color', 'colour', 'background', 'backgroundColor', 'content.color']);
  const base = { x: e.x, y: e.y, w: w && w >= 80 && w <= 1600 ? w : undefined };
  const t = e.type;
  if (t === 'COLUMN' || t === 'GROUP' || t === 'LIST') {
    const kids = (byParent.get(e.id) ?? []).slice().sort((a, b) => (a.index ?? a.y ?? 0) - (b.index ?? b.y ?? 0));
    const children = kids.map((k) => toCard(k, byParent, ctx)).filter((c): c is ImportCard => !!c && c.kind !== 'column');
    return { kind: 'column', title: title ? plainOf(title) : text ? plainOf(text).slice(0, 120) : '', children, ...base };
  }
  if (t === 'BOARD' || t === 'SUB_BOARD' || t === 'BOARD_LINK') {
    const ref = pickStr(o, ['boardId', 'board_id', 'linkedBoardId', 'targetBoardId', 'content.boardId', 'id']);
    const name = title ?? (text ? plainOf(text) : 'Board');
    let board: ImportBoard | undefined;
    const nested = pick(o, ['elements', 'board.elements', 'children']);
    if (ref && ctx.built.has(ref)) board = ctx.built.get(ref);
    else if (ctx.depth < MAX_DEPTH) {
      const rb: RawBoard | undefined = Array.isArray(nested) || isObj(nested) ? { id: ref, title: name, elements: elementList(nested) } : ref ? ctx.boards.get(ref) : undefined;
      board = buildBoard(rb ?? { id: ref, title: name, elements: [] }, { ...ctx, depth: ctx.depth + 1 });
    }
    return { kind: 'board', title: plainOf(name), board, color, ...base };
  }
  if (t === 'TASK_LIST' || t === 'TASKLIST' || t === 'TODO' || t === 'CHECKLIST') {
    return { kind: 'todo', title: title ? plainOf(title) : '', items: taskItems(e, byParent), ...base };
  }
  if (t === 'LINK' || t === 'BOOKMARK' || t === 'WEB_LINK') {
    if (url && isSafeUrl(cleanUrl(url))) return { kind: 'link', url: cleanUrl(url), title: title ? plainOf(title) : '', ...base };
  }
  if (t === 'IMAGE' || t === 'PHOTO' || t === 'PICTURE' || t === 'FILE') {
    // pictures stay on Milanote's servers: Mosaic doesn't download them, it links to them
    if (url && isSafeUrl(url)) return { kind: 'link', url, title: title ? plainOf(title) : t === 'FILE' ? 'File' : 'Picture', ...base };
    return { kind: 'note', text: title ?? text ?? (t === 'FILE' ? 'File' : 'Picture'), format: 'plain', ...base };
  }
  if (t === 'DOCUMENT' || t === 'DOC') {
    return { kind: 'document', title: title ? plainOf(title) : 'Document', text: text ?? '', format: text ? textFormat(text) : 'plain', ...base };
  }
  if (t === 'TABLE') {
    const rows = tableRows(o);
    if (rows) return { kind: 'table', rows, ...base };
  }
  if (t === 'COLOR_SWATCH' || t === 'SWATCH' || t === 'COLOUR_SWATCH') {
    const c = color ?? text;
    if (c && /^#[0-9a-f]{3,8}$/i.test(c.trim())) return { kind: 'swatch', color: c.trim(), title: title ? plainOf(title) : '', ...base };
  }
  if (t === 'HEADING' || t === 'TITLE') {
    const h = title ?? text;
    if (h) return { kind: 'heading', text: plainOf(h), ...base };
  }
  if (t === 'LINE' || t === 'ARROW' || t === 'CONNECTOR' || t === 'TASK') return null; // arrows aren't kept; tasks live in their list
  // CARD, NOTE, TEXT and anything unknown: a note if it has words, a link if it's only a web address
  const body = text ?? title;
  if (!body && url && isSafeUrl(cleanUrl(url))) return { kind: 'link', url: cleanUrl(url), title: '', ...base };
  if (!body) return null;
  const plain = plainOf(body);
  if (URL_RE.test(plain)) return { kind: 'link', url: cleanUrl(plain), title: '', ...base };
  const withTitle = title && text && !plainOf(text).startsWith(plainOf(title)) ? `<p><strong>${escapeHtml(plainOf(title))}</strong></p>${textFormat(text) === 'html' ? text : `<p>${escapeHtml(plainOf(text)).replace(/\n/g, '<br>')}</p>`}` : null;
  return withTitle ? { kind: 'note', text: withTitle, format: 'html', color, ...base } : { kind: 'note', text: body, format: textFormat(body), color, ...base };
}

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function buildBoard(rb: RawBoard, ctx: { boards: Map<string, RawBoard>; built: Map<string, ImportBoard>; depth: number; count: { n: number } }): ImportBoard {
  const out: ImportBoard = { title: plainOf(rb.title) || 'Imported board', cards: [] };
  if (rb.id) ctx.built.set(rb.id, out);
  const els = rb.elements.map(rawEl);
  const ids = new Set(els.map((e) => e.id));
  const byParent = new Map<string, RawEl[]>();
  for (const e of els) {
    if (e.parent && ids.has(e.parent)) {
      if (!byParent.has(e.parent)) byParent.set(e.parent, []);
      byParent.get(e.parent)!.push(e);
    }
  }
  const top = els.filter((e) => !(e.parent && ids.has(e.parent)));
  for (const e of top) {
    const c = toCard(e, byParent, ctx);
    if (c) out.cards.push(c);
  }
  return out;
}

/** Reads a connector `get_board` reply (or a list of them). Throws when it isn't Milanote JSON. */
export function parseMilanoteJson(value: unknown): ImportBoard {
  // a reply copied from a chat may hold the JSON as text
  if (typeof value === 'string') return parseMilanoteJson(JSON.parse(value));
  if (isObj(value) && Array.isArray(value.content) && value.content.some((c) => isObj(c) && typeof c.text === 'string')) {
    const textPart = (value.content as Obj[]).find((c) => typeof c.text === 'string')!.text as string;
    return parseMilanoteJson(JSON.parse(textPart));
  }
  const boards = boardsIn(value);
  if (!boards.length || boards.every((b) => !b.elements.length)) throw new Error('No Milanote board found in this file.');
  const byId = new Map(boards.filter((b) => b.id).map((b) => [b.id!, b]));
  const ctx = { boards: byId, built: new Map<string, ImportBoard>(), depth: 0, count: { n: 0 } };
  const root = buildBoard(boards[0]!, ctx);
  // sub-boards listed beside the main one but not placed on it: add them as board cards
  for (const b of boards.slice(1)) {
    if (b.id && ctx.built.has(b.id)) continue;
    root.cards.push({ kind: 'board', title: b.title, board: buildBoard(b, { ...ctx, depth: 1 }) });
  }
  return root;
}

// ------------------------------------------------------------------ Markdown export

const IMG_RE = /^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)$/;
const MDLINK_RE = /^\[([^\]]+)\]\(([^)\s]+)\)$/;
const TASK_RE = /^\s*[-*+]\s+\[([ xX])\]\s+(.*)$/;

/**
 * One Markdown file → one board. Headings start columns (their cards follow them); paragraphs,
 * lists and quotes become notes; checklists become to-do lists; a lone web address becomes a link;
 * pictures become picture cards when the zip had them.
 */
export function parseMilanoteMarkdown(md: string, fallbackTitle: string, images: Record<string, string> = {}): ImportBoard {
  const lines = md.replace(/\r\n?/g, '\n').split('\n');
  const board: ImportBoard = { title: fallbackTitle, cards: [] };
  let column: ImportCard | null = null;
  let firstHeading = true;
  const push = (c: ImportCard) => (column ? column.children!.push(c) : board.cards.push(c));

  // split into blocks at blank lines, but keep fenced code together
  const blocks: string[] = [];
  let cur: string[] = [];
  let fenced = false;
  for (const line of lines) {
    if (/^\s*```/.test(line)) fenced = !fenced;
    if (!fenced && !line.trim()) {
      if (cur.length) blocks.push(cur.join('\n'));
      cur = [];
      continue;
    }
    // a heading always starts its own block
    if (!fenced && /^#{1,6}\s/.test(line) && cur.length) {
      blocks.push(cur.join('\n'));
      cur = [];
    }
    cur.push(line);
  }
  if (cur.length) blocks.push(cur.join('\n'));

  for (let bi = 0; bi < blocks.length; bi++) {
    const block = blocks[bi]!;
    const first = block.split('\n')[0]!;
    const h = /^(#{1,6})\s+(.*)$/.exec(first);
    if (h) {
      const title = h[2]!.replace(/\s+#+\s*$/, '').trim();
      const rest = block.split('\n').slice(1).join('\n').trim();
      if (firstHeading && h[1]!.length === 1 && board.cards.length === 0) {
        board.title = title || fallbackTitle; // the board's own title
      } else {
        column = { kind: 'column', title, children: [] };
        board.cards.push(column);
      }
      firstHeading = false;
      if (rest) blocks.splice(bi + 1, 0, rest);
      continue;
    }
    firstHeading = false;
    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(block)) {
      column = null; // a rule ends the column
      continue;
    }
    const all = block.split('\n');
    if (all.every((l) => TASK_RE.test(l))) {
      push({ kind: 'todo', title: '', items: all.map((l) => { const m = TASK_RE.exec(l)!; return { text: m[2]!.trim(), done: m[1] !== ' ' }; }) });
      continue;
    }
    const one = block.trim();
    const img = IMG_RE.exec(one);
    if (img) {
      const src = decodeURIComponent(img[2]!);
      const asset = images[src] ?? images[src.split('/').pop() ?? ''];
      if (asset) push({ kind: 'image', asset, title: img[1] ?? '' });
      else if (/^https?:\/\//i.test(src)) push({ kind: 'link', url: src, title: img[1] || 'Picture' });
      else push({ kind: 'note', text: img[1] || src, format: 'plain' });
      continue;
    }
    const link = MDLINK_RE.exec(one);
    if (link && isSafeUrl(link[2]!)) {
      push({ kind: 'link', url: link[2]!, title: link[1]! });
      continue;
    }
    if (URL_RE.test(one)) {
      push({ kind: 'link', url: cleanUrl(one), title: '' });
      continue;
    }
    push({ kind: 'note', text: block, format: 'markdown' });
  }
  return board;
}

// ------------------------------------------------------------------ placing cards

const CARD_W = 280;
const GAP = 40;

/** Rough height of a card before it's drawn (to lay out cards without positions). */
export function guessHeight(c: ImportCard): number {
  switch (c.kind) {
    case 'column': return 120 + (c.children ?? []).reduce((h, k) => h + guessHeight(k) + 8, 0);
    case 'todo': return 60 + (c.items?.length ?? 0) * 26;
    case 'image': return 220;
    case 'board': return 160;
    case 'heading': return 56;
    case 'table': return 40 + (c.rows?.length ?? 0) * 32;
    case 'link': return 90;
    default: {
      const len = plainOf(c.text ?? '').length;
      return Math.min(600, 60 + Math.ceil(len / 38) * 20);
    }
  }
}

/**
 * Where each top-level card goes. Sources with positions keep them (moved so the top-left card
 * starts near 0,0); otherwise cards go in rows and columns in a line, left to right.
 */
export function layoutCards(cards: ImportCard[]): { x: number; y: number }[] {
  const placed = cards.filter((c) => c.x !== undefined && c.y !== undefined);
  if (placed.length && placed.length >= cards.length * 0.6) {
    const minX = Math.min(...placed.map((c) => c.x!));
    const minY = Math.min(...placed.map((c) => c.y!));
    const maxY = Math.max(...placed.map((c) => c.y! + guessHeight(c)));
    let spareX = 0;
    return cards.map((c) => {
      if (c.x !== undefined && c.y !== undefined) return { x: Math.round(c.x - minX), y: Math.round(c.y - minY) };
      const at = { x: spareX, y: Math.round(maxY - minY + GAP * 2) };
      spareX += (c.w ?? CARD_W) + GAP;
      return at;
    });
  }
  const out: { x: number; y: number }[] = [];
  const loose = cards.filter((c) => c.kind !== 'column');
  const perRow = Math.max(3, Math.ceil(Math.sqrt(loose.length)));
  let x = 0;
  let y = 0;
  let rowH = 0;
  let n = 0;
  let columnX = 0;
  let maxLooseY = 0;
  const positions = new Map<ImportCard, { x: number; y: number }>();
  for (const c of loose) {
    positions.set(c, { x, y });
    rowH = Math.max(rowH, guessHeight(c));
    maxLooseY = Math.max(maxLooseY, y + guessHeight(c));
    x += (c.w ?? CARD_W) + GAP;
    if (++n % perRow === 0) {
      x = 0;
      y += rowH + GAP;
      rowH = 0;
    }
  }
  const columnsY = loose.length ? maxLooseY + GAP * 2 : 0;
  for (const c of cards) {
    if (c.kind !== 'column') continue;
    positions.set(c, { x: columnX, y: columnsY });
    columnX += (c.w ?? 300) + GAP;
  }
  for (const c of cards) out.push(positions.get(c)!);
  return out;
}
