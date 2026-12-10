/**
 * Layering, alignment and distribution of canvas cards (pure; used inside commands).
 */
import { maxZ } from './boardOps';
import type { Board, BoardElement, LineContent } from './model';

export type Align = 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom';

type HeightOf = (id: string) => number;

function canvasSel(board: Board, ids: string[]): BoardElement[] {
  return ids
    .map((id) => board.elements[id])
    .filter((e): e is BoardElement => !!e && e.location.section === 'canvas' && e.type !== 'line' && !e.locked);
}

const hOf = (e: BoardElement, heightOf: HeightOf) => e.size.h ?? heightOf(e.id);

export function bringToFront(board: Board, ids: string[]): void {
  let z = maxZ(board);
  for (const e of canvasSel(board, ids).sort((a, b) => a.zIndex - b.zIndex)) e.zIndex = ++z;
}

export function sendToBack(board: Board, ids: string[]): void {
  let min = Infinity;
  for (const e of Object.values(board.elements)) min = Math.min(min, e.zIndex);
  if (!Number.isFinite(min)) min = 0;
  const sel = canvasSel(board, ids).sort((a, b) => b.zIndex - a.zIndex);
  for (const e of sel) e.zIndex = --min;
}

export function align(board: Board, ids: string[], how: Align, heightOf: HeightOf): void {
  const sel = canvasSel(board, ids);
  if (sel.length < 2) return;
  const left = Math.min(...sel.map((e) => e.location.x));
  const right = Math.max(...sel.map((e) => e.location.x + e.size.w));
  const top = Math.min(...sel.map((e) => e.location.y));
  const bottom = Math.max(...sel.map((e) => e.location.y + hOf(e, heightOf)));
  for (const e of sel) {
    const h = hOf(e, heightOf);
    if (how === 'left') e.location.x = left;
    if (how === 'right') e.location.x = right - e.size.w;
    if (how === 'hcenter') e.location.x = Math.round((left + right) / 2 - e.size.w / 2);
    if (how === 'top') e.location.y = top;
    if (how === 'bottom') e.location.y = bottom - h;
    if (how === 'vcenter') e.location.y = Math.round((top + bottom) / 2 - h / 2);
  }
}

/** Equal gaps between cards, keeping the outermost two where they are. */
export function distribute(board: Board, ids: string[], axis: 'h' | 'v', heightOf: HeightOf): void {
  const sel = canvasSel(board, ids);
  if (sel.length < 3) return;
  const size = (e: BoardElement) => (axis === 'h' ? e.size.w : hOf(e, heightOf));
  const pos = (e: BoardElement) => (axis === 'h' ? e.location.x : e.location.y);
  sel.sort((a, b) => pos(a) - pos(b));
  const first = sel[0]!;
  const last = sel[sel.length - 1]!;
  const span = pos(last) + size(last) - pos(first);
  const total = sel.reduce((s, e) => s + size(e), 0);
  const gap = (span - total) / (sel.length - 1);
  let cur = pos(first);
  for (const e of sel) {
    if (axis === 'h') e.location.x = Math.round(cur);
    else e.location.y = Math.round(cur);
    cur += size(e) + gap;
  }
}

/** Canvas cards lying fully inside a frame (they move with it). */
export function frameContents(board: Board, frameId: string, heightOf: HeightOf): string[] {
  const f = board.elements[frameId];
  if (!f || f.type !== 'frame') return [];
  const fx2 = f.location.x + f.size.w;
  const fy2 = f.location.y + (f.size.h ?? heightOf(f.id));
  return Object.values(board.elements)
    .filter((e) => {
      if (e.id === f.id || e.location.section !== 'canvas' || e.type === 'frame') return false;
      if (e.type === 'line') {
        const c = e.content as unknown as LineContent;
        const inside = (p: { x: number; y: number }) => p.x >= f.location.x && p.y >= f.location.y && p.x <= fx2 && p.y <= fy2;
        return inside(c.from) && inside(c.to);
      }
      const h = hOf(e, heightOf);
      return e.location.x >= f.location.x && e.location.y >= f.location.y && e.location.x + e.size.w <= fx2 && e.location.y + h <= fy2;
    })
    .map((e) => e.id);
}

/** Labels used on a board, most used first. */
export function boardLabels(board: Board): string[] {
  const counts = new Map<string, number>();
  for (const e of Object.values(board.elements)) for (const l of e.labels) counts.set(l, (counts.get(l) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([l]) => l);
}
