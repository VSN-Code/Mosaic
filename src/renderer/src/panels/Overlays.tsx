import { useEffect, useState } from 'react';
import type { TrashEntrySummary } from '@shared/api';
import { useUi } from '../store/uiStore';
import { restoreTrashEntry, TRASH_CHANGED } from '../actions';
import { Icon } from './Icon';

export const SHORTCUTS: [string, string][] = [
  ['Double-click empty space', 'New note'],
  ['N / C / B', 'New note / column / board'],
  ['T / H / I / K', 'New to-do / heading / image / link'],
  ['L / D / F', 'New line / sketch / frame'],
  ['Right-click', 'Card or board menu (colours, labels, align…)'],
  ['Ctrl+L', 'Lock / unlock selection'],
  ['Ctrl+] / Ctrl+[', 'Bring to front / Send to back'],
  ['Enter', 'Edit selected card'],
  ['Esc', 'Stop editing / clear selection'],
  ['Ctrl+Z / Ctrl+Y', 'Undo / Redo'],
  ['Ctrl+C / Ctrl+X / Ctrl+V', 'Copy / Cut / Paste (also between boards)'],
  ['Ctrl+D', 'Duplicate'],
  ['Delete', 'Move to trash'],
  ['Ctrl+A', 'Select everything'],
  ['Arrow keys (+Shift)', 'Nudge selection'],
  ['Space + drag, middle-drag, scroll', 'Pan'],
  ['Ctrl + scroll, pinch', 'Zoom'],
  ['Ctrl+0 / Ctrl+1', 'Zoom 100% / Zoom to fit'],
  ['Ctrl+= / Ctrl+−', 'Zoom in / out'],
  ['Alt+← / Alt+→', 'Back / Forward between boards'],
  ['U', 'Show/hide Unsorted tray'],
  ['G', 'Snap to grid on/off'],
  ['Shift-click, drag a box', 'Select several cards'],
  ['Ctrl+K', 'Search everything (boards, cards, files, actions)'],
  ['Ctrl+F / Ctrl+P', 'Search boards and cards / files'],
  ['Ctrl+Shift+P', 'Find an action by name'],
  ['Ctrl+,', 'Settings'],
  ['[[ (in a note)', 'Link to another board or card'],
  ['Tab / Shift+Tab', 'Step through the cards'],
  ['Menu key / Shift+F10', 'Menu of the selected card'],
  ['F11', 'Focus mode (only the board)'],
  ['Ctrl+Alt+Space (anywhere)', 'Quick capture (changeable in Settings)'],
  ['Ctrl+Alt+S (anywhere)', 'Screenshot to board (changeable in Settings)'],
  ['?', 'This list']
];

export function Modal({ title, onClose, children, wide }: { title: string; onClose(): void; children: React.ReactNode; wide?: boolean }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onPointerDown={onClose}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} onPointerDown={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>{title}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <Icon name="close" />
          </button>
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

export function ShortcutsOverlay() {
  const open = useUi((s) => s.shortcutsOpen);
  const set = useUi((s) => s.set);
  if (!open) return null;
  return (
    <Modal title="Keyboard shortcuts" onClose={() => set({ shortcutsOpen: false })}>
      <table className="shortcuts">
        <tbody>
          {SHORTCUTS.map(([k, v]) => (
            <tr key={k}>
              <td><kbd>{k}</kbd></td>
              <td>{v}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Modal>
  );
}

export function TrashPanel() {
  const open = useUi((s) => s.trashOpen);
  const set = useUi((s) => s.set);
  const [items, setItems] = useState<TrashEntrySummary[] | null>(null);
  useEffect(() => {
    if (!open) {
      setItems(null);
      return;
    }
    const load = () => void window.mosaic.trash.list().then(setItems);
    load();
    window.addEventListener(TRASH_CHANGED, load);
    return () => window.removeEventListener(TRASH_CHANGED, load);
  }, [open]);
  if (!open) return null;
  return (
    <Modal title="Trash" onClose={() => set({ trashOpen: false })}>
      <p className="muted small">Deleted cards wait here for 30 days, then are cleared automatically.</p>
      {items === null && <p className="muted">Loading…</p>}
      {items?.length === 0 && <p className="muted">The trash is empty.</p>}
      <ul className="trash-list">
        {items?.map((t) => (
          <li key={t.id}>
            <div>
              <div className="trash-preview">{t.preview || `${t.count} card(s)`}</div>
              <div className="muted small">
                {`${t.count === 1 ? '1 card' : `${t.count} cards`} from “${t.boardTitle || 'a board'}” · ${new Date(t.deletedAt).toLocaleString()}`}
              </div>
            </div>
            <button
              type="button"
              className="btn"
              onClick={async () => {
                await restoreTrashEntry(t.id);
                setItems((cur) => cur?.filter((x) => x.id !== t.id) ?? null);
              }}
            >
              Restore
            </button>
          </li>
        ))}
      </ul>
    </Modal>
  );
}

export function Toast() {
  const toast = useUi((s) => s.toast);
  const action = useUi((s) => s.toastAction);
  if (!toast) return null;
  return (
    <div className="toast" role="status">
      {toast}
      {action && (
        <button
          type="button"
          className="toast-action"
          onClick={() => {
            useUi.setState({ toast: null, toastAction: null });
            action.run();
          }}
        >
          {action.label}
        </button>
      )}
    </div>
  );
}
