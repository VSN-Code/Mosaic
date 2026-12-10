/** Presets, sharing and exporting, as the window does them. */
import { create } from 'zustand';
import type { OpenFileRequest } from '@shared/api';
import { addElements, columnChildren, maxZ, snap } from '@shared/boardOps';
import type { BoardElement, FileContent, FolderContent } from '@shared/model';
import { cardPath } from '@shared/pathRoots';
import { placeAt, type PresetSummary } from '@shared/presets';
import { boardToMarkdown } from '@shared/markdownExport';
import { command, getBoard, useBoardStore } from '../store/boardStore';
import { ui } from '../store/uiStore';
import { chooseTheme, refreshThemes } from '../themes/themeState';
import { settings } from '../store/settingsStore';
import { worldCenter, zoomToItems } from '../canvas/viewport';
import { onPhone } from '../platform';

/** “Show” opens the saved file's folder on a PC; on the phone the file went where the person chose. */
export const showFileAction = (file: string) => (onPhone() ? undefined : { label: 'Show', run: () => window.mosaic.files.showInFolder(file) });

/** Dragging a preset out of the gallery carries its id under this type. */
export const PRESET_MIME = 'application/x-mosaic-preset';

interface PresetList {
  list: PresetSummary[];
  loaded: boolean;
  refresh(): Promise<PresetSummary[]>;
}

export const usePresets = create<PresetList>((set) => ({
  list: [],
  loaded: false,
  async refresh() {
    const list = await window.mosaic.presets.list();
    set({ list, loaded: true });
    return list;
  }
}));

export async function presetById(id: string): Promise<PresetSummary | null> {
  const st = usePresets.getState();
  return st.list.find((p) => p.manifest.id === id) ?? (await st.refresh()).find((p) => p.manifest.id === id) ?? null;
}

const errorText = (err: unknown) => String((err as Error)?.message ?? err).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

/** Opens the values form when the preset needs answers; inserts straight away otherwise. */
export async function startPreset(p: PresetSummary, at: { x: number; y: number } | null, mode?: 'cards' | 'board'): Promise<void> {
  ui().set({ presetsOpen: false });
  const m = mode ?? p.manifest.insertAs;
  // the form asks for the preset's values, and on a PC whether to make its folders (a phone makes none)
  if (p.variables.length || (p.scaffoldCount && !onPhone())) {
    ui().set({ presetForm: { id: p.manifest.id, at, mode: m } });
    return;
  }
  await insertPreset(p, at, m, {});
}

export async function startPresetById(id: string, at: { x: number; y: number } | null): Promise<void> {
  const p = await presetById(id);
  if (p) await startPreset(p, at);
}

/** Puts a preset's cards (or one new board card) on the open board, as one undoable step. */
export async function insertPreset(p: PresetSummary, at: { x: number; y: number } | null, mode: 'cards' | 'board', values: Record<string, string>): Promise<boolean> {
  const board = getBoard();
  if (!board) return false;
  try {
    const res = await window.mosaic.presets.insert(p.manifest.id, values, mode, board.id);
    const store = useBoardStore.getState();
    for (const b of res.boards) store.setSummary(b);
    const g = { size: ui().gridSize, on: ui().snapToGrid };
    const target = at ?? (() => {
      const c = worldCenter();
      return mode === 'board' ? { x: c.x - 60, y: c.y - 60 } : { x: c.x - 300, y: c.y - 200 };
    })();
    const placed = placeAt(res.elements, { x: snap(target.x, g.size, g.on), y: snap(target.y, g.size, g.on) });
    const current = getBoard();
    if (!current) return false;
    const base = maxZ(current);
    for (const e of placed) e.zIndex += base;
    command(`Insert “${p.manifest.name}”`, (b) => addElements(b, placed));
    const onCanvas = placed.filter((e) => e.location.section === 'canvas').map((e) => e.id);
    ui().select(onCanvas);
    // a phone screen is narrower than most presets: show all of what was just added
    if (onPhone() && onCanvas.length) requestAnimationFrame(() => requestAnimationFrame(() => zoomToItems(onCanvas, 16)));
    ui().showToast(mode === 'board' ? `Added the board “${res.title || p.manifest.name}”` : `Added “${p.manifest.name}”`);
    return true;
  } catch (err) {
    ui().showToast(`The preset couldn’t be added: ${errorText(err)}`);
    return false;
  }
}

/** Creates the preset's folders on disk (Windows asks first, listing every path). */
export async function scaffoldPreset(p: PresetSummary, values: Record<string, string>, base: string | null): Promise<void> {
  try {
    const out = await window.mosaic.presets.scaffold(p.manifest.id, values, base);
    if (out.kind === 'needsRoot') {
      ui().set({ rootPrompt: out.root });
      return;
    }
    if (out.kind === 'needsBase') {
      ui().showToast('Choose where to create the folders first.');
      return;
    }
    if (out.kind === 'problems') {
      ui().showToast(`The folders weren’t created: ${out.problems[0]}`);
      return;
    }
    const r = out.result;
    if (r.cancelled) {
      ui().showToast('No folders were created.');
      return;
    }
    const made = [
      r.folders ? `${r.folders} folder${r.folders === 1 ? '' : 's'}` : '',
      r.files ? `${r.files} file${r.files === 1 ? '' : 's'}` : ''
    ].filter(Boolean).join(' and ');
    if (!made) {
      ui().showToast('Those folders are already there; nothing was changed.');
      return;
    }
    const ops = r.ops;
    ui().showToast(`Created ${made}.`, ops.length ? {
      label: 'Undo',
      run: () => void (async () => {
        for (const op of ops) await window.mosaic.fileOps.undo(op.id).catch((err: unknown) => ui().showToast(errorText(err)));
      })()
    } : undefined);
  } catch (err) {
    ui().showToast(`The folders couldn’t be created: ${errorText(err)}`);
  }
}

