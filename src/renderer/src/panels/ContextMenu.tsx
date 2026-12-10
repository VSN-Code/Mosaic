import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { boardLabels } from '@shared/arrange';
import { updateElement } from '@shared/boardOps';
import { type BoardElement, type CoverRef, type ElementType, type FolderContent, type LineContent } from '@shared/model';
import { command, useBoardStore } from '../store/boardStore';
import { refreshLinkPreview } from '../media';
import { ui, useUi } from '../store/uiStore';
import { shownTheme } from '../themes/themeState';
import {
  alignSelection, bringSelectionToFront, copySelection, createElementAt, cutSelection, deleteSelection, distributeSelection,
  duplicateSelection, moveSelectionToUnsorted, openBoard, pasteFromMenu, selectAll, sendSelectionToBack, setColor, toggleLabel, toggleLock
} from '../actions';
import { zoomToFit } from '../canvas/viewport';
import { isEditableType } from '../cards/CardContent';
import { labelHue } from '../cards/decor';
import { onPhone } from '../platform';
import { addCommentTo, openLink } from '../cards/cardActions';
import { copyPath, elementPath, newFolderIn, openPath, renameCard, unknownRootOf } from '../files/fileActions';
import { COLUMN_STATUSES, cardDue, columnStatus, linkKey } from '@shared/boardIndex';
import { useIndex } from '../store/indexStore';
import { setColumnStatus } from '../cards/ColumnCard';
import { coverEverywhere, coverFromClipboard, coverFromPicker, setCardCover, setCoverEverywhere } from '../files/covers';

const ADDABLE: [ElementType, string][] = [
  ['note', 'Note'], ['todo', 'To-do list'], ['column', 'Column'], ['board', 'Board'], ['heading', 'Heading'],
  ['link', 'Link'], ['image', 'Image'], ['file', 'File…'], ['folder', 'Folder…'], ['line', 'Arrow'], ['table', 'Table'], ['sketch', 'Sketch'],
  ['swatch', 'Colour swatch'], ['document', 'Document'], ['comment', 'Comment'], ['frame', 'Frame']
];

function Item({ label, hint, onClick, danger, disabled }: { label: string; hint?: string; onClick(): void; danger?: boolean; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="menuitem"
      className={`menu-item ${danger ? 'danger' : ''}`}
      disabled={disabled}
      onClick={() => {
        ui().set({ contextMenu: null });
        onClick();
      }}
    >
      <span>{label}</span>
      {hint && <kbd>{hint}</kbd>}
    </button>
  );
}

function Section({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <div className="menu-section">
      {title && <div className="menu-title">{title}</div>}
      {children}
    </div>
  );
}

function setLineProps(ids: string[], patch: Partial<LineContent>) {
  command('Change line', (b) => {
    for (const id of ids) {
      const e = b.elements[id];
      if (e?.type === 'line') Object.assign(e.content, patch);
    }
  });
}

function LineSection({ ids, line }: { ids: string[]; line: LineContent }) {
  const opt = (label: string, on: boolean, patch: Partial<LineContent>) => (
    <button type="button" className={`menu-chip ${on ? 'on' : ''}`} aria-pressed={on} onClick={() => setLineProps(ids, patch)}>{label}</button>
  );
  return (
    <Section title="Line">
      <div className="menu-chips">
        {opt('← Start arrow', line.arrowStart, { arrowStart: !line.arrowStart })}
        {opt('End arrow →', line.arrowEnd, { arrowEnd: !line.arrowEnd })}
      </div>
      <div className="menu-chips">
        {opt('Solid', line.dash === 'solid', { dash: 'solid' })}
        {opt('Dashed', line.dash === 'dashed', { dash: 'dashed' })}
        {opt('Dotted', line.dash === 'dotted', { dash: 'dotted' })}
      </div>
      <div className="menu-chips">
        {opt('Straight', line.curve === 'straight', { curve: 'straight' })}
        {opt('Curved', line.curve === 'curved', { curve: 'curved' })}
      </div>
      <div className="menu-chips">
        {opt('Thin', line.width <= 1.5, { width: 1 })}
        {opt('Medium', line.width > 1.5 && line.width < 3.5, { width: 2 })}
        {opt('Thick', line.width >= 3.5, { width: 4 })}
      </div>
    </Section>
  );
}

