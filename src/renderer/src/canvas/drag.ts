import { isDoubleTap, sendDoubleClick } from './touch';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { elementPath, transferInto } from '../files/fileActions';
import { canGoInColumn, moveElements, snap, updateElement } from '@shared/boardOps';
import { command, getBoard } from '../store/boardStore';
import { ui, useUi, type DropTarget } from '../store/uiStore';
import { elementHeight, screenToWorld } from './viewport';
import { frameContents } from '@shared/arrange';

const DRAG_THRESHOLD = 4;

function isInteractiveTarget(t: EventTarget | null): boolean {
  if (!(t instanceof Element)) return false;
  return !!t.closest('input, textarea, button, select, a[href], [contenteditable="true"], .no-drag');
}

/** Pointer-down on any card (canvas, column child or tray item). Handles select + drag. */
export function onCardPointerDown(ev: ReactPointerEvent, id: string): void {
  if (ev.button !== 0) return;
  const st = ui();
  if (st.editingId === id) return; // let the editor handle text selection
  if (isInteractiveTarget(ev.target)) return;
  ev.stopPropagation();
  if (st.editingId) st.setEditing(null);
  const additive = ev.shiftKey || ev.ctrlKey || ev.metaKey;
  if (additive) st.toggleSelect(id);
  else if (!st.selection.includes(id)) st.select([id]);

  const startX = ev.clientX;
  const startY = ev.clientY;
  let started = false;

  const move = (e: PointerEvent) => {
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    if (!started) {
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
      if (!startDrag(id)) {
        cleanup();
        return;
      }
      started = true;
    }
    const target = computeDropTarget(e.clientX, e.clientY);
    const d = useUi.getState().drag;
    if (d) useUi.setState({ drag: { ...d, dx, dy, target } });
  };
  const touch = ev.pointerType === 'touch';
  // a double-tap goes to what was touched (a board card's tile, a link…), like a mouse double-click would
  const touched = ev.target instanceof Element ? ev.target : null;
  const frame = ev.currentTarget;
  const up = () => {
    cleanup();
    if (started) commitDrag();
    else if (!additive) ui().select([id]);
    if (!started && touch && isDoubleTap(id, startX, startY)) sendDoubleClick(touched?.isConnected ? touched : frame, startX, startY);
  };
  const key = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      cleanup();
      useUi.setState({ drag: null });
    }
  };
  // a finger held still becomes the card's menu: the browser then cancels the pointer
  const cancel = () => {
    cleanup();
    useUi.setState({ drag: null });
  };
  const cleanup = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
    window.removeEventListener('keydown', key, true);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', cancel);
  window.addEventListener('keydown', key, true);
}

function startDrag(primary: string): boolean {
  const board = getBoard();
  if (!board) return false;
  const sel = ui().selection.includes(primary) ? ui().selection : [primary];
  const ids = sel.filter((i) => board.elements[i] && !board.elements[i]!.locked);
  if (!ids.length) return false;
  // a frame carries everything sitting inside it
  for (const f of [...ids]) {
    if (board.elements[f]!.type !== 'frame' || board.elements[f]!.location.section !== 'canvas') continue;
    for (const inner of frameContents(board, f, elementHeight)) {
      if (!ids.includes(inner) && !board.elements[inner]!.locked) ids.push(inner);
    }
  }
  // primary first so it leads the drop index calculation
  ids.sort((a, b) => (a === primary ? -1 : b === primary ? 1 : 0));
  const starts: Record<string, { x: number; y: number }> = {};
  let floating = false;
  ids.forEach((i, n) => {
    const e = board.elements[i]!;
    if (e.location.section === 'canvas') {
      starts[i] = { x: e.location.x, y: e.location.y };
    } else {
      floating = true;
      const node = document.querySelector(`[data-eid="${i}"]`);
      const r = node?.getBoundingClientRect();
      starts[i] = r ? screenToWorld(r.left, r.top) : { x: n * 20, y: n * 20 };
    }
  });
  useUi.setState({ drag: { ids, starts, dx: 0, dy: 0, target: { kind: 'canvas' }, floating } });
  return true;
}

function within(r: DOMRect, x: number, y: number): boolean {
  return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
}

function indexFromChildren(nodes: Element[], clientY: number): number {
  let i = 0;
  for (const n of nodes) {
    const r = n.getBoundingClientRect();
    if (clientY > r.top + r.height / 2) i++;
  }
  return i;
}

