import { useEffect, useMemo, useRef, useState, type DragEvent, type PointerEvent as RPE } from 'react';
import { layersFor, useShownTheme } from '../themes/themeState';
import { addLinkCard, dropFiles, normalizeUrl } from '../media';
import { addPaths } from '../files/addFiles';
import { PATHS_MIME } from '../cards/FileCards';
import type { ElementType } from '@shared/model';
import { useBoardStore } from '../store/boardStore';
import { measuredHeights, ui, useUi, type Viewport } from '../store/uiStore';
import { EDIT_ON_CREATE, createElementAt } from '../actions';
import { CanvasItem, DragOverlay } from './CanvasItem';
import { LinesLayer } from './Lines';
import { screenToWorld, setCanvasContainer, setViewport, zoomAt } from './viewport';
import { PRESET_MIME, startPresetById } from '../presets/presetActions';
import { isDoubleTap, nativeDoubleAfterTap } from './touch';

export const NEW_ITEM_MIME = 'application/x-mosaic-new';

let spaceDown = false;
/** Fingers on the empty board (phone). */
const fingers = new Map<number, { x: number; y: number }>();
let touchMoved = false;
let lastPointer: { x: number; y: number } | null = null;
/** Last pointer position over the canvas, in world coordinates (used for paste). */
export const lastCanvasPointer = () => (lastPointer ? screenToWorld(lastPointer.x, lastPointer.y) : null);

