/** Turning paths (dropped, pasted or picked) into file, folder and picture cards. */
import { caseKey } from '@shared/osPath';
import type { FileInfo } from '@shared/api';
import { addElements, makeElement, snap } from '@shared/boardOps';
import type { BoardElement, FileContent, FolderContent } from '@shared/model';
import { WEB_IMAGE } from '@shared/fileTypes';
import { extOf, normPath, parsePastedPaths, resolveAlias, toAlias } from '@shared/pathRoots';
import { command, getBoard } from '../store/boardStore';
import { ui } from '../store/uiStore';
import { settings } from '../store/settingsStore';
import { imageSize } from '../media';
import { infoCache } from './fileData';

const PER_ROW = 5;

function grid() {
  return { size: ui().gridSize, on: ui().snapToGrid };
}

export function fileContent(info: FileInfo, shortcut: string | null): FileContent {
  return {
    alias: toAlias(info.path, settings().pathRoots),
    path: info.path,
    name: info.name,
    ext: info.ext,
    size: info.size,
    mtime: info.mtime,
    cover: null,
    shortcut
  };
}

export function folderContent(info: FileInfo): FolderContent {
  return {
    alias: toAlias(info.path, settings().pathRoots),
    path: info.path,
    name: info.name,
    expanded: false,
    view: 'grid',
    filter: null,
    cover: null
  };
}

interface Placed {
  el: BoardElement;
  estH: number;
}

/**
 * Adds cards for the given paths at `at`, in one undo step.
 * Folders become folder cards, pictures become picture cards (a copy is kept on the board),
 * everything else becomes a file card that points at the file where it is.
 */
export async function addPaths(rawPaths: string[], at: { x: number; y: number }, opts: { picturesAsFiles?: boolean } = {}): Promise<string[]> {
  const board = getBoard();
  if (!board || !rawPaths.length) return [];
  const roots = settings().pathRoots;
  const paths = rawPaths.map((p) => resolveAlias(p, roots) ?? normPath(p)).slice(0, 500);

  // Windows shortcuts point at the file the user really means
  const shortcuts = new Map<string, string>();
  if (settings().resolveShortcuts) {
    await Promise.all(
      paths.map(async (p, i) => {
        if (extOf(p) !== 'lnk') return;
        const target = await window.mosaic.files.shortcutTarget(p).catch(() => null);
        if (target) {
          shortcuts.set(caseKey(target), p);
          paths[i] = target;
        }
      })
    );
  }

  const infos = await window.mosaic.files.info(paths);
  const missing = infos.filter((i) => i.kind === 'missing').length;

  // pictures that are really on this PC are copied into the board, like Milanote does
  const pictures = opts.picturesAsFiles
    ? []
    : infos.filter((i) => i.kind === 'file' && !i.cloud && WEB_IMAGE.has(i.ext));
  const imported = pictures.length ? await window.mosaic.assets.importImages(pictures.map((p) => p.path)) : [];
  const assetFor = new Map(imported.filter((r) => r.asset).map((r) => [caseKey(r.path), r.asset!]));

  const placed: Placed[] = [];
  for (const info of infos) {
    if (info.kind === 'missing') continue;
    infoCache.set(caseKey(normPath(info.path)), info);
    const asset = assetFor.get(caseKey(info.path));
    if (asset) {
      const s = await imageSize(asset);
      const el = makeElement(board, {
        type: 'image',
        content: { asset, caption: '', naturalW: s.w, naturalH: s.h, crop: null }
      });
      el.size = { w: Math.round(Math.min(320, Math.max(80, s.w))), h: null };
      placed.push({ el, estH: (el.size.w * s.h) / Math.max(1, s.w) });
    } else if (info.kind === 'folder') {
      const el = makeElement(board, { type: 'folder', content: folderContent(info) as unknown as Record<string, unknown> });
      placed.push({ el, estH: 220 });
    } else {
      const el = makeElement(board, {
        type: 'file',
        content: fileContent(info, shortcuts.get(caseKey(info.path)) ?? null) as unknown as Record<string, unknown>
      });
      placed.push({ el, estH: 220 });
    }
  }

  if (missing) ui().showToast(missing === 1 ? 'One item couldn’t be found, so it was left out' : `${missing} items couldn’t be found, so they were left out`);
  if (!placed.length) return [];

  const g = grid();
  let x = at.x;
  let y = at.y;
  let rowH = 0;
  placed.forEach((p, i) => {
    if (i > 0 && i % PER_ROW === 0) {
      x = at.x;
      y += rowH + g.size * 2;
      rowH = 0;
    }
    p.el.location.x = snap(x, g.size, g.on);
    p.el.location.y = snap(y, g.size, g.on);
    p.el.zIndex += i;
    x += p.el.size.w + g.size;
    rowH = Math.max(rowH, p.estH);
  });
  const els = placed.map((p) => p.el);
  const label = els.length === 1 ? `Add ${els[0]!.type === 'folder' ? 'folder' : els[0]!.type === 'image' ? 'image' : 'file'}` : `Add ${els.length} items`;
  command(label, (b) => addElements(b, els));
  ui().select(els.map((e) => e.id));
  return els.map((e) => e.id);
}

/** Text that is a path (or several, one per line) becomes file/folder cards. Returns false if it isn't. */
export function addPathsFromText(text: string, at: { x: number; y: number }): boolean {
  const paths = parsePastedPaths(text);
  if (!paths.length) return false;
  void addPaths(paths, at);
  return true;
}

export async function pickAndAddFiles(at: { x: number; y: number }): Promise<void> {
  const paths = await window.mosaic.files.pickFiles();
  if (paths.length) await addPaths(paths, at, { picturesAsFiles: true });
}

export async function pickAndAddFolder(at: { x: number; y: number }): Promise<void> {
  const path = await window.mosaic.files.pickFolder();
  if (path) await addPaths([path], at);
}
