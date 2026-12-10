import { contextBridge, ipcRenderer, webUtils } from 'electron';
import { IPC, type AppCommand, type CapturePayload, type MosaicApi, type OpenFileRequest } from '../shared/api';
import type { ClaudeActivity, ClaudeStatus } from '../shared/claudeTools';

// Files opened with Mosaic can arrive before the page is ready to handle them: keep them until it is.
const pendingOpenFiles: OpenFileRequest[] = [];
const openFileHandlers = new Set<(req: OpenFileRequest) => void>();
ipcRenderer.on(IPC.systemOpenFile, (_e, req: unknown) => {
  if (!req || typeof req !== 'object') return;
  const r = req as OpenFileRequest;
  if (openFileHandlers.size) for (const h of openFileHandlers) h(r);
  else pendingOpenFiles.push(r);
});

/** Subscribes to a message from the main process; returns a function that stops listening. */
function listen(channel: string, cb: (arg: unknown) => void): () => void {
  const h = (_e: Electron.IpcRendererEvent, arg: unknown) => cb(arg);
  ipcRenderer.on(channel, h);
  return () => ipcRenderer.removeListener(channel, h);
}

const api: MosaicApi = {
  platform: process.platform,
  app: {
    info: () => ipcRenderer.invoke(IPC.appInfo),
    log: (level, message) => ipcRenderer.send(IPC.appLog, level, message),
    diagnostics: () => ipcRenderer.invoke(IPC.appDiagnostics),
    openLogs: () => ipcRenderer.send(IPC.appOpenLogs),
    onCommand: (cb) => listen(IPC.appCommand, (cmd) => cb(cmd as AppCommand))
  },
  capture: {
    open: () => ipcRenderer.send(IPC.captureOpen),
    close: () => ipcRenderer.send(IPC.captureClose),
    submit: (payload) => ipcRenderer.invoke(IPC.captureSubmit, payload),
    snip: () => ipcRenderer.invoke(IPC.captureSnip),
    onShown: (cb) => listen(IPC.captureShown, () => cb()),
    onIncoming: (cb) => {
      const h = (_e: Electron.IpcRendererEvent, reqId: unknown, payload: unknown) => {
        void cb(payload as CapturePayload)
          .catch((err: unknown) => ({ ok: false, boardTitle: '', count: 0, message: String((err as Error)?.message ?? err) }))
          .then((res) => ipcRenderer.send(IPC.captureHandled, reqId, res));
      };
      ipcRenderer.on(IPC.captureIncoming, h);
      return () => ipcRenderer.removeListener(IPC.captureIncoming, h);
    },
    screenshotToBoard: () => ipcRenderer.send(IPC.captureScreenshot),
    onScreenshot: (cb) => listen(IPC.captureScreenshotTaken, (asset) => typeof asset === 'string' && cb(asset))
  },
  snip: {
    job: () => ipcRenderer.invoke(IPC.snipJob),
    done: (rect) => ipcRenderer.send(IPC.snipDone, rect)
  },
  settings: {
    get: () => ipcRenderer.invoke(IPC.settingsGet),
    update: (patch) => ipcRenderer.invoke(IPC.settingsUpdate, patch)
  },
  workspace: {
    current: () => ipcRenderer.invoke(IPC.wsCurrent),
    listBoards: () => ipcRenderer.invoke(IPC.wsListBoards),
    loadBoard: (id) => ipcRenderer.invoke(IPC.wsLoadBoard, id),
    saveBoard: (board) => ipcRenderer.invoke(IPC.wsSaveBoard, board),
    createBoard: (title, parentId) => ipcRenderer.invoke(IPC.wsCreateBoard, title, parentId),
    trashBoard: (id) => ipcRenderer.invoke(IPC.wsTrashBoard, id),
    renameBoard: (id, title) => ipcRenderer.invoke(IPC.wsRenameBoard, id, title),
    move: () => ipcRenderer.invoke(IPC.workspaceMove),
    useFolder: () => ipcRenderer.invoke(IPC.workspaceUseFolder),
    showFolder: () => void ipcRenderer.invoke(IPC.workspaceShowFolder)
  },
  index: {
    get: () => ipcRenderer.invoke(IPC.indexGet),
    onChanged: (cb) => listen(IPC.indexChanged, () => cb())
  },
  importer: {
    pickMilanote: () => ipcRenderer.invoke(IPC.importMilanote)
  },
  claude: {
    status: () => ipcRenderer.invoke(IPC.claudeStatus),
    onStatus: (cb) => listen(IPC.claudeStatusChanged, (s) => cb(s as ClaudeStatus)),
    activity: () => ipcRenderer.invoke(IPC.claudeActivity),
    onActivity: (cb) => listen(IPC.claudeActivityChanged, (l) => Array.isArray(l) && cb(l as ClaudeActivity[])),
    clearActivity: () => ipcRenderer.invoke(IPC.claudeClearActivity),
    undoLast: () => ipcRenderer.invoke(IPC.claudeUndoLast),
    trustSession: (on) => ipcRenderer.invoke(IPC.claudeTrust, on),
    setup: () => ipcRenderer.invoke(IPC.claudeSetup),
    addToDesktop: () => ipcRenderer.invoke(IPC.claudeAddToDesktop),
    findCard: (cardId) => ipcRenderer.invoke(IPC.claudeFindCard, cardId),
    onRun: (handler) => {
      const h = (_e: Electron.IpcRendererEvent, reqId: unknown, tool: unknown, args: unknown, tag: unknown) => {
        if (typeof reqId !== 'number' || typeof tool !== 'string') return;
        handler(tool, (args && typeof args === 'object' ? args : {}) as Record<string, unknown>, typeof tag === 'string' ? tag : '')
          .then((result) => ipcRenderer.send(IPC.claudeDone, reqId, { ok: true, result }))
          .catch((err: unknown) => ipcRenderer.send(IPC.claudeDone, reqId, { ok: false, error: String((err as Error)?.message ?? err) }));
      };
      ipcRenderer.on(IPC.claudeRun, h);
      return () => ipcRenderer.removeListener(IPC.claudeRun, h);
    },
    ready: () => ipcRenderer.send(IPC.claudeReady)
  },
  backups: {
    list: () => ipcRenderer.invoke(IPC.backupsList),
    backupNow: () => ipcRenderer.invoke(IPC.backupsNow),
    restore: (name) => ipcRenderer.invoke(IPC.backupsRestore, name),
    showFolder: () => ipcRenderer.send(IPC.backupsShowFolder)
  },
  trash: {
    list: () => ipcRenderer.invoke(IPC.trashList),
    putElements: (boardId, elements) => ipcRenderer.invoke(IPC.trashPut, boardId, elements),
    take: (entryId) => ipcRenderer.invoke(IPC.trashTake, entryId),
    restoreToClosedBoard: (boardId, elements) => ipcRenderer.invoke(IPC.trashRestoreClosed, boardId, elements)
  },
  assets: {
    saveImage: (bytes, ext) => ipcRenderer.invoke(IPC.assetSaveImage, bytes, ext),
    importImages: (paths) => ipcRenderer.invoke(IPC.assetImportImages, paths),
    pickImages: () => ipcRenderer.invoke(IPC.assetPickImages)
  },
  links: {
    preview: (url) => ipcRenderer.invoke(IPC.linkPreview, url)
  },
  versions: {
    list: (boardId) => ipcRenderer.invoke(IPC.versionsList, boardId),
    load: (boardId, versionId) => ipcRenderer.invoke(IPC.versionsLoad, boardId, versionId),
    saveNow: (board) => ipcRenderer.invoke(IPC.versionsSave, board)
  },
  files: {
    pathFor: (file) => {
      try {
        return webUtils.getPathForFile(file);
      } catch {
        return '';
      }
    },
    info: (paths) => ipcRenderer.invoke(IPC.filesInfo, paths),
    shortcutTarget: (path) => ipcRenderer.invoke(IPC.filesShortcut, path),
    list: (dir, filter) => ipcRenderer.invoke(IPC.filesList, dir, filter),
    peek: (dir) => ipcRenderer.invoke(IPC.filesPeek, dir),
    summary: (dir, fresh) => ipcRenderer.invoke(IPC.filesSummary, dir, fresh === true),
    watch: (dir) => ipcRenderer.send(IPC.filesWatch, dir),
    unwatch: (dir) => ipcRenderer.send(IPC.filesUnwatch, dir),
    onFolderChanged: (cb) => {
      const listener = (_e: unknown, dir: unknown) => {
        if (typeof dir === 'string') cb(dir);
      };
      ipcRenderer.on(IPC.filesChanged, listener);
      return () => ipcRenderer.removeListener(IPC.filesChanged, listener);
    },
    pickFiles: () => ipcRenderer.invoke(IPC.filesPickFiles),
    pickFolder: () => ipcRenderer.invoke(IPC.filesPickFolder),
    open: (path) => ipcRenderer.invoke(IPC.filesOpen, path),
    openWith: (path) => ipcRenderer.invoke(IPC.filesOpenWith, path),
    showInFolder: (path) => ipcRenderer.send(IPC.filesShow, path),
    mediaUrl: (path) => ipcRenderer.invoke(IPC.filesMediaUrl, path),
    textHead: (path) => ipcRenderer.invoke(IPC.filesTextHead, path),
    clipboardPaths: () => ipcRenderer.invoke(IPC.filesClipboard),
    findMoved: (name, size, mtime, near) => ipcRenderer.invoke(IPC.filesFindMoved, name, size, mtime, near),
    copyPath: (path) => ipcRenderer.invoke(IPC.filesCopyPath, path)
  },
  fileOps: {
    rename: (path, newName) => ipcRenderer.invoke(IPC.opsRename, path, newName),
    transfer: (paths, destDir, only) => ipcRenderer.invoke(IPC.opsTransfer, paths, destDir, only),
    newFolder: (parent, name) => ipcRenderer.invoke(IPC.opsNewFolder, parent, name),
    undo: (id) => ipcRenderer.invoke(IPC.opsUndo, id),
    list: () => ipcRenderer.invoke(IPC.opsList)
  },
  covers: {
    all: () => ipcRenderer.invoke(IPC.coversAll),
    set: (key, cover) => ipcRenderer.invoke(IPC.coversSet, key, cover)
  },
  thumbs: {
    get: (path) => ipcRenderer.invoke(IPC.thumbsGet, path),
    store: (path, png) => ipcRenderer.invoke(IPC.thumbsStore, path, png)
  },
  search: {
    cards: (text, limit) => ipcRenderer.invoke(IPC.searchCards, text, limit),
    boards: (text) => ipcRenderer.invoke(IPC.searchBoards, text),
    files: (query) => ipcRenderer.invoke(IPC.searchFiles, query),
    status: () => ipcRenderer.invoke(IPC.searchStatus),
    onStatus: (cb) => {
      const listener = (_e: unknown, s: unknown) => {
        if (s && typeof s === 'object') cb(s as Parameters<typeof cb>[0]);
      };
      ipcRenderer.on(IPC.searchStatusChanged, listener);
      return () => ipcRenderer.removeListener(IPC.searchStatusChanged, listener);
    },
    pause: () => ipcRenderer.send(IPC.searchPause),
    resume: () => ipcRenderer.send(IPC.searchResume),
    rescan: (full) => ipcRenderer.send(IPC.searchRescan, full)
  },
  presets: {
    list: () => ipcRenderer.invoke(IPC.presetsList),
    save: (input) => ipcRenderer.invoke(IPC.presetsSave, input),
    insert: (id, values, mode, parentBoardId) => ipcRenderer.invoke(IPC.presetsInsert, id, values, mode, parentBoardId),
    checkScaffold: (id, values, base) => ipcRenderer.invoke(IPC.presetsCheckScaffold, id, values, base),
    scaffold: (id, values, base) => ipcRenderer.invoke(IPC.presetsScaffold, id, values, base),
    importFile: (path) => ipcRenderer.invoke(IPC.presetsImport, path),
    exportFile: (id) => ipcRenderer.invoke(IPC.presetsExport, id),
    remove: (id) => ipcRenderer.invoke(IPC.presetsRemove, id),
    showFolder: () => ipcRenderer.send(IPC.presetsShowFolder)
  },
  packages: {
    exportBoard: (boardId, mode) => ipcRenderer.invoke(IPC.packagesExport, boardId, mode),
    importBoard: (path, parentBoardId) => ipcRenderer.invoke(IPC.packagesImport, path, parentBoardId)
  },
  exports: {
    image: (boardId, format) => ipcRenderer.invoke(IPC.exportsImage, boardId, format),
    markdown: (title, markdown, assets) => ipcRenderer.invoke(IPC.exportsMarkdown, title, markdown, assets)
  },
  themes: {
    list: () => ipcRenderer.invoke(IPC.themesList),
    save: (theme) => ipcRenderer.invoke(IPC.themesSave, theme),
    importFile: (path) => ipcRenderer.invoke(IPC.themesImport, path),
    exportFile: (id) => ipcRenderer.invoke(IPC.themesExport, id),
    remove: (id) => ipcRenderer.invoke(IPC.themesRemove, id),
    pickImage: () => ipcRenderer.invoke(IPC.themesPickImage),
    showFolder: () => ipcRenderer.send(IPC.themesShowFolder)
  },
  system: {
    fonts: () => ipcRenderer.invoke(IPC.systemFonts),
    hotkeys: () => ipcRenderer.invoke(IPC.systemHotkeys),
    onOpenFile: (cb) => {
      openFileHandlers.add(cb);
      for (const req of pendingOpenFiles.splice(0)) cb(req);
      return () => openFileHandlers.delete(cb);
    },
    fileTypes: () => ipcRenderer.invoke(IPC.systemFileTypes),
    setFileTypes: (on) => ipcRenderer.invoke(IPC.systemSetFileTypes, on)
  },
  exportView: {
    job: () => ipcRenderer.invoke(IPC.exportViewJob),
    capture: (place) => ipcRenderer.invoke(IPC.exportViewCapture, place),
    finish: (ok, size, message) => ipcRenderer.send(IPC.exportViewFinish, ok, size, message)
  }
};

contextBridge.exposeInMainWorld('mosaic', api);
