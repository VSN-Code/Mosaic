import { memo, useEffect, useRef, useState, type PointerEvent as RPE } from 'react';
import { create } from 'zustand';
import { addElements, makeElement, syncLineBox, updateElement } from '@shared/boardOps';
import {
  arrowHead, canvasBox, centerOf, borderPoint, endDirections, endpointFor, linePath, midPoint, resolveLine,
  type Box, type Pt
} from '@shared/lineGeom';
import type { Board, BoardElement, LineContent } from '@shared/model';
import { command, getBoard, useBoardStore } from '../store/boardStore';
import { ui, useUi } from '../store/uiStore';
import { openCardMenu } from '../cards/decor';
import { takeTypeahead } from '../editor/typeahead';
import { onCardPointerDown } from './drag';
import { useHeightsVersion } from './measure';
import { elementHeight, screenToWorld } from './viewport';

/** A line being drawn from a card's connector knob, or an end being dragged. */
interface DraftState {
  draft: { fromId: string; p: Pt; hover: string | null } | null;
  endDrag: { id: string; which: 'from' | 'to'; p: Pt; hover: string | null } | null;
}
export const useLineDraft = create<DraftState>(() => ({ draft: null, endDrag: null }));

/** Line colours come from the theme's ink colours (with the standard ones as a fallback). */
export const LINE_COLORS: Record<string, string> = {
  red: 'var(--ink-red, #ff7b7b)', orange: 'var(--ink-orange, #ffad66)', yellow: 'var(--ink-yellow, #f5d76e)', green: 'var(--ink-green, #6fd48f)',
  teal: 'var(--ink-teal, #5fd0cf)', blue: 'var(--ink-blue, #6ea8ff)', purple: 'var(--ink-purple, #b190ff)', pink: 'var(--ink-pink, #ff8fcf)',
  grey: 'var(--ink-grey, #9a9ba3)'
};
export function lineColor(el: BoardElement): string {
  const c = el.style.color;
  if (c && LINE_COLORS[c]) return LINE_COLORS[c];
  if (c && /^#[0-9a-f]{3,8}$/i.test(c)) return c;
  return 'var(--line-default)';
}

/** The card (if any) under a screen point, ignoring lines. */
function cardAt(clientX: number, clientY: number, exclude?: string): string | null {
  for (const n of document.elementsFromPoint(clientX, clientY)) {
    if (!(n instanceof HTMLElement)) continue;
    const card = n.closest<HTMLElement>('[data-canvas-card]');
    const id = card?.dataset.eid;
    if (id && id !== exclude) return id;
  }
  return null;
}

function trackPointer(onMove: (e: PointerEvent) => void, onUp: (e: PointerEvent) => void): void {
  const up = (e: PointerEvent) => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', up);
    onUp(e);
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', up);
}

/** Drag from the round knob on a selected card to draw a connecting arrow. */
export function startConnector(ev: RPE, fromId: string): void {
  if (ev.button !== 0) return;
  ev.preventDefault();
  ev.stopPropagation();
  const sx = ev.clientX;
  const sy = ev.clientY;
  let moved = false;
  trackPointer(
    (e) => {
      if (!moved && Math.hypot(e.clientX - sx, e.clientY - sy) < 5) return;
      moved = true;
      useLineDraft.setState({ draft: { fromId, p: screenToWorld(e.clientX, e.clientY), hover: cardAt(e.clientX, e.clientY, fromId) } });
    },
    (e) => {
      useLineDraft.setState({ draft: null });
      const board = getBoard();
      const from = board?.elements[fromId];
      if (!moved || !board || !from) return;
      const p = screenToWorld(e.clientX, e.clientY);
      const hover = cardAt(e.clientX, e.clientY, fromId);
      const fromBox = canvasBox(board, fromId, elementHeight);
      const toBox = hover ? canvasBox(board, hover, elementHeight) : null;
      const content: LineContent = {
        from: endpointFor(fromId, fromBox ? centerOf(fromBox) : p),
        to: endpointFor(hover, toBox ? centerOf(toBox) : p),
        dash: 'solid', curve: 'straight', arrowStart: false, arrowEnd: true, label: '', color: null, width: 2
      };
      addLine(board, content);
    }
  );
}

export function addLine(board: Board, content: LineContent): string {
  const el = makeElement(board, { type: 'line', content: content as unknown as Record<string, unknown>, location: { x: 0, y: 0 } });
  syncLineBox(el);
  command('Add line', (b) => addElements(b, [el]));
  ui().select([el.id]);
  return el.id;
}

function startEndDrag(ev: RPE, id: string, which: 'from' | 'to'): void {
  if (ev.button !== 0) return;
  ev.preventDefault();
  ev.stopPropagation();
  trackPointer(
    (e) => useLineDraft.setState({ endDrag: { id, which, p: screenToWorld(e.clientX, e.clientY), hover: cardAt(e.clientX, e.clientY) } }),
    (e) => {
      const d = useLineDraft.getState().endDrag;
      useLineDraft.setState({ endDrag: null });
      const board = getBoard();
      if (!d || !board) return;
      const hover = cardAt(e.clientX, e.clientY);
      const box = hover ? canvasBox(board, hover, elementHeight) : null;
      const end = endpointFor(box ? hover : null, box ? centerOf(box) : screenToWorld(e.clientX, e.clientY));
      command('Move line end', (b) => {
        const l = b.elements[id];
        if (!l) return;
        (l.content as unknown as LineContent)[which] = end;
        syncLineBox(l);
      });
    }
  );
}

interface Offsets { ids: Set<string>; dx: number; dy: number }

function useDragOffsets(): Offsets | null {
  const drag = useUi((s) => s.drag);
  const zoom = useUi((s) => s.viewport.zoom);
  if (!drag || drag.floating || drag.target.kind !== 'canvas') return null;
  return { ids: new Set(drag.ids), dx: drag.dx / zoom, dy: drag.dy / zoom };
}

/** All lines and arrows of the board, drawn behind the cards. */
export function LinesLayer() {
  const elements = useBoardStore((s) => s.board?.elements);
  const board = useBoardStore((s) => s.board);
  const offsets = useDragOffsets();
  const zoom = useUi((s) => s.viewport.zoom);
  const { draft, endDrag } = useLineDraft();
  useHeightsVersion();
  if (!elements || !board) return null;
  const lines = Object.values(elements)
    .filter((e) => e.type === 'line' && e.location.section === 'canvas')
    .sort((a, b) => a.zIndex - b.zIndex);
  const boxOf = (id: string): Box | null =>
    canvasBox(board, id, elementHeight, offsets?.ids.has(id) ? { x: offsets.dx, y: offsets.dy } : undefined);

  let draftPath: string | null = null;
  if (draft) {
    const fb = boxOf(draft.fromId);
    const tb = draft.hover ? boxOf(draft.hover) : null;
    if (fb) {
      const target = tb ? centerOf(tb) : draft.p;
      const a = borderPoint(fb, target);
      const b = tb ? borderPoint(tb, centerOf(fb)) : draft.p;
      draftPath = `M${a.x},${a.y} L${b.x},${b.y}`;
    }
  }
  return (
    <>
      <svg className="lines-layer" width="1" height="1" aria-hidden={lines.length === 0}>
        {lines.map((l) => (
          <LineView key={l.id} el={l} boxOf={boxOf} shift={offsets?.ids.has(l.id) ? offsets : null} endDrag={endDrag?.id === l.id ? endDrag : null} zoom={zoom} />
        ))}
        {draftPath && <path d={draftPath} className="line-draft" strokeWidth={2 / Math.max(zoom, 0.2)} />}
      </svg>
      {lines.map((l) => (
        <LineLabel key={l.id} el={l} boxOf={boxOf} shift={offsets?.ids.has(l.id) ? offsets : null} />
      ))}
    </>
  );
}

function geometry(el: BoardElement, boxOf: (id: string) => Box | null, shift: Offsets | null, endDrag?: DraftState['endDrag']) {
  const c = el.content as unknown as LineContent;
  let content = c;
  if (shift) {
    // the line itself is being dragged: move its loose ends with it
    const move = (e: LineContent['from']) => (e.elementId ? e : { ...e, x: e.x + shift.dx, y: e.y + shift.dy });
    content = { ...c, from: move(c.from), to: move(c.to) };
  }
  if (endDrag) {
    const hb = endDrag.hover ? boxOf(endDrag.hover) : null;
    content = { ...content, [endDrag.which]: { elementId: hb ? endDrag.hover : null, x: hb ? centerOf(hb).x : endDrag.p.x, y: hb ? centerOf(hb).y : endDrag.p.y } };
  }
  const { a, b } = resolveLine(content, boxOf);
  return { c: content, a, b };
}

const LineView = memo(function LineView({ el, boxOf, shift, endDrag, zoom }: {
  el: BoardElement; boxOf: (id: string) => Box | null; shift: Offsets | null; endDrag: DraftState['endDrag']; zoom: number;
}) {
  const selected = useUi((s) => s.selection.includes(el.id));
  const single = useUi((s) => s.selection.length === 1);
  const dimmed = useUi((s) => !!s.labelFilter && !el.labels.includes(s.labelFilter));
  const { c, a, b } = geometry(el, boxOf, shift, endDrag);
  const w = Math.max(1, Math.min(12, c.width || 2));
  const d = linePath(a, b, c.curve);
  const color = lineColor(el);
  const dir = endDirections(a, b, c.curve);
  const head = 5 + w * 2.5;
  const dash = c.dash === 'dashed' ? `${w * 4} ${w * 3}` : c.dash === 'dotted' ? `0.1 ${w * 2.6}` : undefined;
  const handleR = 6 / Math.max(zoom, 0.25);
  return (
    <g className={`line ${dimmed ? 'dimmed' : ''}`} style={{ color }}>
      {selected && <path d={d} className="line-selected" strokeWidth={w + 6} />}
      <path
        d={d}
        className="line-stroke"
        stroke="currentColor"
        strokeWidth={w}
        strokeDasharray={dash}
        strokeLinecap={c.dash === 'dotted' ? 'round' : 'butt'}
        data-line
        data-eid={el.id}
      />
      {c.arrowEnd && <path d={arrowHead(b, dir.fromB, head)} fill="currentColor" />}
      {c.arrowStart && <path d={arrowHead(a, dir.fromA, head)} fill="currentColor" />}
      <path
        d={d}
        className="line-hit"
        strokeWidth={Math.max(14, w + 10) / Math.max(zoom, 0.3)}
        data-testid="line-hit"
        onPointerDown={(e) => onCardPointerDown(e, el.id)}
        onContextMenu={(e) => openCardMenu(e, el.id)}
        onDoubleClick={(e) => {
          e.stopPropagation();
          ui().select([el.id]);
          ui().setEditing(el.id);
        }}
      />
      {selected && single && !el.locked && !shift && (
        <>
          <circle cx={a.x} cy={a.y} r={handleR} className="line-end" strokeWidth={2 / Math.max(zoom, 0.25)} onPointerDown={(e) => startEndDrag(e, el.id, 'from')} data-testid="line-end-from" />
          <circle cx={b.x} cy={b.y} r={handleR} className="line-end" strokeWidth={2 / Math.max(zoom, 0.25)} onPointerDown={(e) => startEndDrag(e, el.id, 'to')} data-testid="line-end-to" />
        </>
      )}
    </g>
  );
});

function LineLabel({ el, boxOf, shift }: { el: BoardElement; boxOf: (id: string) => Box | null; shift: Offsets | null }) {
  const editing = useUi((s) => s.editingId === el.id);
  const { c, a, b } = geometry(el, boxOf, shift);
  const m = midPoint(a, b, c.curve);
  const ref = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState(c.label);
  useEffect(() => {
    if (!editing) return;
    const typed = takeTypeahead().filter((k) => k.length === 1).join('');
    setDraft(c.label + typed);
    ref.current?.focus();
  }, [editing]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!editing && !c.label) return null;
  const save = () => {
    if (draft !== c.label) command('Edit line label', (bd) => updateElement(bd, el.id, { content: { label: draft.slice(0, 200) } }));
    if (ui().editingId === el.id) ui().setEditing(null);
  };
  return (
    <div className="line-label" style={{ left: m.x, top: m.y, color: lineColor(el) }}>
      {editing ? (
        <input
          ref={ref}
          value={draft}
          size={Math.max(6, draft.length + 1)}
          placeholder="Label"
          aria-label="Line label"
          onChange={(e) => setDraft(e.target.value)}
          onFocus={() => {
            // keys typed while the box was opening
            const typed = takeTypeahead().filter((k) => k.length === 1).join('');
            if (typed) setDraft((d) => d + typed);
          }}
          onPointerDown={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter') save();
            if (e.key === 'Escape') ui().setEditing(null);
          }}
          onBlur={save}
        />
      ) : (
        <span
          onPointerDown={(e) => onCardPointerDown(e, el.id)}
          onDoubleClick={(e) => {
            e.stopPropagation();
            ui().setEditing(el.id);
          }}
        >
          {c.label}
        </span>
      )}
    </div>
  );
}