export function computeDropTarget(clientX: number, clientY: number): DropTarget {
  const drag = useUi.getState().drag;
  const board = getBoard();
  const dragging = new Set(drag?.ids ?? []);
  const tray = document.querySelector('[data-drop="unsorted"]');
  if (tray && within(tray.getBoundingClientRect(), clientX, clientY)) {
    const items = [...tray.querySelectorAll('[data-tray-item]')].filter((n) => !dragging.has(n.getAttribute('data-eid') ?? ''));
    return { kind: 'unsorted', index: indexFromChildren(items, clientY) };
  }
  const allFiles = !!board && !drag?.floating && [...dragging].every((id) => {
    const t = board.elements[id]?.type;
    return t === 'file' || t === 'folder';
  });
  if (allFiles) {
    for (const n of document.elementsFromPoint(clientX, clientY)) {
      const card = n.closest('[data-canvas-card].card-folder');
      const fid = card?.getAttribute('data-eid');
      if (fid && !dragging.has(fid)) return { kind: 'folder', folderId: fid };
    }
  }
  const allColumnable = !!board && [...dragging].every((id) => {
    const e = board.elements[id];
    return e && canGoInColumn(e.type);
  });
  if (allColumnable) {
    const cols = [...document.querySelectorAll('[data-drop-column]')];
    // top-most first (DOM order follows z-order)
    for (const col of cols.reverse()) {
      const cid = col.getAttribute('data-drop-column')!;
      if (dragging.has(cid)) continue;
      if (!within(col.getBoundingClientRect(), clientX, clientY)) continue;
      const children = [...col.querySelectorAll('[data-column-child]')].filter((n) => !dragging.has(n.getAttribute('data-eid') ?? ''));
      return { kind: 'column', columnId: cid, index: indexFromChildren(children, clientY) };
    }
  }
  return { kind: 'canvas' };
}

function commitDrag(): void {
  const st = useUi.getState();
  const drag = st.drag;
  useUi.setState({ drag: null });
  if (!drag) return;
  const board = getBoard();
  if (!board) return;
  const { ids, target } = drag;
  if (target.kind === 'unsorted') {
    command('Move to Unsorted', (b) => moveElements(b, ids, { section: 'unsorted', index: target.index }));
    ui().select([]);
    return;
  }
  if (target.kind === 'folder') {
    // the cards stay where they were; the real files are copied or moved (after the user confirms)
    const folder = board.elements[target.folderId];
    const dest = folder ? elementPath(folder) : null;
    const paths = ids.map((id) => board.elements[id]).flatMap((e) => (e ? [elementPath(e)] : [])).filter((p): p is string => !!p);
    if (dest && paths.length) void transferInto(paths, dest);
    return;
  }
  if (target.kind === 'column') {
    command('Move into column', (b) => moveElements(b, ids, { section: 'column', columnId: target.columnId, index: target.index }));
    return;
  }
  const z = st.viewport.zoom;
  const grid = st.gridSize;
  const primary = drag.starts[ids[0]!]!;
  const rawX = primary.x + drag.dx / z;
  const rawY = primary.y + drag.dy / z;
  const corrX = snap(rawX, grid, st.snapToGrid) - rawX;
  const corrY = snap(rawY, grid, st.snapToGrid) - rawY;
  const positions: Record<string, { x: number; y: number }> = {};
  for (const id of ids) {
    const s = drag.starts[id]!;
    positions[id] = { x: Math.round(s.x + drag.dx / z + corrX), y: Math.round(s.y + drag.dy / z + corrY) };
  }
  command(ids.length > 1 ? `Move ${ids.length} cards` : 'Move card', (b) => moveElements(b, ids, { section: 'canvas', positions }));
}

/** Resize handle (bottom-right). Width always; height only for elements with a fixed height. */
export function onResizePointerDown(ev: ReactPointerEvent, id: string): void {
  if (ev.button !== 0) return;
  ev.stopPropagation();
  ev.preventDefault();
  const board = getBoard();
  const el = board?.elements[id];
  if (!el || el.locked) return;
  const startX = ev.clientX;
  const startY = ev.clientY;
  const startW = el.size.w;
  const startH = el.size.h;
  const minW = el.type === 'board' ? 80 : 140;
  const move = (e: PointerEvent) => {
    const st = ui();
    const z = st.viewport.zoom;
    const w = Math.max(minW, snap(startW + (e.clientX - startX) / z, st.gridSize, st.snapToGrid));
    const h = startH == null ? null : Math.max(60, snap(startH + (e.clientY - startY) / z, st.gridSize, st.snapToGrid));
    useUi.setState({ resize: { id, w, h } });
  };
  const up = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    const r = useUi.getState().resize;
    useUi.setState({ resize: null });
    if (r) command('Resize', (b) => updateElement(b, id, { size: { w: r.w, h: r.h } }));
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
}
