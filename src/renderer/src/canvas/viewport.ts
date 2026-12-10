import { canvasItems } from '@shared/boardOps';
import { getBoard } from '../store/boardStore';
import { measuredHeights, ui, viewports, type Viewport } from '../store/uiStore';

let container: HTMLElement | null = null;
export const setCanvasContainer = (el: HTMLElement | null) => {
  container = el;
};
export const getCanvasContainer = () => container;

export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 4;
const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));

export function containerRect(): DOMRect {
  return container?.getBoundingClientRect() ?? new DOMRect(0, 0, window.innerWidth, window.innerHeight);
}

export function screenToWorld(clientX: number, clientY: number, vp: Viewport = ui().viewport) {
  const r = containerRect();
  return { x: (clientX - r.left - vp.x) / vp.zoom, y: (clientY - r.top - vp.y) / vp.zoom };
}

export function worldCenter() {
  const r = containerRect();
  return screenToWorld(r.left + r.width / 2, r.top + r.height / 2);
}

export function setViewport(v: Viewport): void {
  const board = getBoard();
  ui().setViewport(v);
  if (board) viewports.set(board.id, v);
}

/** Zoom keeping the given screen point fixed. */
export function zoomAt(clientX: number, clientY: number, nextZoom: number): void {
  const vp = ui().viewport;
  const z = clampZoom(nextZoom);
  const r = containerRect();
  const px = clientX - r.left;
  const py = clientY - r.top;
  setViewport({ zoom: z, x: px - ((px - vp.x) / vp.zoom) * z, y: py - ((py - vp.y) / vp.zoom) * z });
}

export function zoomBy(factor: number): void {
  const r = containerRect();
  zoomAt(r.left + r.width / 2, r.top + r.height / 2, ui().viewport.zoom * factor);
}

export function zoomTo100(): void {
  const r = containerRect();
  zoomAt(r.left + r.width / 2, r.top + r.height / 2, 1);
}

export function elementHeight(id: string): number {
  return measuredHeights.get(id) ?? 160;
}

/** Fit all canvas items on screen (never zooms in beyond 100%). */
export function zoomToFit(): void {
  fitItems(null, 60);
}

/** Fits just the canvas items named (the ones a preset just added, say), leaving `pad` pixels around them. */
export function zoomToItems(ids: string[], pad: number): void {
  fitItems(ids, pad);
}

function fitItems(only: string[] | null, pad: number): void {
  const board = getBoard();
  const r = containerRect();
  const items = (board ? canvasItems(board) : []).filter((e) => !only || only.includes(e.id));
  if (!items.length) {
    setViewport({ x: 80, y: 60, zoom: 1 });
    return;
  }
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const e of items) {
    x1 = Math.min(x1, e.location.x);
    y1 = Math.min(y1, e.location.y);
    x2 = Math.max(x2, e.location.x + e.size.w);
    y2 = Math.max(y2, e.location.y + (e.size.h ?? elementHeight(e.id)));
  }
  const z = clampZoom(Math.min(1, (r.width - pad * 2) / (x2 - x1), (r.height - pad * 2) / (y2 - y1)));
  setViewport({ zoom: z, x: (r.width - (x2 - x1) * z) / 2 - x1 * z, y: (r.height - (y2 - y1) * z) / 2 - y1 * z });
}
