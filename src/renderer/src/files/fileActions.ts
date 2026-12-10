/** What the user can do with file and folder cards. Real file changes always go through a confirmation. */
import type { FileOp } from '@shared/api';
import type { BoardElement, FileContent, FolderContent } from '@shared/model';
import { caseKey, sep } from '@shared/osPath';
import { baseName, cardPath, extOf, normPath, toAlias } from '@shared/pathRoots';
import { command, getBoard } from '../store/boardStore';
import { ui } from '../store/uiStore';
import { settings } from '../store/settingsStore';
import { refreshPath } from './fileData';

/** Full path of a file/folder card on this PC (null when its root folder isn't set up here). */
export function elementPath(el: BoardElement): string | null {
  if (el.type !== 'file' && el.type !== 'folder') return null;
  return cardPath(el.content as unknown as FileContent | FolderContent, settings().pathRoots).path;
}

export function unknownRootOf(el: BoardElement): string | null {
  if (el.type !== 'file' && el.type !== 'folder') return null;
  return cardPath(el.content as unknown as FileContent | FolderContent, settings().pathRoots).unknownRoot;
}

export async function openPath(path: string): Promise<void> {
  const err = await window.mosaic.files.open(path);
  if (err) ui().showToast(`Windows couldn’t open it: ${err}`);
}

export function openFolder(path: string): void {
  if (settings().folderDoubleClick === 'inapp') ui().set({ folderView: path });
  else void openPath(path);
}

/** Double-click on a file or folder card. */
export function openFileCard(el: BoardElement): void {
  const root = unknownRootOf(el);
  if (root) {
    ui().set({ rootPrompt: root });
    return;
  }
  const path = elementPath(el);
  if (!path) return;
  if (el.type === 'folder') openFolder(path);
  else void openPath(path);
}

export async function copyPath(el: BoardElement): Promise<void> {
  const p = elementPath(el);
  if (!p) return;
  await window.mosaic.files.copyPath(p);
  ui().showToast('Path copied');
}

const lower = (p: string) => caseKey(normPath(p));

/**
 * Points cards on this board at a file's new place (after a rename/move or its undo).
 * Cards inside a renamed folder follow too. Not an undo step of its own: the file change has its own undo.
 */
export function followMovedPath(from: string, to: string): void {
  const board = getBoard();
  if (!board) return;
  const roots = settings().pathRoots;
  const f = lower(from);
  command(
    'Update file cards',
    (b) => {
      for (const el of Object.values(b.elements)) {
        if (el.type !== 'file' && el.type !== 'folder') continue;
        const c = el.content as unknown as FileContent | FolderContent;
        const p = cardPath(c, roots).path;
        if (!p) continue;
        const lp = lower(p);
        let next: string | null = null;
        if (lp === f) next = normPath(to);
        else if (lp.startsWith(`${f}${sep()}`)) next = normPath(to) + normPath(p).slice(normPath(from).length);
        if (!next) continue;
        c.path = next;
        c.alias = toAlias(next, roots);
        if (lp === f) {
          c.name = baseName(next);
          if (el.type === 'file') (c as FileContent).ext = extOf(next);
        }
      }
    },
    { record: false, origin: 'system' }
  );
  refreshPath(from);
  refreshPath(to);
}

function describe(op: FileOp): string {
  const name = baseName(op.to);
  switch (op.kind) {
    case 'rename': return `Renamed to “${name}”`;
    case 'move': return `Moved “${name}”`;
    case 'copy': return `Copied “${name}”`;
    case 'mkdir': return `Made folder “${name}”`;
    case 'create': return `Made file “${name}”`;
  }
}

export async function undoFileOp(op: FileOp): Promise<void> {
  try {
    const res = await window.mosaic.fileOps.undo(op.id);
    if (!res) return;
    if (op.from && op.kind !== 'copy') followMovedPath(op.to, op.from);
    refreshPath(op.to);
    if (op.from) refreshPath(op.from);
    ui().showToast('Undone');
  } catch (err) {
    ui().showToast(cleanError(err));
  }
}

function announce(ops: FileOp[]): void {
  if (!ops.length) return;
  const msg = ops.length === 1 ? describe(ops[0]!) : `${ops[0]!.kind === 'copy' ? 'Copied' : 'Moved'} ${ops.length} items`;
  ui().showToast(msg, {
    label: 'Undo',
    run: () => {
      void (async () => {
        for (const op of [...ops].reverse()) await undoFileOp(op);
      })();
    }
  });
}

/** IPC errors arrive wrapped; show just the human part. */
export function cleanError(err: unknown): string {
  return String(err instanceof Error ? err.message : err).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
}

export function renameCard(el: BoardElement): void {
  const path = elementPath(el);
  if (!path) return;
  const current = baseName(path);
  ui().set({
    prompt: {
      title: el.type === 'folder' ? 'Rename folder' : 'Rename file',
      placeholder: current,
      initial: current,
      submitLabel: 'Rename',
      onSubmit: (name) => {
        void (async () => {
          try {
            const op = await window.mosaic.fileOps.rename(path, name);
            if (!op) return;
            followMovedPath(op.from!, op.to);
            announce([op]);
          } catch (err) {
            ui().showToast(cleanError(err));
          }
        })();
      }
    }
  });
}

/** Copy or move files into a folder (asks Move/Copy unless `only` is given). Cards follow a move. */
export async function transferInto(paths: string[], destDir: string, only?: 'copy' | 'move'): Promise<FileOp[]> {
  try {
    const ops = await window.mosaic.fileOps.transfer(paths, destDir, only);
    for (const op of ops) if (op.kind === 'move' && op.from) followMovedPath(op.from, op.to);
    refreshPath(destDir);
    announce(ops);
    return ops;
  } catch (err) {
    ui().showToast(cleanError(err));
    return [];
  }
}

export function newFolderIn(el: BoardElement): void {
  const parent = elementPath(el);
  if (!parent) return;
  ui().set({
    prompt: {
      title: 'New folder',
      placeholder: 'Folder name',
      initial: 'New folder',
      submitLabel: 'Make folder',
      onSubmit: (name) => {
        void (async () => {
          try {
            const op = await window.mosaic.fileOps.newFolder(parent, name);
            if (!op) return;
            refreshPath(op.to);
            announce([op]);
          } catch (err) {
            ui().showToast(cleanError(err));
          }
        })();
      }
    }
  });
}

/** Point a card at a different file (after it was moved outside Mosaic). One undo step. */
export async function relinkCard(id: string, newPath: string): Promise<void> {
  const [info] = await window.mosaic.files.info([newPath]);
  if (!info || info.kind === 'missing') {
    ui().showToast('That isn’t there either');
    return;
  }
  const roots = settings().pathRoots;
  command('Relink', (b) => {
    const el = b.elements[id];
    if (!el) return;
    const c = el.content as unknown as FileContent;
    c.path = info.path;
    c.alias = toAlias(info.path, roots);
    c.name = info.name;
    if (el.type === 'file') {
      c.ext = info.ext;
      c.size = info.size;
      c.mtime = info.mtime;
    }
  });
  refreshPath(newPath);
  ui().showToast('Found it — the card points to the new place');
}