function FileSection({ el }: { el: BoardElement }) {
  const path = elementPath(el);
  const root = unknownRootOf(el);
  const isFolder = el.type === 'folder';
  if (onPhone()) {
    return (
      <Section title={isFolder ? 'Folder' : 'File'}>
        <Item label="Copy path" hint="It’s on a computer" onClick={() => void copyPath(el)} />
      </Section>
    );
  }
  const c = el.content as unknown as FolderContent;
  if (root) {
    return (
      <Section title={isFolder ? 'Folder' : 'File'}>
        <Item label={`Tell Mosaic where ${root} is…`} onClick={() => ui().set({ rootPrompt: root })} />
      </Section>
    );
  }
  return (
    <Section title={isFolder ? 'Folder' : 'File'}>
      <Item label={isFolder ? 'Open in Explorer' : 'Open'} hint="Double-click" onClick={() => path && void openPath(path)} />
      {isFolder && <Item label="Open inside Mosaic" onClick={() => path && ui().set({ folderView: path })} />}
      {!isFolder && <Item label="Open with…" onClick={() => path && void window.mosaic.files.openWith(path)} />}
      <Item label="Show in Explorer" onClick={() => path && window.mosaic.files.showInFolder(path)} />
      <Item label="Copy path" onClick={() => void copyPath(el)} />
      {isFolder && <Item label={c.expanded ? 'Collapse' : 'Show what’s inside'} onClick={() => command('Expand folder', (b) => updateElement(b, el.id, { content: { expanded: !c.expanded } }))} />}
      {isFolder && <Item label={c.filter ? 'Edit smart folder…' : 'Make a smart folder…'} onClick={() => ui().set({ smartFilterId: el.id })} />}
      <Item label="Rename…" onClick={() => renameCard(el)} />
      {isFolder && <Item label="New folder inside…" onClick={() => newFolderIn(el)} />}
      <Item label="Find it again (relink)…" onClick={() => ui().set({ relinkId: el.id })} />
      <Item label="Details" onClick={() => ui().set({ propertiesId: el.id })} />
    </Section>
  );
}

function CoverSection({ el }: { el: BoardElement }) {
  const own = (el.content as { cover?: CoverRef | null }).cover ?? null;
  const path = elementPath(el);
  const shared = path ? coverEverywhere(path) : null;
  const sharedIsThis = !!own && !!shared && shared.asset === own.asset;
  return (
    <Section title="Cover">
      <Item label="Choose a picture…" onClick={() => void coverFromPicker(el.id)} />
      <Item label="Paste picture as cover" onClick={() => void coverFromClipboard(el.id)} />
      <Item label="Use a picture from this board…" onClick={() => ui().set({ coverPickId: el.id })} />
      {own && <Item label={own.fit === 'cover' ? 'Show whole picture' : 'Fill the cover'} onClick={() => setCardCover(el.id, { ...own, fit: own.fit === 'cover' ? 'contain' : 'cover' })} />}
      {own && <Item label="Reset cover" onClick={() => setCardCover(el.id, null)} />}
      {path && own && !sharedIsThis && <Item label="Use this cover everywhere for this file" onClick={() => void setCoverEverywhere(path, own).then(() => ui().showToast('Every card for this path will use this cover'))} />}
      {path && shared && <Item label="Stop using a cover everywhere" onClick={() => void setCoverEverywhere(path, null)} />}
    </Section>
  );
}

