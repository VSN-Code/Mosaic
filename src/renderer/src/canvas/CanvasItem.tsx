import { nativeDoubleAfterTap } from './touch';
import { memo, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { measuredHeights, ui, useUi } from '../store/uiStore';
import { getBoard } from '../store/boardStore';
import { useElement } from '../cards/hooks';
import { CardContent, cardClass, isEditableType } from '../cards/CardContent';
import { LodContent } from '../cards/LodContent';
import { openLink } from '../cards/cardActions';
import { openFileCard } from '../files/fileActions';
import { openBoard } from '../actions';
import { colorProps, LabelChips, LockBadge, openCardMenu, useDimmed } from '../cards/decor';
import { CardBadges } from '../panels/DuePanels';
import { cardLabel } from '../a11y';

/** Below this zoom, cards are drawn as simple blocks (fast with thousands of cards). */
export const LOD_ZOOM = 0.4;
/** While drawing a board for export, every card is drawn in full at any zoom. */
let exportMode = false;
export const isExportMode = () => exportMode;
export const setExportMode = (on: boolean) => {
  exportMode = on;
};
import { onCardPointerDown, onResizePointerDown } from './drag';
import { startConnector } from './Lines';
import { observeHeight } from './measure';

/** Cards that are mostly a picture look the same at any zoom. */
const FULL_AT_ANY_ZOOM = new Set(['board', 'frame', 'image', 'sketch', 'swatch', 'comment', 'file', 'folder']);

/** A card placed directly on the canvas. */
export const CanvasItem = memo(function CanvasItem({ id }: { id: string }) {
  const el = useElement(id);
  const selected = useUi((s) => s.selection.includes(id));
  const editing = useUi((s) => s.editingId === id);
  const hidden = useUi((s) => !!s.drag?.ids.includes(id));
  const resize = useUi((s) => (s.resize?.id === id ? s.resize : null));
  const lod = useUi((s) => s.viewport.zoom < LOD_ZOOM);
  const single = useUi((s) => s.selection.length === 1);
  const dimmed = useDimmed(el);
  const dropInto = useUi((s) => s.drag?.target.kind === 'folder' && s.drag.target.folderId === id);
  // a comment pinned to a card that is being dragged moves with it
  const pin = useUi((s) => {
    const d = s.drag;
    const tid = el?.type === 'comment' && typeof el.content.targetId === 'string' ? el.content.targetId : null;
    if (!d || !tid || d.floating || d.target.kind !== 'canvas' || !d.ids.includes(tid) || d.ids.includes(id)) return null;
    return `${d.dx / s.viewport.zoom},${d.dy / s.viewport.zoom}`;
  });
  const prev = useRef<HTMLElement | null>(null);
  const ref = useCallback((node: HTMLDivElement | null) => {
    observeHeight(node, prev.current);
    prev.current = node;
  }, []);
  if (!el || el.location.section !== 'canvas') return null;
  const w = resize?.w ?? el.size.w;
  const h = resize ? resize.h : el.size.h;
  const simple = lod && !exportMode && !editing && !FULL_AT_ANY_ZOOM.has(el.type);
  const color = colorProps(el);
  return (
    <div
      ref={ref}
      className={`${cardClass(el)} on-canvas ${simple ? 'lod' : ''} ${selected ? 'selected' : ''} ${editing ? 'editing' : ''} ${el.locked ? 'locked' : ''} ${dimmed ? 'dimmed' : ''} ${dropInto ? 'drop-into' : ''}`}
      data-eid={id}
      data-canvas-card
      role="group"
      aria-roledescription="card"
      aria-label={cardLabel(el, null)}
      data-color={color['data-color']}
      style={{
        left: el.location.x + (pin ? Number(pin.split(',')[0]) : 0),
        top: el.location.y + (pin ? Number(pin.split(',')[1]) : 0),
        width: w,
        height: h ?? (simple ? measuredHeights.get(id) : undefined),
        // frames sit behind lines (-1,000,000), lines behind cards
        zIndex: editing ? 1_000_000 : el.type === 'frame' ? el.zIndex - 2_000_000 : el.zIndex,
        visibility: hidden ? 'hidden' : undefined,
        ...color.style
      }}
      onPointerDown={(e) => onCardPointerDown(e, id)}
      onContextMenu={(e) => openCardMenu(e, id)}
      onDoubleClick={(e) => {
        e.stopPropagation();
        if (nativeDoubleAfterTap(e)) return;
        if (isEditableType(el.type)) ui().setEditing(id);
        else if (el.type === 'link') openLink(el);
        else if (el.type === 'document') ui().set({ documentId: id });
        // zoomed far out a board card is drawn simplified: double-clicking it still opens the board
        else if (el.type === 'board' && typeof el.content.boardId === 'string') void openBoard(el.content.boardId);
        else if (el.type === 'file' || el.type === 'folder') openFileCard(el);
      }}
    >
      {simple ? <LodContent el={el} /> : <CardContent el={el} editing={editing} />}
      {!simple && <LabelChips labels={el.labels} />}
      {!simple && <CardBadges el={el} />}
      <LockBadge locked={el.locked} />
      {selected && single && !editing && !el.locked && (
        <div className="resize-handle no-drag-handle" onPointerDown={(e) => onResizePointerDown(e, id)} aria-hidden />
      )}
      {selected && single && !editing && el.type !== 'comment' && (
        <div
          className="connector-knob no-drag"
          title="Drag to draw an arrow to another card"
          data-testid="connector-knob"
          onPointerDown={(e) => startConnector(e, id)}
        />
      )}
    </div>
  );
});

const isFrame = (id: string) => getBoard()?.elements[id]?.type === 'frame';

/** Cards being dragged, drawn above everything (including the Unsorted tray). */
export function DragOverlay({ originX, originY }: { originX: number; originY: number }) {
  const drag = useUi((s) => s.drag);
  const vp = useUi((s) => s.viewport);
  if (!drag) return null;
  return createPortal(
    <div
      className="drag-overlay"
      style={{ transform: `translate(${originX + vp.x + drag.dx}px, ${originY + vp.y + drag.dy}px) scale(${vp.zoom})` }}
    >
      {[...drag.ids].sort((a, b) => Number(isFrame(b)) - Number(isFrame(a))).map((id) => (
        <DragGhost key={id} id={id} start={drag.starts[id]!} />
      ))}
    </div>,
    document.body
  );
}

function DragGhost({ id, start }: { id: string; start: { x: number; y: number } }) {
  const el = useElement(id);
  if (!el || el.type === 'line') return null; // lines are drawn moving in their own layer
  return (
    <div
      className={`${cardClass(el)} on-canvas ghost`}
      data-color={colorProps(el)['data-color']}
      style={{ left: start.x, top: start.y, width: el.size.w, height: el.size.h ?? undefined, ...colorProps(el).style }}
    >
      <CardContent el={el} editing={false} />
      <LabelChips labels={el.labels} />
    </div>
  );
}
