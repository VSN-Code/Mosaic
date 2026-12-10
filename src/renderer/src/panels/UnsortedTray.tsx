import { memo } from 'react';
import { ui, useUi } from '../store/uiStore';
import { useElement, useUnsortedIds } from '../cards/hooks';
import { CardContent, cardClass } from '../cards/CardContent';
import { onCardPointerDown } from '../canvas/drag';
import { colorProps, LabelChips, openCardMenu } from '../cards/decor';
import { CardBadges } from './DuePanels';

/** Side tray for loose items (like Milanote's Unsorted). Drag cards in and out. */
export function UnsortedTray() {
  const ids = useUnsortedIds();
  const dropIndex = useUi((s) => (s.drag?.target.kind === 'unsorted' ? s.drag.target.index : -1));
  const dragging = useUi((s) => s.drag?.ids);
  const visible = dragging ? ids.filter((id) => !dragging.includes(id)) : ids;
  return (
    <aside className={`tray ${dropIndex >= 0 ? 'drop-active' : ''}`} data-drop="unsorted" aria-label="Unsorted">
      <div className="tray-header">
        <span>Unsorted</span>
        <span className="column-count">{ids.length}</span>
      </div>
      <div className="tray-body">
        {visible.map((id, i) => (
          <div key={id}>
            {dropIndex === i && <div className="drop-line" />}
            <TrayItem id={id} />
          </div>
        ))}
        {dropIndex >= visible.length && <div className="drop-line" />}
        {visible.length === 0 && dropIndex < 0 && <p className="tray-empty">Drop cards here to park them for later.</p>}
      </div>
    </aside>
  );
}

const TrayItem = memo(function TrayItem({ id }: { id: string }) {
  const el = useElement(id);
  const selected = useUi((s) => s.selection.includes(id));
  const editing = useUi((s) => s.editingId === id);
  if (!el) return null;
  const color = colorProps(el);
  return (
    <div
      className={`${cardClass(el)} in-tray ${selected ? 'selected' : ''} ${editing ? 'editing' : ''}`}
      data-eid={id}
      data-tray-item
      data-color={color['data-color']}
      style={color.style}
      onPointerDown={(e) => onCardPointerDown(e, id)}
      onContextMenu={(e) => openCardMenu(e, id)}
      onDoubleClick={(e) => {
        e.stopPropagation();
        if (el.type === 'note') ui().setEditing(id);
      }}
    >
      <CardContent el={el} editing={editing && el.type === 'note'} inColumn />
      {el.type === 'column' && <div className="rich"><strong>{(el.content.title as string) || 'Untitled column'}</strong></div>}
      <LabelChips labels={el.labels} />
      <CardBadges el={el} />
    </div>
  );
});
