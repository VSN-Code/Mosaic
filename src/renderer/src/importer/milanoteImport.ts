/**
 * Turns an imported Milanote outline into Mosaic boards (one per board, sub-boards included) and
 * puts a card for the result on the open board in one undoable step.
 */
import { addElements, canGoInColumn, makeElement, snap } from '@shared/boardOps';
import { newId } from '@shared/ids';
import { countImport, layoutCards, parseMilanoteJson, parseMilanoteMarkdown, type ImportBoard, type ImportCard } from '@shared/milanote';
import type { ImportSource } from '@shared/api';
import type { Board, BoardElement, ElementType } from '@shared/model';
import { sanitizeNoteHtml } from '../lib/sanitize';
import { markdownToHtml, textToHtml } from '../lib/markdown';
import { imageSize } from '../media';
import { command, getBoard, useBoardStore } from '../store/boardStore';
import { ui } from '../store/uiStore';
import { worldCenter } from '../canvas/viewport';

/** The outline from whatever was picked or pasted. */
export function outlineFrom(src: ImportSource): ImportBoard {
  if (src.json && !src.markdown.length) {
    const b = parseMilanoteJson(src.json);
    if (b.title === 'Imported from Milanote' && src.name) b.title = src.name;
    return b;
  }
  const boards = src.markdown.map((f) => parseMilanoteMarkdown(f.text, f.name.split('/').pop()!.replace(/\.(md|markdown|txt)$/i, ''), src.images));
  if (boards.length === 1 && !src.json) return boards[0]!;
  const top: ImportBoard = { title: src.name || 'Imported from Milanote', cards: boards.map((b) => ({ kind: 'board', title: b.title, board: b })) };
  if (src.json) top.cards.unshift({ kind: 'board', title: 'From JSON', board: parseMilanoteJson(src.json) });
  return top;
}

function htmlOf(c: ImportCard): string {
  const t = c.text ?? '';
  if (!t.trim()) return '';
  if (c.format === 'html') return sanitizeNoteHtml(t);
  if (c.format === 'markdown') return markdownToHtml(t);
  return textToHtml(t);
}

const host = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
};

async function contentOf(c: ImportCard, boardIds: Map<ImportBoard, string>): Promise<{ type: ElementType; content: Record<string, unknown>; w?: number } | null> {
  switch (c.kind) {
    case 'note': {
      const html = htmlOf(c);
      return html ? { type: 'note', content: { html } } : null;
    }
    case 'heading': return { type: 'heading', content: { text: c.text ?? '' } };
    case 'todo':
      return { type: 'todo', content: { title: c.title ?? '', items: (c.items ?? []).map((i) => ({ id: newId(), text: i.text, done: i.done, due: i.due ?? null })) } };
    case 'link':
      return { type: 'link', content: { url: c.url ?? '', title: c.title ?? '', description: '', siteName: host(c.url ?? ''), image: null, fetchedAt: null } };
    case 'image': {
      if (!c.asset) return null;
      const s = await imageSize(c.asset);
      return { type: 'image', content: { asset: c.asset, caption: c.title ?? '', naturalW: s.w, naturalH: s.h, crop: null }, w: Math.round(Math.min(320, Math.max(80, s.w))) };
    }
    case 'document': return { type: 'document', content: { title: c.title ?? '', html: htmlOf(c) } };
    case 'table': {
      const rows = c.rows ?? [];
      const cols = Math.max(1, ...rows.map((r) => r.length));
      return {
        type: 'table',
        content: { rows: rows.map((r) => Array.from({ length: cols }, (_, i) => ({ t: r[i] ?? '' }))), colWidths: Array<number>(cols).fill(1), header: true },
        w: Math.min(900, 140 * cols)
      };
    }
    case 'swatch': return { type: 'swatch', content: { color: c.color ?? '#7c8cff', name: c.title ?? '' } };
    case 'board': {
      const id = c.board ? boardIds.get(c.board) : undefined;
      return id ? { type: 'board', content: { boardId: id, color: null } } : null;
    }
    case 'column': return { type: 'column', content: { title: c.title ?? '', collapsed: false } };
    default: return null;
  }
}

interface Progress {
  boards: number;
  cards: number;
}

/** Creates `ib` (and its sub-boards) under `parentId`; returns the new board's id. */
async function createBoard(ib: ImportBoard, parentId: string, boardIds: Map<ImportBoard, string>, p: Progress): Promise<string> {
  const known = boardIds.get(ib);
  if (known) return known;
  const board: Board = await window.mosaic.workspace.createBoard(ib.title.slice(0, 200) || 'Imported board', parentId);
  boardIds.set(ib, board.id);
  p.boards++;
  useBoardStore.getState().setSummary({ id: board.id, title: board.title, icon: board.icon, parentId: board.parentId, updatedAt: board.updatedAt });
  // sub-boards first, so their cards can point at them
  const subs: ImportBoard[] = [];
  const findSubs = (cards: ImportCard[]) => cards.forEach((c) => {
    if (c.board) subs.push(c.board);
    if (c.children) findSubs(c.children);
  });
  findSubs(ib.cards);
  for (const s of subs) await createBoard(s, board.id, boardIds, p);

  const at = layoutCards(ib.cards);
  const add = (el: BoardElement) => {
    addElements(board, [el]);
    p.cards++;
  };
  for (let i = 0; i < ib.cards.length; i++) {
    const c = ib.cards[i]!;
    const made = await contentOf(c, boardIds);
    if (!made) continue;
    const el = makeElement(board, { type: made.type, content: made.content, location: { x: snap(at[i]!.x, 20, true), y: snap(at[i]!.y, 20, true) } });
    if (made.w ?? c.w) el.size = { ...el.size, w: Math.round(made.w ?? c.w!) };
    add(el);
    if (c.kind !== 'column') continue;
    let index = 0;
    let besideY = el.location.y;
    for (const child of c.children ?? []) {
      const k = await contentOf(child, boardIds);
      if (!k) continue;
      const ce = makeElement(board, { type: k.type, content: k.content });
      if (canGoInColumn(k.type)) {
        ce.location = { ...ce.location, section: 'column', parentId: el.id, index: index++ };
      } else {
        // things a column can't hold go just to its right
        ce.location = { ...ce.location, x: el.location.x + el.size.w + 20, y: besideY };
        besideY += 200;
      }
      if (k.w && ce.location.section === 'canvas') ce.size = { ...ce.size, w: k.w };
      add(ce);
    }
  }
  board.updatedAt = new Date().toISOString();
  useBoardStore.getState().setSummary(await window.mosaic.workspace.saveBoard(board));
  return board.id;
}

/** Makes the boards, then adds a card for the top one to the open board (Ctrl+Z removes the card). */
export async function runImport(ib: ImportBoard): Promise<{ boardId: string; boards: number; cards: number }> {
  const open = getBoard();
  if (!open) throw new Error('No board is open.');
  const p: Progress = { boards: 0, cards: 0 };
  const boardId = await createBoard(ib, open.id, new Map(), p);
  const c = worldCenter();
  const el = makeElement(open, { type: 'board', content: { boardId, color: null }, location: { x: snap(c.x - 70, 20, true), y: snap(c.y - 80, 20, true) } });
  command('Import from Milanote', (b) => addElements(b, [el]));
  ui().select([el.id]);
  return { boardId, ...p };
}

export { countImport };
