import type { ElementType } from '@shared/model';
import { useBoardStore } from './store/boardStore';
import { ui } from './store/uiStore';
import {
  copySelection, cutSelection, deleteSelection, duplicateSelection, goBack, goForward, nudgeSelection, pasteFromEvent,
  placeAtCenter, selectAll, toggleLock, bringSelectionToFront, sendSelectionToBack
} from './actions';
import { isEditable, lastCanvasPointer } from './canvas/Canvas';
import { openMenuForSelection, stepSelection } from './a11y';

/** Focus is on the board itself (not a button, field or panel). */
const onBoard = (t: EventTarget | null) => t === document.body || (t instanceof HTMLElement && t.classList.contains('canvas'));
import { zoomBy, zoomTo100, zoomToFit } from './canvas/viewport';
import { clearTypeahead, pushTypeahead } from './editor/typeahead';
import { isEditableType } from './cards/CardContent';

function modalOpen(): boolean {
  const s = ui();
  return (
    s.trashOpen || s.shortcutsOpen || s.historyOpen || s.settingsOpen || s.opsOpen || s.searchOpen ||
    !!s.documentId || !!s.cropId || !!s.prompt || !!s.contextMenu || !!s.folderView || !!s.rootPrompt ||
    !!s.relinkId || !!s.propertiesId || !!s.confirm || !!s.smartFilterId || !!s.coverPickId ||
    s.presetsOpen || !!s.presetForm || !!s.savePreset || s.shareOpen || s.themesOpen || s.boardBgOpen ||
    s.dueOpen || !!s.dueEdit || s.projectsOpen || !!s.backlinksId || s.importOpen || s.welcomeOpen
  );
}

/** Focus mode: everything but the board is hidden, and the window goes full screen. */
export function toggleFocusMode(on = !ui().focusMode): void {
  ui().set({ focusMode: on });
  if (on && !document.fullscreenElement) void document.documentElement.requestFullscreen().catch(() => undefined);
  if (!on && document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
  if (on) ui().showToast('Focus mode. Press F11 or Esc to bring everything back.');
}

export function installKeyboard(): () => void {
  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented || isEditable(e.target) || modalOpen()) return;
    const ctrl = e.ctrlKey || e.metaKey;
    const st = ui();
    const board = useBoardStore.getState();
    const k = e.key;
    const handled = () => e.preventDefault();

    // An editor is opening but doesn't have focus yet: keep the keystrokes for it.
    if (st.editingId && !ctrl && !e.altKey) {
      if (k === 'Escape') {
        clearTypeahead();
        st.setEditing(null);
        return;
      }
      if (k.length === 1 || k === 'Enter' || k === 'Backspace') {
        handled();
        pushTypeahead(k);
        return;
      }
    }

    if (ctrl && !e.shiftKey && k.toLowerCase() === 'z') return handled(), board.undo();
    if ((ctrl && k.toLowerCase() === 'y') || (ctrl && e.shiftKey && k.toLowerCase() === 'z')) return handled(), board.redo();
    if (ctrl && k.toLowerCase() === 'd') return handled(), duplicateSelection();
    if (ctrl && k.toLowerCase() === 'a') return handled(), selectAll();
    if (ctrl && (k === '=' || k === '+')) return handled(), zoomBy(1.2);
    if (ctrl && k === '-') return handled(), zoomBy(1 / 1.2);
    if (ctrl && k === '0') return handled(), zoomTo100();
    if (ctrl && k === '1') return handled(), zoomToFit();
    if (ctrl && k.toLowerCase() === 'l') return handled(), toggleLock();
    if (ctrl && k === ']') return handled(), bringSelectionToFront();
    if (ctrl && k === '[') return handled(), sendSelectionToBack();
    if (e.altKey && k === 'ArrowLeft') return handled(), void goBack();
    if (e.altKey && k === 'ArrowRight') return handled(), void goForward();
    if (k === 'F11') return handled(), toggleFocusMode();
    if ((k === 'ContextMenu' || (e.shiftKey && k === 'F10')) && st.selection.length) return handled(), void openMenuForSelection();
    if (ctrl || e.altKey) return;
    // Tab steps through the cards; past the last one it moves on to the rest of the window
    if (k === 'Tab') {
      if (onBoard(e.target) && stepSelection(e.shiftKey ? -1 : 1)) handled();
      return;
    }

    if (k === 'Delete' || k === 'Backspace') return handled(), void deleteSelection();
    if (k === 'Escape') {
      if (st.editingId) st.setEditing(null);
      else if (st.selection.length) st.select([]);
      else if (st.focusMode) toggleFocusMode(false);
      return;
    }
    if (k === 'Enter' && st.selection.length === 1) {
      const el = board.board?.elements[st.selection[0]!];
      if (el && isEditableType(el.type)) return handled(), st.setEditing(el.id);
      if (el?.type === 'document') return handled(), st.set({ documentId: el.id });
    }
    const step = e.shiftKey ? st.gridSize : 1;
    if (k === 'ArrowLeft') return handled(), nudgeSelection(-step, 0);
    if (k === 'ArrowRight') return handled(), nudgeSelection(step, 0);
    if (k === 'ArrowUp') return handled(), nudgeSelection(0, -step);
    if (k === 'ArrowDown') return handled(), nudgeSelection(0, step);
    if (k === '?') return handled(), st.set({ shortcutsOpen: true });
    const lower = k.toLowerCase();
    if (lower === 'n') return handled(), void placeAtCenter('note');
    if (lower === 'c') return handled(), void placeAtCenter('column');
    if (lower === 'b') return handled(), void placeAtCenter('board');
    const typeKeys: Record<string, ElementType> = { t: 'todo', h: 'heading', i: 'image', k: 'link', l: 'line', d: 'sketch', f: 'frame' };
    if (typeKeys[lower]) return handled(), void placeAtCenter(typeKeys[lower]!);
    if (lower === 'u') return handled(), st.set({ unsortedOpen: !st.unsortedOpen });
    if (lower === 'g') {
      handled();
      st.set({ snapToGrid: !st.snapToGrid });
      st.showToast(`Snap to grid ${!st.snapToGrid ? 'on' : 'off'}`);
      void window.mosaic.settings.update({ snapToGrid: !st.snapToGrid });
    }
  };

  const onCopy = (e: ClipboardEvent) => {
    if (isEditable(e.target) || modalOpen()) return;
    copySelection(e);
  };
  const onCut = (e: ClipboardEvent) => {
    if (isEditable(e.target) || modalOpen()) return;
    void cutSelection(e);
  };
  const onPaste = (e: ClipboardEvent) => {
    if (isEditable(e.target) || modalOpen()) return;
    pasteFromEvent(e, lastCanvasPointer() ?? undefined);
  };

  // leaving full screen (Esc, or Windows) also leaves focus mode
  const onFullscreen = () => {
    if (!document.fullscreenElement && ui().focusMode) ui().set({ focusMode: false });
  };
  document.addEventListener('fullscreenchange', onFullscreen);
  window.addEventListener('keydown', onKey);
  document.addEventListener('copy', onCopy);
  document.addEventListener('cut', onCut);
  document.addEventListener('paste', onPaste);
  return () => {
    window.removeEventListener('keydown', onKey);
    document.removeEventListener('fullscreenchange', onFullscreen);
    document.removeEventListener('copy', onCopy);
    document.removeEventListener('cut', onCut);
    document.removeEventListener('paste', onPaste);
  };
}
