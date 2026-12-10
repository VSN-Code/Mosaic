import { create } from 'zustand';
import { clearTypeahead } from '../editor/typeahead';
import type { BoardBackground } from '@shared/model';

export type SearchTab = 'all' | 'boards' | 'files' | 'commands';

export interface Viewport {
  x: number;
  y: number;
  zoom: number;
}

export type DropTarget =
  | { kind: 'canvas' }
  | { kind: 'column'; columnId: string; index: number }
  | { kind: 'unsorted'; index: number }
  /** File/folder cards dropped onto a folder card: copy or move the real files into it. */
  | { kind: 'folder'; folderId: string };

export interface DragState {
  ids: string[];
  /** world-space start positions of each dragged element */
  starts: Record<string, { x: number; y: number }>;
  /** pointer movement in screen pixels */
  dx: number;
  dy: number;
  target: DropTarget;
  /** true for items that came from a column or the tray (rendered as floating ghosts) */
  floating: boolean;
}

export interface ResizeState {
  id: string;
  w: number;
  h: number | null;
}

export interface ContextMenuState {
  x: number;
  y: number;
  /** World position of the click (for "add here"). */
  world: { x: number; y: number };
  targetId: string | null;
}

export interface ConfirmState {
  title: string;
  message: string;
  /** Exact paths involved, shown in full. */
  details?: string[];
  confirmLabel: string;
  danger?: boolean;
  onConfirm(): void;
}

interface UiStore {
  viewport: Viewport;
  selection: string[];
  editingId: string | null;
  drag: DragState | null;
  resize: ResizeState | null;
  marquee: { x1: number; y1: number; x2: number; y2: number } | null;
  back: string[];
  forward: string[];
  unsortedOpen: boolean;
  trashOpen: boolean;
  shortcutsOpen: boolean;
  snapToGrid: boolean;
  gridSize: number;
  toast: string | null;
  toastAction: { label: string; run(): void } | null;
  contextMenu: ContextMenuState | null;
  labelFilter: string | null;
  historyOpen: boolean;
  /** Document element open in the full reading/editing view. */
  documentId: string | null;
  /** Image element open in the crop editor. */
  cropId: string | null;
  /** Prompt dialog (e.g. "Paste a link"). */
  prompt: { title: string; placeholder: string; initial?: string; submitLabel?: string; onSubmit(v: string): void } | null;
  /** Folder open in the in-app folder view. */
  folderView: string | null;
  /** Path root name the user is being asked to locate on this PC. */
  rootPrompt: string | null;
  /** File/folder card being relinked. */
  relinkId: string | null;
  /** File/folder card whose details are shown. */
  propertiesId: string | null;
  /** A question waiting for Yes/No (used before touching real files). */
  confirm: ConfirmState | null;
  settingsOpen: boolean;
  /** Folder card whose smart filter is being edited. */
  smartFilterId: string | null;
  /** Card whose cover is being picked from the board's pictures. */
  coverPickId: string | null;
  /** The list of file operations (with Undo). */
  opsOpen: boolean;
  /** The search panel (Ctrl+K) and which tab it shows. */
  searchOpen: boolean;
  searchTab: SearchTab;
  /** Settings opens scrolled to this section. */
  settingsSection: string | null;
  /** The presets gallery; `presetAt` is where a clicked preset goes (null = middle of the view). */
  presetsOpen: boolean;
  presetAt: { x: number; y: number } | null;
  /** The form asking for a preset's values before it's inserted. */
  presetForm: { id: string; at: { x: number; y: number } | null; mode: 'cards' | 'board' } | null;
  /** "Save as preset": the selected cards, or the whole board. */
  savePreset: 'selection' | 'board' | null;
  /** The Share / export menu under the top bar button. */
  shareOpen: boolean;
  themesOpen: boolean;
  boardBgOpen: boolean;
  /** A board background being tried out in the background dialog (undefined: none). */
  bgPreview: BoardBackground | null | undefined;
  /** Only the board is shown (F11). */
  focusMode: boolean;
  /** The "Due soon" overview. */
  dueOpen: boolean;
  /** Card (and to-do item) whose due date is being set. */
  dueEdit: { id: string; itemId: string | null } | null;
  /** Progress of every project board. */
  projectsOpen: boolean;
  /** Card whose "linked from" list is shown. */
  backlinksId: string | null;
  /** Import from Milanote. */
  importOpen: boolean;
  /** Claude's activity log. */
  claudeOpen: boolean;
  /** The first-run welcome steps. */
  welcomeOpen: boolean;
  setViewport(v: Viewport): void;
  select(ids: string[]): void;
  toggleSelect(id: string): void;
  setEditing(id: string | null): void;
  set(patch: Partial<UiStore>): void;
  showToast(msg: string, action?: { label: string; run(): void }): void;
}

let toastTimer: ReturnType<typeof setTimeout> | null = null;

export const useUi = create<UiStore>((set) => ({
  viewport: { x: 0, y: 0, zoom: 1 },
  selection: [],
  editingId: null,
  drag: null,
  resize: null,
  marquee: null,
  back: [],
  forward: [],
  unsortedOpen: true,
  trashOpen: false,
  shortcutsOpen: false,
  snapToGrid: true,
  gridSize: 20,
  toast: null,
  toastAction: null,
  contextMenu: null,
  labelFilter: null,
  historyOpen: false,
  documentId: null,
  cropId: null,
  prompt: null,
  folderView: null,
  rootPrompt: null,
  relinkId: null,
  propertiesId: null,
  confirm: null,
  settingsOpen: false,
  smartFilterId: null,
  coverPickId: null,
  opsOpen: false,
  searchOpen: false,
  searchTab: 'all',
  settingsSection: null,
  presetsOpen: false,
  presetAt: null,
  presetForm: null,
  savePreset: null,
  shareOpen: false,
  themesOpen: false,
  boardBgOpen: false,
  bgPreview: undefined,
  focusMode: false,
  dueOpen: false,
  dueEdit: null,
  projectsOpen: false,
  backlinksId: null,
  importOpen: false,
  claudeOpen: false,
  welcomeOpen: false,
  setViewport: (viewport) => set({ viewport }),
  select: (selection) => set({ selection }),
  toggleSelect: (id) =>
    set((s) => ({ selection: s.selection.includes(id) ? s.selection.filter((x) => x !== id) : [...s.selection, id] })),
  setEditing: (editingId) => {
    clearTypeahead();
    set({ editingId });
  },
  set: (patch) => set(patch),
  showToast: (toast, action) => {
    set({ toast, toastAction: action ?? null });
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => set({ toast: null, toastAction: null }), action ? 8000 : 3500);
  }
}));

export const ui = () => useUi.getState();

/** Remembered viewport per board for this session. */
export const viewports = new Map<string, Viewport>();

/** Measured card heights (world units), used for culling, fit-to-screen and hit tests. */
export const measuredHeights = new Map<string, number>();
