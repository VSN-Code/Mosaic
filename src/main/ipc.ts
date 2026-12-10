import { app, BrowserWindow, clipboard, dialog, ipcMain, shell } from 'electron';
import { execFile, spawn } from 'node:child_process';
import { join } from 'node:path';
import { z } from 'zod';
import { IPC, type AppInfo } from '@shared/api';
import type { Board, BoardElement } from '@shared/model';
import type { Settings } from '@shared/settings';
import type { FileQuery } from '@shared/search';
import { boardSchema, elementSchema, safeId, settingsPatchSchema } from '@shared/validation';
import type { AppContext } from './context';
import { createLogger } from './logger';
import { IMAGE_EXTS, importImageFiles, saveAssetBuffer } from './assets';
import { fetchLinkPreview } from './linkPreview';
import { textHead } from './mediaAccess';
import { findMoved } from './relink';
import { fileInfo, FolderWatchers, folderSummary, isAbsolutePath, listFolder, peekFolder, shortcutTarget } from './files';

const rendererLog = createLogger('renderer');
const mainLog = createLogger('ipc');

/** Registers all IPC handlers. Every input is validated before use. */
export function registerIpc(ctx: AppContext): void {
  ipcMain.handle(IPC.appInfo, (): AppInfo => ({
    version: app.getVersion(),
    root: ctx.paths.root,
    dataDir: ctx.paths.data,
    isPackaged: app.isPackaged,
    platform: process.platform
  }));

  ipcMain.on(IPC.appLog, (_e, level: unknown, message: unknown) => {
    const lvl = z.enum(['info', 'warn', 'error']).safeParse(level);
    const msg = z.string().max(10_000).safeParse(message);
    if (lvl.success && msg.success) rendererLog[lvl.data](msg.data);
  });

  ipcMain.handle(IPC.settingsGet, () => ctx.settings.get());
  ipcMain.handle(IPC.settingsUpdate, async (_e, patch: unknown) => {
    const p = settingsPatchSchema.parse(patch) as Partial<Settings>;
    const next = await ctx.settings.update(p);
    if (Object.keys(p).some((k) => k.startsWith('search'))) ctx.search.configure();
    ctx.onSettingsChanged?.(next);
    return next;
  });

  ipcMain.handle(IPC.indexGet, () => ctx.boardIndex.snapshot());
  ipcMain.handle(IPC.wsCurrent, () => ({ workspace: ctx.workspace().workspace, dir: ctx.workspace().dir }));
  ipcMain.handle(IPC.wsListBoards, () => ctx.workspace().listBoards());
  ipcMain.handle(IPC.wsLoadBoard, (_e, id: unknown) => ctx.workspace().loadBoard(safeId.parse(id)));
  ipcMain.handle(IPC.wsSaveBoard, async (_e, board: unknown) => {
    const b = boardSchema.parse(board) as Board;
    const summary = await ctx.workspace().saveBoard(b);
    // version history must never get in the way of saving
    ctx.versions().maybeSnapshot(b).catch((err: unknown) => mainLog.warn('version snapshot failed', err));
    return summary;
  });
  ipcMain.handle(IPC.wsCreateBoard, (_e, title: unknown, parentId: unknown) =>
    ctx.workspace().createBoard(z.string().max(500).parse(title), safeId.nullable().parse(parentId))
  );
  ipcMain.handle(IPC.wsTrashBoard, (_e, id: unknown) => ctx.workspace().trashBoard(safeId.parse(id)));
  ipcMain.handle(IPC.wsRenameBoard, (_e, id: unknown, title: unknown) =>
    ctx.workspace().renameBoard(safeId.parse(id), z.string().max(500).parse(title))
  );

  const elements = z.array(elementSchema).max(50_000);
  ipcMain.handle(IPC.trashList, () => ctx.workspace().listTrash());
  ipcMain.handle(IPC.trashPut, (_e, boardId: unknown, els: unknown) =>
    ctx.workspace().trashElements(safeId.parse(boardId), elements.parse(els) as BoardElement[])
  );
  ipcMain.handle(IPC.trashTake, (_e, id: unknown) => ctx.workspace().takeTrashEntry(z.string().max(100).parse(id)));
  ipcMain.handle(IPC.trashRestoreClosed, (_e, boardId: unknown, els: unknown) =>
    ctx.workspace().addElementsToBoard(safeId.parse(boardId), elements.parse(els) as BoardElement[])
  );

  const assetsDir = () => join(ctx.workspace().dir, 'assets');
  ipcMain.handle(IPC.assetSaveImage, (_e, bytes: unknown, ext: unknown) => {
    if (!(bytes instanceof Uint8Array)) throw new Error('Expected image bytes');
    return saveAssetBuffer(assetsDir(), bytes, z.string().max(10).parse(ext));
  });
  const pathList = z.array(z.string().min(3).max(4000)).max(500);
  ipcMain.handle(IPC.assetImportImages, (_e, paths: unknown) => importImageFiles(assetsDir(), pathList.parse(paths)));
  ipcMain.handle(IPC.assetPickImages, async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const opts: Electron.OpenDialogOptions = {
      title: 'Add images',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Images', extensions: [...IMAGE_EXTS] }]
    };
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    if (res.canceled) return [];
    return importImageFiles(assetsDir(), res.filePaths);
  });
  ipcMain.handle(IPC.linkPreview, async (_e, url: unknown) => {
    if (!ctx.settings.get().linkPreviews) throw new Error('Link previews are switched off');
    return fetchLinkPreview(z.string().url().max(4000).parse(url), assetsDir());
  });

  ipcMain.handle(IPC.versionsList, (_e, boardId: unknown) => ctx.versions().list(safeId.parse(boardId)));
  ipcMain.handle(IPC.versionsLoad, (_e, boardId: unknown, versionId: unknown) =>
    ctx.versions().load(safeId.parse(boardId), z.string().max(40).parse(versionId))
  );
  ipcMain.handle(IPC.versionsSave, (_e, board: unknown) => ctx.versions().save(boardSchema.parse(board) as Board, true));

  // ---------- files and folders on disk ----------
  const absPath = z.string().min(1).max(4000).refine(isAbsolutePath, 'Expected a full path');
  const smartFilter = z
    .object({
      pattern: z.string().max(500),
      recursive: z.boolean(),
      sort: z.enum(['name', 'newest', 'oldest', 'largest']),
      limit: z.number().int().min(1).max(5000)
    })
    .nullable();
  const watchers = new FolderWatchers(IPC.filesChanged);
  app.on('will-quit', () => watchers.closeAll());
  const dialogFor = async (e: Electron.IpcMainInvokeEvent, opts: Electron.OpenDialogOptions) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    return win ? dialog.showOpenDialog(win, opts) : dialog.showOpenDialog(opts);
  };

  ipcMain.handle(IPC.filesInfo, (_e, paths: unknown) => Promise.all(z.array(absPath).max(500).parse(paths).map(fileInfo)));
  ipcMain.handle(IPC.filesShortcut, (_e, path: unknown) => shortcutTarget(absPath.parse(path)));
  ipcMain.handle(IPC.filesList, (_e, dir: unknown, filter: unknown) => listFolder(absPath.parse(dir), smartFilter.parse(filter)));
  ipcMain.handle(IPC.filesPeek, (_e, dir: unknown) => peekFolder(absPath.parse(dir)));
  ipcMain.handle(IPC.filesSummary, (_e, dir: unknown, fresh: unknown) => folderSummary(absPath.parse(dir), fresh === true));
  ipcMain.on(IPC.filesWatch, (e, dir: unknown) => {
    const d = absPath.safeParse(dir);
    if (d.success) watchers.watch(e.sender, d.data);
  });
  ipcMain.on(IPC.filesUnwatch, (e, dir: unknown) => {
    const d = absPath.safeParse(dir);
    if (d.success) watchers.unwatch(e.sender, d.data);
  });
  ipcMain.handle(IPC.filesPickFiles, async (e) => {
    const res = await dialogFor(e, { title: 'Add files', properties: ['openFile', 'multiSelections', 'dontAddToRecent'] });
    return res.canceled ? [] : res.filePaths;
  });
  ipcMain.handle(IPC.filesPickFolder, async (e) => {
    const res = await dialogFor(e, { title: 'Choose a folder', properties: ['openDirectory', 'dontAddToRecent'] });
    return res.canceled ? null : (res.filePaths[0] ?? null);
  });
  // Opening is always something the user asked for (double-click or the menu).
  ipcMain.handle(IPC.filesOpen, (_e, path: unknown) => shell.openPath(absPath.parse(path)));
  ipcMain.handle(IPC.filesOpenWith, (_e, path: unknown) => {
    const p = absPath.parse(path);
    if (process.platform !== 'win32') return;
    // Windows' own "Open with" chooser; the path is one argument, never parsed by a shell.
    spawn('rundll32.exe', ['shell32.dll,OpenAs_RunDLL', p], { detached: true, stdio: 'ignore', windowsHide: false }).unref();
  });
  ipcMain.on(IPC.filesShow, (_e, path: unknown) => {
    const p = absPath.safeParse(path);
    if (p.success) shell.showItemInFolder(p.data);
  });
  ipcMain.handle(IPC.filesMediaUrl, (_e, path: unknown) => ctx.media.urlFor(absPath.parse(path)));
  ipcMain.handle(IPC.filesTextHead, (_e, path: unknown) => textHead(absPath.parse(path)).catch(() => ''));
  ipcMain.handle(IPC.filesClipboard, () => clipboardFilePaths());
  ipcMain.handle(IPC.filesFindMoved, (_e, name: unknown, size: unknown, mtime: unknown, near: unknown) =>
    findMoved(
      z.string().min(1).max(260).parse(name),
      z.number().nonnegative().nullable().parse(size),
      z.string().max(40).nullable().parse(mtime),
      absPath.nullable().parse(near),
      ctx.settings.get().pathRoots.map((r) => r.path)
    )
  );
  ipcMain.handle(IPC.filesCopyPath, (_e, path: unknown) => clipboard.writeText(z.string().min(1).max(4000).parse(path)));

  // Real file changes. Each one asks in a Windows confirmation box (inside FileOps) before touching anything.
  const winOf = (e: Electron.IpcMainInvokeEvent) => BrowserWindow.fromWebContents(e.sender);
  const name = z.string().min(1).max(255);
  ipcMain.handle(IPC.opsRename, (e, path: unknown, newName: unknown) => ctx.fileOps.rename(winOf(e), absPath.parse(path), name.parse(newName)));
  ipcMain.handle(IPC.opsTransfer, (e, paths: unknown, dest: unknown, only: unknown) =>
    ctx.fileOps.transfer(winOf(e), z.array(absPath).min(1).max(200).parse(paths), absPath.parse(dest), z.enum(['copy', 'move']).optional().parse(only))
  );
  ipcMain.handle(IPC.opsNewFolder, (e, parent: unknown, folderName: unknown) => ctx.fileOps.newFolder(winOf(e), absPath.parse(parent), name.parse(folderName)));
  ipcMain.handle(IPC.opsUndo, (e, id: unknown) => ctx.fileOps.undo(winOf(e), z.string().uuid().parse(id)));
  ipcMain.handle(IPC.opsList, () => ctx.fileOps.list());
  ipcMain.handle(IPC.coversAll, () => ctx.covers().all());
  ipcMain.handle(IPC.coversSet, (_e, key: unknown, cover: unknown) => ctx.covers().set(z.string().parse(key), cover));
  ipcMain.handle(IPC.thumbsGet, (_e, path: unknown) => ctx.thumbs.get(absPath.parse(path)));
  ipcMain.handle(IPC.thumbsStore, (_e, path: unknown, png: unknown) => {
    if (!(png instanceof Uint8Array)) throw new Error('Expected PNG bytes');
    return ctx.thumbs.store(absPath.parse(path), png);
  });

  const searchText = z.string().max(500);
  const fileQuery = z.object({
    text: searchText,
    category: z.string().max(20).optional(),
    ext: z.string().max(20).optional(),
    size: z.enum(['any', 'tiny', 'small', 'medium', 'large', 'huge']).optional(),
    modified: z.enum(['any', 'day', 'week', 'month', 'year']).optional(),
    location: z.string().max(1000).optional(),
    sort: z.enum(['relevance', 'name', 'date', 'size']).optional(),
    limit: z.number().int().min(1).max(1000).optional()
  });
  ipcMain.handle(IPC.searchCards, (_e, text: unknown, limit: unknown) =>
    ctx.search.searchCards(searchText.parse(text), z.number().int().min(1).max(500).optional().parse(limit))
  );
  ipcMain.handle(IPC.searchBoards, (_e, text: unknown) => ctx.search.searchBoards(searchText.parse(text)));
  ipcMain.handle(IPC.searchFiles, (_e, q: unknown) => ctx.search.searchFiles(fileQuery.parse(q) as FileQuery));
  ipcMain.handle(IPC.searchStatus, () => ctx.search.status());
  ipcMain.on(IPC.searchPause, () => ctx.search.pause());
  ipcMain.on(IPC.searchResume, () => ctx.search.resume());
  ipcMain.on(IPC.searchRescan, (_e, full: unknown) => ctx.search.rescan(z.boolean().parse(full)));
}

/** Files copied in Explorer. Electron can't read that clipboard format, so Windows PowerShell does. */
const LINE_BREAK = /\r?\n/;

function clipboardFilePaths(): Promise<string[]> {
  if (process.platform !== 'win32') return Promise.resolve([]);
  const script =
    "[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-Clipboard -Format FileDropList -ErrorAction SilentlyContinue | ForEach-Object { $_.FullName }";
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { timeout: 10_000, windowsHide: true },
      (_err, stdout) => resolve(String(stdout ?? '').split(LINE_BREAK).map((l) => l.trim()).filter(isAbsolutePath).slice(0, 500))
    );
  });
}
