/** Every app action by name, for the command palette (search panel → Commands). */
import type { ElementType } from '@shared/model';
import type { Align } from '@shared/arrange';
import {
  alignSelection, bringSelectionToFront, deleteSelection, distributeSelection, duplicateSelection, goBack, goForward,
  moveSelectionToUnsorted, openBoard, placeAtCenter, selectAll, sendSelectionToBack, toggleLock
} from '../actions';
import { zoomBy, zoomTo100, zoomToFit } from '../canvas/viewport';
import { getBoard, useBoardStore } from '../store/boardStore';
import { ui, type SearchTab } from '../store/uiStore';
import { exportImage, exportMarkdown, importBoard, importPresetFile, importThemeFile, shareBoard } from '../presets/presetActions';
import { chooseTheme, useThemes } from '../themes/themeState';
import { settings } from '../store/settingsStore';
import { toggleFocusMode } from '../keyboard';
import { copyDiagnostics } from '../panels/DesktopSettings';
import { undoClaudeLast } from '../claude/ClaudePanels';
import { onPhone } from '../platform';

export interface AppCommand {
  id: string;
  label: string;
  group: string;
  keys?: string;
  /** Other words people might type for it. */
  aliases?: string;
  run(): void;
}

const add = (type: ElementType, label: string, keys?: string): AppCommand => ({
  id: `add-${type}`, label, group: 'Add', keys, run: () => void placeAtCenter(type)
});

const needSelection = (fn: () => void) => () => {
  if (!ui().selection.length) ui().showToast('Select some cards first.');
  else fn();
};

const align = (how: Align, label: string): AppCommand => ({
  id: `align-${how}`, label, group: 'Arrange', run: needSelection(() => alignSelection(how))
});

const tab = (t: SearchTab) => () => ui().set({ searchOpen: true, searchTab: t });

/** Commands that need Mosaic on a computer (files on disk, Claude, capture, picture export…). */
const PC_ONLY = new Set([
  'add-file', 'add-folder', 'find-files', 'file-ops', 'search-settings', 'claude', 'claude-undo', 'claude-settings', 'shortcuts', 'export-png',
  'export-pdf', 'print', 'share-embed', 'rescan', 'quick-capture', 'screenshot', 'import-milanote', 'focus-mode', 'open-logs'
]);

export function appCommands(): AppCommand[] {
  const all = allCommands();
  return onPhone() ? all.filter((c) => !PC_ONLY.has(c.id)) : all;
}