export function Canvas() {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 1200, h: 800, left: 0, top: 0 });
  const layerRef = useRef<HTMLDivElement>(null);
  const patternRef = useRef<HTMLDivElement>(null);
  const elements = useBoardStore((s) => s.board?.elements);
  const savedBg = useBoardStore((s) => s.board?.background);
  const bgPreview = useUi((s) => s.bgPreview);
  const boardBg = bgPreview !== undefined ? bgPreview : savedBg;
  const theme = useShownTheme();
  const layers = useMemo(() => layersFor(boardBg, theme), [boardBg, theme]);
  // The area we render cards for. It only changes when the view leaves it, so panning
  // doesn't re-render React at all: the transform is applied directly below.
  const [cull, setCull] = useState(() => cullRect(ui().viewport, 1200, 800));
  const marquee = useUi((s) => s.marquee);
  const [panning, setPanning] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    setCanvasContainer(el);
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      setSize({ w: r.width, h: r.height, left: r.left, top: r.top });
      setCull(cullRect(ui().viewport, r.width, r.height));
    });
    ro.observe(el);
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const cur = ui().viewport;
      if (e.ctrlKey || e.metaKey) {
        // Ctrl+wheel and trackpad pinch both arrive here
        const factor = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0025));
        zoomAt(e.clientX, e.clientY, cur.zoom * factor);
      } else {
        const k = e.deltaMode === 1 ? 20 : 1;
        const dx = e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX;
        const dy = e.shiftKey && !e.deltaX ? 0 : e.deltaY;
        setViewport({ ...cur, x: cur.x - dx * k, y: cur.y - dy * k });
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    const applyViewport = () => {
      const v = ui().viewport;
      const layer = layerRef.current;
      if (layer) {
        layer.style.transform = `translate(${v.x}px, ${v.y}px) scale(${v.zoom})`;
        layer.style.setProperty('--zoom', String(v.zoom));
      }
      const g = ui().gridSize * v.zoom;
      const pat = patternRef.current;
      if (pat) {
        pat.style.visibility = g >= 8 ? 'visible' : 'hidden';
        pat.style.backgroundSize = `${g}px ${g}px`;
        pat.style.backgroundPosition = `${v.x}px ${v.y}px`;
      }
      const r = el.getBoundingClientRect();
      setCull((cur) => (needsNewCull(cur, v, r.width, r.height) ? cullRect(v, r.width, r.height) : cur));
    };
    applyViewport();
    const unsub = useUi.subscribe((st, prev) => {
      if (st.viewport !== prev.viewport || st.gridSize !== prev.gridSize) applyViewport();
    });
    const kd = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !isEditable(e.target)) {
        spaceDown = true;
        el.classList.add('space-pan');
        e.preventDefault();
      }
    };
    const ku = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        spaceDown = false;
        el.classList.remove('space-pan');
      }
    };
    window.addEventListener('keydown', kd);
    window.addEventListener('keyup', ku);
    return () => {
      ro.disconnect();
      unsub();
      el.removeEventListener('wheel', onWheel);
      window.removeEventListener('keydown', kd);
      window.removeEventListener('keyup', ku);
      setCanvasContainer(null);
    };
  }, []);

  // Only render cards near the visible area (keeps big boards smooth).
  const visibleIds = useMemo(() => {
    if (!elements) return [];
    const { x1, y1, x2, y2 } = cull;
    const out = [];
    for (const e of Object.values(elements)) {
      if (e.location.section !== 'canvas' || e.type === 'line') continue;
      const h = e.size.h ?? measuredHeights.get(e.id) ?? 400;
      if (e.location.x > x2 || e.location.x + e.size.w < x1 || e.location.y > y2 || e.location.y + h < y1) continue;
      out.push(e);
    }
    out.sort((a, b) => a.zIndex - b.zIndex);
    return out.map((e) => e.id);
  }, [elements, cull]);

  const onPointerDown = (e: RPE<HTMLDivElement>) => {
    if (e.pointerType === 'touch') {
      startTouch(e);
      return;
    }
    const isPan = e.button === 1 || (e.button === 0 && spaceDown);
    if (isPan) {
      e.preventDefault();
      startPan(e);
      return;
    }
    if (e.button !== 0) return;
    if (ui().editingId) ui().setEditing(null);
    startMarquee(e);
  };

  const startPan = (e: RPE<HTMLDivElement>) => {
    const start = { x: e.clientX, y: e.clientY, vx: ui().viewport.x, vy: ui().viewport.y };
    setPanning(true);
    const move = (ev: PointerEvent) =>
      setViewport({ ...ui().viewport, x: start.vx + ev.clientX - start.x, y: start.vy + ev.clientY - start.y });
    const up = () => {
      setPanning(false);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  /** One finger drags the board around, two fingers pinch to zoom; a tap clears the selection, a double-tap adds a note. */
  const startTouch = (e: RPE<HTMLDivElement>) => {
    if (ui().editingId) ui().setEditing(null);
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (fingers.size > 1) {
      touchMoved = true;
      return;
    }
    const start = { x: e.clientX, y: e.clientY };
    touchMoved = false;
    let pinch: { dist: number; zoom: number; mid: { x: number; y: number } } | null = null;
    setPanning(true);
    const two = () => {
      const [a, b] = [...fingers.values()];
      return { dist: Math.max(1, Math.hypot(a!.x - b!.x, a!.y - b!.y)), mid: { x: (a!.x + b!.x) / 2, y: (a!.y + b!.y) / 2 } };
    };
    const move = (ev: PointerEvent) => {
      const prev = fingers.get(ev.pointerId);
      if (!prev) return;
      fingers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      if (fingers.size >= 2) {
        const now = two();
        if (!pinch) pinch = { dist: now.dist, zoom: ui().viewport.zoom, mid: now.mid };
        zoomAt(now.mid.x, now.mid.y, (pinch.zoom * now.dist) / pinch.dist);
        const v = ui().viewport;
        setViewport({ ...v, x: v.x + now.mid.x - pinch.mid.x, y: v.y + now.mid.y - pinch.mid.y });
        pinch.mid = now.mid;
        return;
      }
      if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) > 8) touchMoved = true;
      if (!touchMoved) return;
      const v = ui().viewport;
      setViewport({ ...v, x: v.x + ev.clientX - prev.x, y: v.y + ev.clientY - prev.y });
    };
    const up = (ev: PointerEvent) => {
      if (!fingers.delete(ev.pointerId)) return;
      if (fingers.size < 2) pinch = null;
      if (fingers.size) return;
      setPanning(false);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      if (touchMoved || ev.type === 'pointercancel') return;
      ui().select([]);
      if (isDoubleTap('canvas', start.x, start.y)) {
        const p = screenToWorld(start.x, start.y);
        void createElementAt('note', { x: p.x - 20, y: p.y - 20 }, { edit: true });
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  const startMarquee = (e: RPE<HTMLDivElement>) => {
    const additive = e.shiftKey || e.ctrlKey;
    const base = additive ? ui().selection : [];
    if (!additive) ui().select([]);
    const sx = e.clientX;
    const sy = e.clientY;
    let active = false;
    const move = (ev: PointerEvent) => {
      if (!active && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 4) return;
      active = true;
      const m = { x1: Math.min(sx, ev.clientX), y1: Math.min(sy, ev.clientY), x2: Math.max(sx, ev.clientX), y2: Math.max(sy, ev.clientY) };
      const hit: string[] = [];
      document.querySelectorAll<HTMLElement | SVGElement>('[data-canvas-card], [data-line]').forEach((n) => {
        const r = n.getBoundingClientRect();
        if (r.left < m.x2 && r.right > m.x1 && r.top < m.y2 && r.bottom > m.y1) hit.push(n.dataset.eid!);
      });
      ui().set({ marquee: m, selection: [...new Set([...base, ...hit])] });
    };
    const up = () => {
      ui().set({ marquee: null });
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const onDoubleClick = (e: React.MouseEvent) => {
    if (nativeDoubleAfterTap(e)) return;
    if (e.target !== e.currentTarget && !(e.target as HTMLElement).classList.contains('canvas-layer')) return;
    const p = screenToWorld(e.clientX, e.clientY);
    void createElementAt('note', { x: p.x - 20, y: p.y - 20 }, { edit: true });
  };

  const onDragOver = (e: DragEvent) => {
    const t = e.dataTransfer.types;
    if (t.includes(NEW_ITEM_MIME) || t.includes(PATHS_MIME) || t.includes(PRESET_MIME) || t.includes('Files') || t.includes('text/uri-list')) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    }
  };
  const onDrop = (e: DragEvent) => {
    const p = screenToWorld(e.clientX, e.clientY);
    const type = e.dataTransfer.getData(NEW_ITEM_MIME) as ElementType;
    if (type) {
      e.preventDefault();
      void createElementAt(type, { x: p.x - 20, y: p.y - 20 }, { edit: EDIT_ON_CREATE.has(type) });
      return;
    }
    const preset = e.dataTransfer.getData(PRESET_MIME);
    if (preset) {
      e.preventDefault();
      void startPresetById(preset, { x: p.x - 20, y: p.y - 20 });
      return;
    }
    const fromFolder = e.dataTransfer.getData(PATHS_MIME);
    if (fromFolder) {
      e.preventDefault();
      try {
        const paths = (JSON.parse(fromFolder) as unknown[]).filter((p): p is string => typeof p === 'string');
        void addPaths(paths, { x: p.x - 20, y: p.y - 20 }, { picturesAsFiles: !e.altKey });
      } catch {
        // not ours
      }
      return;
    }
    const files = Array.from(e.dataTransfer.files);
    if (files.length) {
      e.preventDefault();
      void dropFiles(files, p, e.altKey);
      return;
    }
    const uri = e.dataTransfer
      .getData('text/uri-list')
      .split(/\r?\n/)
      .find((l) => l && !l.startsWith('#'));
    const url = uri ? normalizeUrl(uri.trim()) : null;
    if (url) {
      e.preventDefault();
      addLinkCard(url, p);
    }
  };

  return (
    <div
      ref={ref}
      className={`canvas ${panning ? 'panning' : ''}`}
      data-testid="canvas"
      role="application"
      aria-label="Board canvas. Tab moves between cards, Enter edits, arrow keys move, the Menu key opens a card's menu."
      tabIndex={0}
      onPointerDown={onPointerDown}
      onPointerMove={(e) => (lastPointer = { x: e.clientX, y: e.clientY })}
      onPointerLeave={() => (lastPointer = null)}
      onDoubleClick={onDoubleClick}
      onContextMenu={(e) => {
        e.preventDefault();
        ui().select([]);
        ui().set({ contextMenu: { x: e.clientX, y: e.clientY, world: screenToWorld(e.clientX, e.clientY), targetId: null } });
      }}
      onDragOver={onDragOver}
      onDrop={onDrop}
      style={layers.base}
    >
      {layers.image && <div className="canvas-image" style={layers.image} />}
      {layers.overlay && <div className="canvas-overlay" style={{ backgroundImage: layers.overlay }} />}
      <div className="canvas-pattern" ref={patternRef} style={{ backgroundImage: layers.pattern ?? 'none' }} data-testid="canvas-pattern" />
      <div className="canvas-layer" ref={layerRef}>
        <LinesLayer />
        {visibleIds.map((id) => (
          <CanvasItem key={id} id={id} />
        ))}
      </div>
      {marquee && (
        <div
          className="marquee"
          style={{ left: marquee.x1 - size.left, top: marquee.y1 - size.top, width: marquee.x2 - marquee.x1, height: marquee.y2 - marquee.y1 }}
        />
      )}
      <DragOverlay originX={size.left} originY={size.top} />
    </div>
  );
}

interface Cull { x1: number; y1: number; x2: number; y2: number; zoom: number }

/** Visible world rectangle plus a generous margin. */
function cullRect(v: Viewport, w: number, h: number): Cull {
  const margin = Math.max(w, h) * 0.75 / v.zoom;
  const x1 = -v.x / v.zoom;
  const y1 = -v.y / v.zoom;
  return { x1: x1 - margin, y1: y1 - margin, x2: x1 + w / v.zoom + margin, y2: y1 + h / v.zoom + margin, zoom: v.zoom };
}

/** Recompute only when the visible area leaves the rendered area, or zoom changes a lot. */
function needsNewCull(c: Cull, v: Viewport, w: number, h: number): boolean {
  const x1 = -v.x / v.zoom;
  const y1 = -v.y / v.zoom;
  const x2 = x1 + w / v.zoom;
  const y2 = y1 + h / v.zoom;
  if (x1 < c.x1 || y1 < c.y1 || x2 > c.x2 || y2 > c.y2) return true;
  return v.zoom > c.zoom * 1.6 || v.zoom < c.zoom / 1.6;
}

export function isEditable(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  return t.isContentEditable || t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT';
}
