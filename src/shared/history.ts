/**
 * Undo/redo built on Immer patches (command pattern).
 * Every change records exact forward and inverse patches, so *anything* can be undone,
 * whether it came from the UI or (later) from Claude.
 */
import { applyPatches, enablePatches, produceWithPatches, type Draft, type Patch } from 'immer';

enablePatches();

export type Origin = 'user' | 'claude' | 'system';

export interface HistoryEntry {
  label: string;
  origin: Origin;
  patches: Patch[];
  inverse: Patch[];
  at: number;
  coalesceKey?: string;
  /** Groups the steps of one outside action (e.g. one Claude tool call) so it can be undone as one. */
  tag?: string;
}

export interface History {
  undo: HistoryEntry[];
  redo: HistoryEntry[];
}

export const emptyHistory = (): History => ({ undo: [], redo: [] });

const MAX_ENTRIES = 500;
const COALESCE_MS = 1500;

export interface CommandOptions {
  origin?: Origin;
  /** Consecutive commands with the same key within a short time merge into one undo step (e.g. typing). */
  coalesceKey?: string;
  /** Merge into the previous step if it has the same coalesceKey, however long ago (e.g. a link preview arriving). */
  amend?: boolean;
  /** false: change the board without an undo step (e.g. a card following its file after a rename, which has its own undo). */
  record?: boolean;
  /** Stored on the step (see HistoryEntry.tag). */
  tag?: string;
}

export function runCommand<T extends object>(
  state: T,
  history: History,
  label: string,
  recipe: (draft: Draft<T>) => void,
  opts: CommandOptions = {}
): { state: T; history: History; changed: boolean } {
  const [next, patches, inverse] = produceWithPatches(state, recipe);
  if (patches.length === 0) return { state, history, changed: false };
  if (opts.record === false) return { state: next, history, changed: true };
  const now = Date.now();
  const last = history.undo[history.undo.length - 1];
  let undo: HistoryEntry[];
  if (opts.coalesceKey && last && last.coalesceKey === opts.coalesceKey && (opts.amend || now - last.at < COALESCE_MS)) {
    undo = [
      ...history.undo.slice(0, -1),
      { ...last, patches: [...last.patches, ...patches], inverse: [...inverse, ...last.inverse], at: now }
    ];
  } else {
    undo = [...history.undo, { label, origin: opts.origin ?? 'user', patches, inverse, at: now, coalesceKey: opts.coalesceKey, ...(opts.tag ? { tag: opts.tag } : {}) }];
    if (undo.length > MAX_ENTRIES) undo = undo.slice(undo.length - MAX_ENTRIES);
  }
  return { state: next, history: { undo, redo: [] }, changed: true };
}

export function undo<T extends object>(state: T, history: History): { state: T; history: History; entry?: HistoryEntry } {
  const entry = history.undo[history.undo.length - 1];
  if (!entry) return { state, history };
  return {
    state: applyPatches(state, entry.inverse),
    history: { undo: history.undo.slice(0, -1), redo: [...history.redo, { ...entry, coalesceKey: undefined }] },
    entry
  };
}

export function redo<T extends object>(state: T, history: History): { state: T; history: History; entry?: HistoryEntry } {
  const entry = history.redo[history.redo.length - 1];
  if (!entry) return { state, history };
  return {
    state: applyPatches(state, entry.patches),
    history: { undo: [...history.undo, entry], redo: history.redo.slice(0, -1) },
    entry
  };
}

/** Undo the most recent entry made by a given origin (e.g. "Undo Claude's last action"), if it is the latest. */
export function lastEntryBy(history: History, origin: Origin): HistoryEntry | undefined {
  return [...history.undo].reverse().find((e) => e.origin === origin);
}

/**
 * Takes back one step that isn't the newest: its inverse is applied on top of the board as it is now,
 * and the step leaves the undo list (so Ctrl+Z can't take it back twice). Throws when later changes
 * make that impossible (for example a card it changed was since removed).
 */
export function revertEntry<T extends object>(state: T, history: History, entry: HistoryEntry): { state: T; history: History } {
  const next = applyPatches(state, entry.inverse);
  return { state: next, history: { undo: history.undo.filter((e) => e !== entry), redo: history.redo } };
}
