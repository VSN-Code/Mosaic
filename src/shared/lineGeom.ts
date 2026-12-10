/** Geometry for lines and arrows: where they start and end, and how they are drawn. */
import type { Board, BoardElement, LineContent, LineEndpoint } from './model';

export interface Pt { x: number; y: number }
export interface Box { x: number; y: number; w: number; h: number }

export const centerOf = (r: Box): Pt => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });

/** Point where a ray from the box centre toward `toward` leaves the box (plus a small gap). */
export function borderPoint(r: Box, toward: Pt, gap = 6): Pt {
  const c = centerOf(r);
  const dx = toward.x - c.x;
  const dy = toward.y - c.y;
  if (dx === 0 && dy === 0) return c;
  const hw = r.w / 2 + gap;
  const hh = r.h / 2 + gap;
  const t = Math.min(dx !== 0 ? hw / Math.abs(dx) : Infinity, dy !== 0 ? hh / Math.abs(dy) : Infinity);
  if (t >= 1) return { ...toward }; // the other end is inside this box
  return { x: c.x + dx * t, y: c.y + dy * t };
}

export type BoxOf = (id: string) => Box | null;

/** Rectangle of a card on the canvas, or null when it is not on the canvas. */
export function canvasBox(board: Board, id: string, heightOf: (id: string) => number, offset?: Pt): Box | null {
  const e = board.elements[id];
  if (!e || e.location.section !== 'canvas' || e.type === 'line') return null;
  return { x: e.location.x + (offset?.x ?? 0), y: e.location.y + (offset?.y ?? 0), w: e.size.w, h: e.size.h ?? heightOf(id) };
}

/** Both visible end points of a line. Attached ends sit on the edge of their card, facing the other end. */
export function resolveLine(c: LineContent, boxOf: BoxOf): { a: Pt; b: Pt } {
  const ra = c.from.elementId ? boxOf(c.from.elementId) : null;
  const rb = c.to.elementId ? boxOf(c.to.elementId) : null;
  const pa: Pt = ra ? centerOf(ra) : { x: c.from.x, y: c.from.y };
  const pb: Pt = rb ? centerOf(rb) : { x: c.to.x, y: c.to.y };
  return { a: ra ? borderPoint(ra, pb) : pa, b: rb ? borderPoint(rb, pa) : pb };
}

/** Control point for a curved line (a gentle bow to one side). */
export function controlPoint(a: Pt, b: Pt): Pt {
  const mx = (a.x + b.x) / 2;
  const my = (a.y + b.y) / 2;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const k = 0.22;
  return { x: mx - dy * k, y: my + dx * k };
}

export function linePath(a: Pt, b: Pt, curve: LineContent['curve']): string {
  if (curve === 'curved') {
    const cp = controlPoint(a, b);
    return `M${a.x},${a.y} Q${cp.x},${cp.y} ${b.x},${b.y}`;
  }
  return `M${a.x},${a.y} L${b.x},${b.y}`;
}

/** Middle of the drawn line (where its label goes). */
export function midPoint(a: Pt, b: Pt, curve: LineContent['curve']): Pt {
  if (curve !== 'curved') return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const cp = controlPoint(a, b);
  return { x: 0.25 * a.x + 0.5 * cp.x + 0.25 * b.x, y: 0.25 * a.y + 0.5 * cp.y + 0.25 * b.y };
}

/** Triangle for an arrow head at `tip`, pointing away from `from`. */
export function arrowHead(tip: Pt, from: Pt, size: number): string {
  const ang = Math.atan2(tip.y - from.y, tip.x - from.x);
  const s = size;
  const p1 = { x: tip.x - s * Math.cos(ang - 0.45), y: tip.y - s * Math.sin(ang - 0.45) };
  const p2 = { x: tip.x - s * Math.cos(ang + 0.45), y: tip.y - s * Math.sin(ang + 0.45) };
  return `M${tip.x},${tip.y} L${p1.x},${p1.y} L${p2.x},${p2.y} Z`;
}

/** Where arrow heads point from (the curve's tangent at each end). */
export function endDirections(a: Pt, b: Pt, curve: LineContent['curve']): { fromA: Pt; fromB: Pt } {
  if (curve === 'curved') {
    const cp = controlPoint(a, b);
    return { fromA: cp, fromB: cp };
  }
  return { fromA: b, fromB: a };
}

export function endpointCenter(e: BoardElement): Pt {
  return { x: e.location.x + e.size.w / 2, y: e.location.y + (e.size.h ?? 80) / 2 };
}

export function endpointFor(elementId: string | null, p: Pt): LineEndpoint {
  return { elementId, x: Math.round(p.x), y: Math.round(p.y) };
}

/** Distance from point p to segment ab (used for hit tests and tests). */
export function distToSegment(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}