/** Cards that "Save as preset" takes: the selection (with column contents) or the whole board. */
export function cardsForPreset(scope: 'selection' | 'board'): BoardElement[] {
  const board = getBoard();
  if (!board) return [];
  if (scope === 'board') return Object.values(board.elements);
  const out: BoardElement[] = [];
  const seen = new Set<string>();
  const add = (e: BoardElement | undefined) => {
    if (!e || seen.has(e.id)) return;
    seen.add(e.id);
    out.push(e);
    if (e.type === 'column') columnChildren(board, e.id).forEach(add);
  };
  ui().selection.forEach((id) => add(board.elements[id]));
  // comments on chosen cards come along
  for (const e of Object.values(board.elements)) {
    if (e.type === 'comment' && typeof e.content.targetId === 'string' && seen.has(e.content.targetId)) add(e);
  }
  return out;
}

// ---------------------------------------------------------------- sharing and exporting

export async function exportImage(format: 'png' | 'pdf' | 'print'): Promise<void> {
  const board = getBoard();
  if (!board) return;
  ui().set({ shareOpen: false });
  await useBoardStore.getState().flush();
  ui().showToast(format === 'print' ? 'Getting the board ready to print…' : 'Drawing the board…');
  try {
    const file = await window.mosaic.exports.image(board.id, format);
    if (file) ui().showToast(`Saved ${format.toUpperCase()}`, showFileAction(file));
    else if (format !== 'print') ui().set({ toast: null });
  } catch (err) {
    ui().showToast(`The export didn’t work: ${errorText(err)}`);
  }
}

export async function exportMarkdown(): Promise<void> {
  const board = getBoard();
  if (!board) return;
  ui().set({ shareOpen: false });
  const titles = Object.fromEntries(Object.values(useBoardStore.getState().summaries).map((s) => [s.id, s.title]));
  const roots = settings().pathRoots;
  const { markdown, assets } = boardToMarkdown(board, titles, (c: FileContent | FolderContent) => cardPath(c, roots).path ?? c.alias);
  try {
    const file = await window.mosaic.exports.markdown(board.title, markdown, assets);
    if (file) ui().showToast('Saved Markdown', showFileAction(file));
  } catch (err) {
    ui().showToast(`The export didn’t work: ${errorText(err)}`);
  }
}

export async function shareBoard(mode: 'reference' | 'embed'): Promise<void> {
  const board = getBoard();
  if (!board) return;
  ui().set({ shareOpen: false });
  await useBoardStore.getState().flush();
  try {
    const file = await window.mosaic.packages.exportBoard(board.id, mode);
    if (file) ui().showToast('Board saved for sharing', showFileAction(file));
  } catch (err) {
    ui().showToast(`The board couldn’t be saved: ${errorText(err)}`);
  }
}

/** Adds a shared board (.mosaicboard) inside the open board, as a board card. */
export async function importBoard(path: string | null, at: { x: number; y: number } | null = null): Promise<void> {
  const board = getBoard();
  if (!board) return;
  ui().set({ shareOpen: false });
  try {
    const res = await window.mosaic.packages.importBoard(path, board.id);
    if (!res) return;
    const store = useBoardStore.getState();
    for (const b of res.boards) store.setSummary(b);
    const c = at ?? worldCenter();
    const g = { size: ui().gridSize, on: ui().snapToGrid };
    const card = { ...res.element, zIndex: maxZ(getBoard() ?? board) + 1, location: { ...res.element.location, x: snap(c.x - 60, g.size, g.on), y: snap(c.y - 60, g.size, g.on) } };
    command('Add shared board', (b) => addElements(b, [card]));
    ui().select([card.id]);
    ui().showToast(`Added the shared board “${res.title}”${res.embeddedFiles ? ` with ${res.embeddedFiles} file${res.embeddedFiles === 1 ? '' : 's'}` : ''}`);
  } catch (err) {
    ui().showToast(errorText(err));
  }
}

export async function importPresetFile(path: string | null): Promise<void> {
  try {
    const p = await window.mosaic.presets.importFile(path);
    if (!p) return;
    await usePresets.getState().refresh();
    ui().set({ presetsOpen: true });
    ui().showToast(`Added the preset “${p.manifest.name}”`);
  } catch (err) {
    ui().showToast(errorText(err));
  }
}

/** A .mosaicpreset or .mosaicboard was double-clicked in Explorer. */
export function handleOpenFile(req: OpenFileRequest): void {
  if (req.kind === 'preset') void importPresetFile(req.path);
  else if (req.kind === 'theme') void importThemeFile(req.path);
  else void importBoard(req.path);
}

/** Adds a .mosaictheme file and switches to it. */
export async function importThemeFile(path: string | null): Promise<void> {
  try {
    const added = await window.mosaic.themes.importFile(path);
    if (!added) return;
    await refreshThemes();
    await chooseTheme(added.theme.id);
    ui().showToast(`Added and switched to the theme “${added.theme.name}”`, { label: 'Themes', run: () => ui().set({ themesOpen: true }) });
  } catch (err) {
    ui().showToast(`That theme couldn’t be added: ${errorText(err)}`);
  }
}
