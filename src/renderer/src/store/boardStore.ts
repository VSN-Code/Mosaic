import { create } from 'zustand';
import type { Draft } from 'immer';
import type { WorkspaceInfo } from '@shared/api';
import type { Board, BoardSummary } from '@shared/model';
import { emptyHistory, redo as redoH, revertEntry, runCommand, undo as undoH, type CommandOptions, type History } from '@shared/history';

export type SaveState = 'saved' | 'dirty' | 'saving' | 'error';

interface BoardStore {
  workspace: WorkspaceInfo | null;
  summaries: Record<string, BoardSummary>;
  board: Board | null;
  history: History;
  saveState: SaveState;
  saveError: string | null;
  init(): Promise<void>;
  open(id: string): Promise<void>;
  command(label: string, recipe: (b: Draft<Board>) => void, opts?: CommandOptions): boolean;
  /**
   * Changes any board as one undo step: the open one through `command` (saved straight away), another
   * one by loading, changing and saving it, with the step kept in that board's own undo history.
   */
  editAny(boardId: string, label: string, recipe: (b: Draft<Board>) => void, opts?: CommandOptions): Promise<boolean>;
  /** Takes back every step tagged `tag`, on whichever boards they are. Returns how many boards changed. */
  undoTagged(tag: string): Promise<number>;
  undo(): void;
  redo(): void;
  refreshSummaries(): Promise<void>;
  setSummary(s: BoardSummary): void;
  flush(): Promise<void>;
}

/** Undo history is kept per board for the whole session. */
const histories = new Map<string, History>();
const findTagged = (h: History, tag: string) => [...h.undo].reverse().find((e) => e.tag === tag);
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let saving: Promise<void> | null = null;
let pendingSave = false;
const SAVE_DELAY = 500;
/** Even during non-stop editing, save at least this often. */
const MAX_SAVE_WAIT = 2000;
let firstDirtyAt: number | null = null;
/** The hidden export window shows boards but must never save them. */
let readOnly = false;
export const setReadOnly = (on: boolean) => {
  readOnly = on;
};

export const useBoardStore = create<BoardStore>((set, get) => {
  const scheduleSave = () => {
    if (readOnly) return;
    set({ saveState: 'dirty' });
    const now = Date.now();
    firstDirtyAt ??= now;
    if (saveTimer) clearTimeout(saveTimer);
    const wait = Math.max(0, Math.min(SAVE_DELAY, firstDirtyAt + MAX_SAVE_WAIT - now));
    saveTimer = setTimeout(() => void doSave(), wait);
  };

  const doSave = async (): Promise<void> => {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    if (saving) {
      pendingSave = true;
      return saving;
    }
    const board = get().board;
    firstDirtyAt = null;
    if (!board || get().saveState === 'saved') return;
    set({ saveState: 'saving' });
    saving = (async () => {
      try {
        const snapshot = { ...board, updatedAt: new Date().toISOString() };
        const summary = await window.mosaic.workspace.saveBoard(snapshot);
        get().setSummary(summary);
        // only mark saved if nothing changed meanwhile
        if (get().board === board) set({ saveState: 'saved', saveError: null });
        else pendingSave = true;
      } catch (err) {
        set({ saveState: 'error', saveError: String(err) });
        window.mosaic.app.log('error', `save failed: ${String(err)}`);
      } finally {
        saving = null;
      }
      if (pendingSave) {
        pendingSave = false;
        set({ saveState: 'dirty' });
        await doSave();
      }
    })();
    return saving;
  };

  return {
    workspace: null,
    summaries: {},
    board: null,
    history: emptyHistory(),
    saveState: 'saved',
    saveError: null,

    async init() {
      const ws = await window.mosaic.workspace.current();
      set({ workspace: ws });
      await get().refreshSummaries();
      await get().open(ws.workspace.homeBoardId);
    },

    async open(id) {
      await get().flush();
      const current = get().board;
      if (current) histories.set(current.id, get().history);
      const board = await window.mosaic.workspace.loadBoard(id);
      set({ board, history: histories.get(id) ?? emptyHistory(), saveState: 'saved' });
    },

    command(label, recipe, opts) {
      const { board, history } = get();
      if (!board) return false;
      const r = runCommand(board, history, label, recipe, opts);
      if (!r.changed) return false;
      set({ board: r.state, history: r.history });
      scheduleSave();
      return true;
    },

    async editAny(boardId, label, recipe, opts) {
      if (get().board?.id === boardId) {
        const ok = get().command(label, recipe, opts);
        await get().flush();
        return ok;
      }
      const loaded = await window.mosaic.workspace.loadBoard(boardId);
      const r = runCommand(loaded, histories.get(boardId) ?? emptyHistory(), label, recipe, opts);
      if (!r.changed) return false;
      histories.set(boardId, r.history);
      get().setSummary(await window.mosaic.workspace.saveBoard({ ...r.state, updatedAt: new Date().toISOString() }));
      return true;
    },

    async undoTagged(tag) {
      let boards = 0;
      // the open board
      const open = get().board;
      if (open) {
        let { board, history } = get();
        let changed = false;
        for (let e = findTagged(history, tag); e && board; e = findTagged(history, tag)) {
          if (history.undo[history.undo.length - 1] === e) {
            const r = undoH(board, history);
            board = r.state;
            history = { undo: r.history.undo, redo: r.history.redo.filter((x) => x.tag !== tag) };
          } else {
            const r = revertEntry(board, history, e);
            board = r.state;
            history = r.history;
          }
          changed = true;
        }
        if (changed) {
          set({ board, history });
          scheduleSave();
          await get().flush();
          boards++;
        }
      }
      // boards that aren't open
      for (const [id, h] of [...histories]) {
        if (id === open?.id || !findTagged(h, tag)) continue;
        let b = await window.mosaic.workspace.loadBoard(id);
        let history = h;
        for (let e = findTagged(history, tag); e; e = findTagged(history, tag)) {
          const r = revertEntry(b, history, e);
          b = r.state;
          history = r.history;
        }
        histories.set(id, history);
        get().setSummary(await window.mosaic.workspace.saveBoard({ ...b, updatedAt: new Date().toISOString() }));
        boards++;
      }
      return boards;
    },

    undo() {
      const { board, history } = get();
      if (!board) return;
      const r = undoH(board, history);
      if (!r.entry) return;
      set({ board: r.state, history: r.history });
      scheduleSave();
    },

    redo() {
      const { board, history } = get();
      if (!board) return;
      const r = redoH(board, history);
      if (!r.entry) return;
      set({ board: r.state, history: r.history });
      scheduleSave();
    },

    async refreshSummaries() {
      const list = await window.mosaic.workspace.listBoards();
      set({ summaries: Object.fromEntries(list.map((s) => [s.id, s])) });
    },

    setSummary(s) {
      set((st) => ({ summaries: { ...st.summaries, [s.id]: s } }));
    },

    async flush() {
      if (get().saveState === 'dirty' || saving) await doSave();
      if (saving) await saving;
    }
  };
});

// Save before the window closes.
window.addEventListener('beforeunload', () => {
  void useBoardStore.getState().flush();
});

export const getBoard = () => useBoardStore.getState().board;
export const command = (...args: Parameters<BoardStore['command']>) => useBoardStore.getState().command(...args);