export function ContextMenu() {
  const menu = useUi((s) => s.contextMenu);
  const selection = useUi((s) => s.selection);
  const board = useBoardStore((s) => s.board);
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const [newLabel, setNewLabel] = useState('');
  const [addOpen, setAddOpen] = useState(false);
  const backlinks = useIndex((s) => s.backlinks);

  useLayoutEffect(() => {
    if (!menu || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    setPos({
      x: Math.min(menu.x, window.innerWidth - r.width - 8),
      y: Math.max(8, Math.min(menu.y, window.innerHeight - r.height - 8))
    });
  }, [menu, addOpen]);

  // keyboard users land on the first item
  useEffect(() => {
    if (!menu) return;
    const before = document.activeElement;
    const box = ref.current;
    box?.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)')?.focus({ preventScroll: true });
    // when the menu closes, keyboard focus goes back to the board
    return () => {
      // (unless something the menu opened, like a dialog, has taken focus)
      const now = document.activeElement;
      const free = !now || now === document.body || !!box?.contains(now);
      if (free && before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true });
    };
  }, [menu]);

  useEffect(() => {
    if (!menu) {
      setNewLabel('');
      setAddOpen(false);
      return;
    }
    const close = (e: Event) => {
      if (ref.current && e.target instanceof Node && ref.current.contains(e.target)) return;
      ui().set({ contextMenu: null });
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') ui().set({ contextMenu: null });
    };
    window.addEventListener('pointerdown', close, true);
    window.addEventListener('keydown', key, true);
    window.addEventListener('blur', close);
    return () => {
      window.removeEventListener('pointerdown', close, true);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('blur', close);
    };
  }, [menu]);

  if (!menu || !board) return null;
  const target = menu.targetId ? board.elements[menu.targetId] : undefined;
  const sel = selection.map((id) => board.elements[id]).filter((e) => !!e);
  const canvasSel = sel.filter((e) => e.location.section === 'canvas');
  const allLocked = sel.length > 0 && sel.every((e) => e.locked);
  const labels = boardLabels(board);
  const palette = shownTheme().palette;
  const close = () => ui().set({ contextMenu: null });

  return (
    <div
      ref={ref}
      className="context-menu"
      role="menu"
      aria-label={target ? 'Card actions' : 'Board actions'}
      style={{ left: pos.x || menu.x, top: pos.y || menu.y }}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key) || !ref.current) return;
        if (e.target instanceof HTMLInputElement) return;
        const items = [...ref.current.querySelectorAll<HTMLElement>('button:not(:disabled)')];
        if (!items.length) return;
        e.preventDefault();
        const i = items.indexOf(document.activeElement as HTMLElement);
        const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : (i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
        items[next]!.focus();
      }}
    >
      {target ? (
        <>
          <Section>
            {target.type === 'board' && typeof target.content.boardId === 'string' && (
              <Item label="Open board" onClick={() => void openBoard(target.content.boardId as string)} />
            )}
            {target.type === 'link' && <Item label="Open link in browser" onClick={() => openLink(target)} />}
            {target.type === 'link' && <Item label="Refresh preview" onClick={() => void refreshLinkPreview(target.id)} />}
            {target.type === 'document' && <Item label="Open document" onClick={() => ui().set({ documentId: target.id })} />}
            {target.type === 'image' && <Item label="Crop image…" onClick={() => ui().set({ cropId: target.id })} />}
            {target.type === 'comment' && (
              <Item
                label={target.content.resolved ? 'Reopen comment' : 'Resolve comment'}
                onClick={() => command('Resolve comment', (b) => updateElement(b, target.id, { content: { resolved: !target.content.resolved } }))}
              />
            )}
            {target.type === 'comment' && typeof target.content.targetId === 'string' && (
              <Item label="Unpin from card" onClick={() => command('Unpin comment', (b) => updateElement(b, target.id, { content: { targetId: null } }))} />
            )}
            {isEditableType(target.type) && sel.length === 1 && <Item label="Edit" hint="Enter" onClick={() => ui().setEditing(target.id)} />}
          </Section>
          {(target.type === 'file' || target.type === 'folder') && sel.length === 1 && <FileSection el={target} />}
          {(target.type === 'file' || target.type === 'folder' || target.type === 'board') && sel.length === 1 && <CoverSection el={target} />}
          {target.type === 'line' && <LineSection ids={sel.filter((e) => e.type === 'line').map((e) => e.id)} line={target.content as unknown as LineContent} />}
          <Section title="Colour">
            <div className="menu-swatches">
              <button type="button" className="menu-swatch none" title="No colour" aria-label="No colour" onClick={() => { setColor(null); close(); }} />
              {palette.map((c) => (
                <button key={c} type="button" className="menu-swatch" data-color={c} title={c} aria-label={`Colour ${c}`} onClick={() => { setColor(c); close(); }} />
              ))}
            </div>
          </Section>
          <Section title="Labels">
            <div className="menu-labels">
              {labels.map((l) => {
                const on = sel.every((e) => e.labels.includes(l));
                return (
                  <button key={l} type="button" className={`label-chip toggle ${on ? 'on' : ''}`} style={{ ['--h' as string]: labelHue(l) }} onClick={() => toggleLabel(l)} aria-pressed={on}>
                    {on ? '✓ ' : ''}{l}
                  </button>
                );
              })}
            </div>
            <input
              className="menu-input"
              placeholder="New label…"
              value={newLabel}
              aria-label="New label"
              onChange={(e) => setNewLabel(e.target.value)}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter' && newLabel.trim()) {
                  toggleLabel(newLabel.trim().slice(0, 40));
                  setNewLabel('');
                }
                if (e.key === 'Escape') close();
              }}
            />
          </Section>
          <Section>
            {target.type !== 'comment' && target.type !== 'line' && <Item label="Add comment" onClick={() => addCommentTo(target.id)} />}
            {target.type !== 'comment' && target.type !== 'line' && sel.length === 1 && (
              <Item label={cardDue(target) ? 'Change due date…' : 'Due date…'} onClick={() => ui().set({ dueEdit: { id: target.id, itemId: null } })} />
            )}
            {(backlinks[linkKey(board.id, target.id)]?.length ?? 0) > 0 && (
              <Item label={`Linked from ${backlinks[linkKey(board.id, target.id)]!.length}…`} onClick={() => ui().set({ backlinksId: target.id })} />
            )}
            <Item label={allLocked ? 'Unlock' : 'Lock'} onClick={toggleLock} />
            {canvasSel.length > 0 && <Item label="Bring to front" onClick={bringSelectionToFront} />}
            {canvasSel.length > 0 && <Item label="Send to back" onClick={sendSelectionToBack} />}
          </Section>
          {canvasSel.length >= 2 && (
            <Section title="Arrange">
              <div className="menu-grid">
                <button type="button" onClick={() => { alignSelection('left'); close(); }}>Align left</button>
                <button type="button" onClick={() => { alignSelection('hcenter'); close(); }}>Centre</button>
                <button type="button" onClick={() => { alignSelection('right'); close(); }}>Align right</button>
                <button type="button" onClick={() => { alignSelection('top'); close(); }}>Align top</button>
                <button type="button" onClick={() => { alignSelection('vcenter'); close(); }}>Middle</button>
                <button type="button" onClick={() => { alignSelection('bottom'); close(); }}>Align bottom</button>
                <button type="button" disabled={canvasSel.length < 3} onClick={() => { distributeSelection('h'); close(); }}>Space across</button>
                <button type="button" disabled={canvasSel.length < 3} onClick={() => { distributeSelection('v'); close(); }}>Space down</button>
              </div>
            </Section>
          )}
          {target.type === 'column' && sel.length === 1 && (
            <Section title="Status (kanban)">
              <div className="menu-grid status-grid">
                <button type="button" aria-pressed={!columnStatus(target)} onClick={() => { setColumnStatus(target.id, null); close(); }}>None</button>
                {COLUMN_STATUSES.map((s) => (
                  <button key={s.value} type="button" aria-pressed={columnStatus(target) === s.value} data-testid={`status-${s.value}`} onClick={() => { setColumnStatus(target.id, s.value); close(); }}>{s.label}</button>
                ))}
              </div>
            </Section>
          )}
          <Section>
            <Item label="Duplicate" hint="Ctrl+D" onClick={duplicateSelection} />
            <Item label="Save as preset…" onClick={() => ui().set({ contextMenu: null, savePreset: 'selection' })} />
            <Item label="Copy" hint="Ctrl+C" onClick={() => copySelection()} />
            <Item label="Cut" hint="Ctrl+X" onClick={() => void cutSelection()} />
            {target.location.section !== 'unsorted' && <Item label="Move to Unsorted" onClick={moveSelectionToUnsorted} />}
            <Item label="Move to trash" hint="Del" danger disabled={allLocked} onClick={() => void deleteSelection()} />
          </Section>
        </>
      ) : (
        <>
          <Section>
            <Item label="Paste" hint="Ctrl+V" onClick={() => void pasteFromMenu(menu.world)} />
            <button type="button" className="menu-item" aria-expanded={addOpen} onClick={() => setAddOpen((v) => !v)}>
              <span>Add here</span>
              <span className="muted">{addOpen ? '▾' : '▸'}</span>
            </button>
            {addOpen && (
              <div className="menu-grid">
                {ADDABLE.filter(([t]) => !onPhone() || (t !== 'file' && t !== 'folder')).map(([t, label]) => (
                  <button key={t} type="button" onClick={() => { close(); void createElementAt(t, menu.world, { edit: true }); }}>{label}</button>
                ))}
              </div>
            )}
          </Section>
          <Section>
            <Item label="Select all" hint="Ctrl+A" onClick={selectAll} />
            <Item label="Zoom to fit" hint="Ctrl+1" onClick={zoomToFit} />
            <Item label={useUi.getState().snapToGrid ? 'Turn snap to grid off' : 'Turn snap to grid on'} hint="G" onClick={() => {
              const on = !ui().snapToGrid;
              ui().set({ snapToGrid: on });
              void window.mosaic.settings.update({ snapToGrid: on });
            }} />
            <Item label="Board history…" onClick={() => ui().set({ historyOpen: true })} />
          </Section>
          <Section>
            <Item label="Due soon…" onClick={() => ui().set({ dueOpen: true })} />
            <Item label="Projects overview…" onClick={() => ui().set({ projectsOpen: true })} />
          </Section>
          <Section>
            <Item label="Add a preset here…" onClick={() => ui().set({ contextMenu: null, presetsOpen: true, presetAt: menu.world })} />
            <Item label="Save board as preset…" onClick={() => ui().set({ contextMenu: null, savePreset: 'board' })} />
            <Item label="Share and export…" onClick={() => ui().set({ contextMenu: null, shareOpen: true })} />
            {!onPhone() && <Item label="Import from Milanote…" onClick={() => ui().set({ contextMenu: null, importOpen: true })} />}
          </Section>
          <Section>
            <Item label="Board background…" onClick={() => ui().set({ contextMenu: null, boardBgOpen: true })} />
            <Item label="Themes…" onClick={() => ui().set({ contextMenu: null, themesOpen: true })} />
          </Section>
        </>
      )}
    </div>
  );
}