function allCommands(): AppCommand[] {
  const homeId = useBoardStore.getState().workspace?.workspace.homeBoardId;
  return [
    add('note', 'New note', 'N'),
    add('column', 'New column', 'C'),
    add('board', 'New board', 'B'),
    add('todo', 'New to-do list', 'T'),
    add('heading', 'New heading', 'H'),
    add('image', 'Add a picture…', 'I'),
    add('link', 'Add a web link…', 'K'),
    add('line', 'New line / arrow', 'L'),
    add('sketch', 'New sketch', 'D'),
    add('frame', 'New frame', 'F'),
    add('table', 'New table'),
    add('document', 'New document'),
    add('swatch', 'New colour swatch'),
    { ...add('file', 'Add a file from your computer…'), aliases: 'pick open' },
    { ...add('folder', 'Add a folder from your computer…'), aliases: 'pick directory' },

    { id: 'undo', label: 'Undo', group: 'Edit', keys: 'Ctrl+Z', run: () => useBoardStore.getState().undo() },
    { id: 'redo', label: 'Redo', group: 'Edit', keys: 'Ctrl+Y', run: () => useBoardStore.getState().redo() },
    { id: 'select-all', label: 'Select everything', group: 'Edit', keys: 'Ctrl+A', run: selectAll },
    { id: 'duplicate', label: 'Duplicate selection', group: 'Edit', keys: 'Ctrl+D', run: needSelection(duplicateSelection) },
    { id: 'delete', label: 'Move selection to the trash', group: 'Edit', keys: 'Delete', aliases: 'delete remove', run: needSelection(() => void deleteSelection()) },
    { id: 'lock', label: 'Lock / unlock selection', group: 'Edit', keys: 'Ctrl+L', run: needSelection(toggleLock) },
    { id: 'to-unsorted', label: 'Move selection to Unsorted', group: 'Edit', run: needSelection(moveSelectionToUnsorted) },
    { id: 'front', label: 'Bring to front', group: 'Arrange', keys: 'Ctrl+]', run: needSelection(bringSelectionToFront) },
    { id: 'back', label: 'Send to back', group: 'Arrange', keys: 'Ctrl+[', run: needSelection(sendSelectionToBack) },
    align('left', 'Align left edges'),
    align('hcenter', 'Align centres (across)'),
    align('right', 'Align right edges'),
    align('top', 'Align tops'),
    align('vcenter', 'Align middles (down)'),
    align('bottom', 'Align bottoms'),
    { id: 'space-h', label: 'Space out across', group: 'Arrange', aliases: 'distribute', run: needSelection(() => distributeSelection('h')) },
    { id: 'space-v', label: 'Space out down', group: 'Arrange', aliases: 'distribute', run: needSelection(() => distributeSelection('v')) },

    { id: 'zoom-in', label: 'Zoom in', group: 'View', keys: 'Ctrl+=', run: () => zoomBy(1.2) },
    { id: 'zoom-out', label: 'Zoom out', group: 'View', keys: 'Ctrl+−', run: () => zoomBy(1 / 1.2) },
    { id: 'zoom-100', label: 'Zoom to 100%', group: 'View', keys: 'Ctrl+0', run: zoomTo100 },
    { id: 'zoom-fit', label: 'Zoom to fit everything', group: 'View', keys: 'Ctrl+1', run: zoomToFit },
    { id: 'tray', label: 'Show / hide the Unsorted tray', group: 'View', keys: 'U', run: () => ui().set({ unsortedOpen: !ui().unsortedOpen }) },
    {
      id: 'grid', label: 'Snap to grid on / off', group: 'View', keys: 'G',
      run: () => {
        const on = !ui().snapToGrid;
        ui().set({ snapToGrid: on });
        ui().showToast(`Snap to grid ${on ? 'on' : 'off'}`);
        void window.mosaic.settings.update({ snapToGrid: on });
      }
    },

    { id: 'go-back', label: 'Go back', group: 'Go', keys: 'Alt+←', run: () => void goBack() },
    { id: 'go-forward', label: 'Go forward', group: 'Go', keys: 'Alt+→', run: () => void goForward() },
    { id: 'go-home', label: 'Go to the Home board', group: 'Go', run: () => homeId && void openBoard(homeId) },
    { id: 'find-cards', label: 'Search boards and cards', group: 'Go', keys: 'Ctrl+F', aliases: 'find', run: tab('boards') },
    { id: 'find-files', label: 'Search files on your computer', group: 'Go', keys: 'Ctrl+P', aliases: 'find', run: tab('files') },

    { id: 'history', label: 'Board history (older versions)', group: 'Open', aliases: 'versions restore', run: () => getBoard() && ui().set({ historyOpen: true }) },
    { id: 'trash', label: 'Trash', group: 'Open', aliases: 'deleted restore', run: () => ui().set({ trashOpen: true }) },
    { id: 'file-ops', label: 'Changes Mosaic made to your files', group: 'Open', aliases: 'undo rename move copy log', run: () => ui().set({ opsOpen: true }) },
    { id: 'settings', label: 'Settings', group: 'Open', keys: 'Ctrl+,', aliases: 'preferences options', run: () => ui().set({ settingsOpen: true, settingsSection: null }) },
    { id: 'search-settings', label: 'Choose folders to search', group: 'Open', aliases: 'index drives settings', run: () => ui().set({ settingsOpen: true, settingsSection: 'search' }) },
    { id: 'claude', label: 'Claude activity', group: 'Open', aliases: 'ai connector mcp log', run: () => ui().set({ claudeOpen: true }) },
    { id: 'claude-undo', label: 'Undo Claude’s last change', group: 'Edit', aliases: 'ai connector revert', run: () => void undoClaudeLast() },
    { id: 'claude-settings', label: 'Claude settings (permissions and setup)', group: 'Open', aliases: 'ai connector mcp desktop', run: () => ui().set({ settingsOpen: true, settingsSection: 'claude' }) },
    { id: 'shortcuts', label: 'Keyboard shortcuts', group: 'Open', keys: '?', aliases: 'help keys', run: () => ui().set({ shortcutsOpen: true }) },
    { id: 'presets', label: 'Presets…', group: 'Presets', aliases: 'template gallery starter', run: () => ui().set({ presetsOpen: true, presetAt: null }) },
    { id: 'save-preset-sel', label: 'Save selection as a preset…', group: 'Presets', aliases: 'template', run: needSelection(() => ui().set({ savePreset: 'selection' })) },
    { id: 'save-preset-board', label: 'Save this board as a preset…', group: 'Presets', aliases: 'template', run: () => getBoard() && ui().set({ savePreset: 'board' }) },
    { id: 'add-preset-file', label: 'Add a preset file…', group: 'Presets', aliases: 'import mosaicpreset', run: () => void importPresetFile(null) },

    { id: 'export-png', label: 'Export board as a picture (PNG)', group: 'Share', aliases: 'image save', run: () => void exportImage('png') },
    { id: 'export-pdf', label: 'Export board as a PDF', group: 'Share', aliases: 'save', run: () => void exportImage('pdf') },
    { id: 'export-md', label: 'Export board as Markdown', group: 'Share', aliases: 'text notes save', run: () => void exportMarkdown() },
    { id: 'print', label: 'Print board', group: 'Share', aliases: 'paper', run: () => void exportImage('print') },
    { id: 'share-ref', label: 'Share board (file references)', group: 'Share', aliases: 'mosaicboard package export', run: () => void shareBoard('reference') },
    { id: 'share-embed', label: 'Share board with files inside', group: 'Share', aliases: 'mosaicboard package export embed', run: () => void shareBoard('embed') },
    { id: 'open-shared', label: 'Open a shared board…', group: 'Share', aliases: 'import mosaicboard', run: () => void importBoard(null) },

    { id: 'themes', label: 'Themes…', group: 'Look', aliases: 'colours colors appearance style dark light', run: () => ui().set({ themesOpen: true }) },
    { id: 'board-bg', label: 'Board background…', group: 'Look', aliases: 'wallpaper picture gradient', run: () => getBoard() && ui().set({ boardBgOpen: true }) },
    { id: 'add-theme-file', label: 'Add a theme file…', group: 'Look', aliases: 'import mosaictheme', run: () => void importThemeFile(null) },
    ...useThemes.getState().list.map((t): AppCommand => ({
      id: `theme-${t.theme.id}`, label: `Switch to the “${t.theme.name}” theme`, group: 'Look', aliases: 'theme', run: () => void chooseTheme(t.theme.id)
    })),

    { id: 'rescan', label: 'Read search folders again', group: 'Search', aliases: 'index rescan refresh', run: () => window.mosaic.search.rescan(false) },

    { id: 'quick-capture', label: 'Quick capture…', group: 'Capture', keys: settings().quickCaptureHotkey, aliases: 'inbox drop note', run: () => window.mosaic.capture.open() },
    { id: 'screenshot', label: 'Screenshot to board…', group: 'Capture', keys: settings().screenshotHotkey, aliases: 'snip snipping screen capture', run: () => window.mosaic.capture.screenshotToBoard() },
    { id: 'import-milanote', label: 'Import from Milanote…', group: 'Board', aliases: 'milanote import migrate export markdown json connector', run: () => ui().set({ importOpen: true }) },
    { id: 'welcome', label: 'Show the welcome steps again', group: 'Help', aliases: 'onboarding tour first run sample board', run: () => ui().set({ welcomeOpen: true }) },
    { id: 'due-soon', label: 'Due soon…', group: 'Plan', aliases: 'deadlines reminders due dates overdue today', run: () => ui().set({ dueOpen: true }) },
    { id: 'projects', label: 'Projects overview…', group: 'Plan', aliases: 'progress kanban status boards', run: () => ui().set({ projectsOpen: true }) },
    { id: 'focus-mode', label: 'Focus mode', group: 'View', keys: 'F11', aliases: 'hide interface full screen distraction', run: () => toggleFocusMode() },
    { id: 'diagnostics', label: 'Copy diagnostic info', group: 'Help', aliases: 'bug report logs support', run: () => void copyDiagnostics() },
    { id: 'open-logs', label: 'Open the logs folder', group: 'Help', aliases: 'log files', run: () => window.mosaic.app.openLogs() }
  ];
}
