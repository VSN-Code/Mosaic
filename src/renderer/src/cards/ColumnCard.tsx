import { memo, useState } from 'react';
import { updateElement } from '@shared/boardOps';
import type { BoardElement } from '@shared/model';
import { command } from '../store/boardStore';
import { ui, useUi } from '../store/uiStore';
import { onCardPointerDown } from '../canvas/drag';
import { useColumnChildIds, useElement } from './hooks';
import { CardContent, cardClass, isEditableType } from './CardContent';
import { takeTypeahead } from '../editor/typeahead';
import { colorProps, LabelChips, LockBadge, openCardMenu, useDimmed } from './decor';
import { CardBadges } from '../panels/DuePanels';
import { cardLabel } from '../a11y';
import { COLUMN_STATUSES, columnStatus, type ColumnStatus } from '@shared/boardIndex';

/** Sets (or with null clears) a column's kanban status. */
export function setColumnStatus(id: string, status: ColumnStatus | null): void {
  command(status ? 'Set column status' : 'Clear column status', (b) => {
    const col = b.elements[id];
    if (!col || col.type !== 'column') return;
    if (status) col.content.status = status;
    else delete col.content.status;
    col.updatedAt = new Date().toISOString();
  });
}

const nextStatus = (s: ColumnStatus | null): ColumnStatus | null =>
  s === null ? 'todo' : s === 'todo' ? 'doing' : s === 'doing' ? 'done' : null;

export const ColumnBody = memo(function ColumnBody({ el, editing }: { el: BoardElement; editing: boolean }) {
  const childIds = useColumnChildIds(el.id);
  const dropIndex = useUi((s) => (s.drag?.target.kind === 'column' && s.drag.target.columnId === el.id ? s.drag.target.index : -1));
  const dragging = useUi((s) => s.drag?.ids);
  const title = (el.content.title as string) ?? '';
  const collapsed = !!el.content.collapsed;
  const status = columnStatus(el);
  const [localTitle, setLocalTitle] = useState<string | null>(null);

  const visible = dragging ? childIds.filter((id) => !dragging.includes(id)) : childIds;

  return (
    <div className="column" data-drop-column={el.id}>
      <div className="column-header">
        {editing ? (
          <input
            className="column-title-input"
            autoFocus
            ref={(node) => {
              if (!node) return;
              const keys = takeTypeahead().filter((k) => k.length === 1).join('');
              if (keys) {
                const v = title + keys;
                setLocalTitle(v);
                command('Rename column', (b) => updateElement(b, el.id, { content: { title: v } }), { coalesceKey: `col:${el.id}` });
              }
            }}
            placeholder="Column title"
            value={localTitle ?? title}
            onPointerDown={(e) => e.stopPropagation()}
            onChange={(e) => {
              setLocalTitle(e.target.value);
              command('Rename column', (b) => updateElement(b, el.id, { content: { title: e.target.value } }), { coalesceKey: `col:${el.id}` });
            }}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter' || e.key === 'Escape') ui().setEditing(null);
            }}
            onBlur={() => {
              setLocalTitle(null);
              if (ui().editingId === el.id) ui().setEditing(null);
            }}
            aria-label="Column title"
          />
        ) : (
          <div className={`column-title ${title ? '' : 'placeholder'}`}>{title || 'Untitled column'}</div>
        )}
        {status && (
          <button
            type="button"
            className={`status-pill no-drag ${status}`}
            data-testid="column-status"
            title="Column status — click to change"
            aria-label={`Status: ${COLUMN_STATUSES.find((x) => x.value === status)?.label}. Click to change`}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              setColumnStatus(el.id, nextStatus(status));
            }}
          >
            {COLUMN_STATUSES.find((x) => x.value === status)?.label}
          </button>
        )}
        <span className="column-count" aria-label={`${childIds.length} cards`}>{childIds.length}</span>
        <button
          type="button"
          className="icon-btn no-drag"
          title={collapsed ? 'Expand column' : 'Collapse column'}
          aria-label={collapsed ? 'Expand column' : 'Collapse column'}
          onClick={(e) => {
            e.stopPropagation();
            command(collapsed ? 'Expand column' : 'Collapse column', (b) => updateElement(b, el.id, { content: { collapsed: !collapsed } }));
          }}
        >
          {collapsed ? '▸' : '▾'}
        </button>
      </div>
      {!collapsed && (
        <div className="column-body">
          {visible.map((id, i) => (
            <div key={id} className="column-slot">
              {dropIndex === i && <div className="drop-line" />}
              <ColumnChild id={id} />
            </div>
          ))}
          {dropIndex >= visible.length && <div className="drop-line" />}
          {visible.length === 0 && dropIndex < 0 && <div className="column-empty">Drag cards here</div>}
        </div>
      )}
      {collapsed && dropIndex >= 0 && <div className="drop-line" />}
    </div>
  );
});

const ColumnChild = memo(function ColumnChild({ id }: { id: string }) {
  const el = useElement(id);
  const selected = useUi((s) => s.selection.includes(id));
  const editing = useUi((s) => s.editingId === id);
  const dimmed = useDimmed(el);
  if (!el) return null;
  const color = colorProps(el);
  return (
    <div
      className={`${cardClass(el)} in-column ${selected ? 'selected' : ''} ${editing ? 'editing' : ''} ${dimmed ? 'dimmed' : ''}`}
      data-eid={id}
      data-column-child
      role="group"
      aria-roledescription="card"
      aria-label={cardLabel(el, null)}
      data-color={color['data-color']}
      style={color.style}
      onPointerDown={(e) => onCardPointerDown(e, id)}
      onContextMenu={(e) => openCardMenu(e, id)}
      onDoubleClick={(e) => {
        e.stopPropagation();
        if (isEditableType(el.type)) ui().setEditing(id);
      }}
    >
      <CardContent el={el} editing={editing} inColumn />
      <LabelChips labels={el.labels} />
      <CardBadges el={el} />
      <LockBadge locked={el.locked} />
    </div>
  );
});
