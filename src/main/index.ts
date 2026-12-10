// Portable path redirect must run before anything else touches the disk.
import { paths } from './portable';
import { app, BrowserWindow, nativeImage, net, protocol, shell } from 'electron';
import { pathToFileURL } from 'node:url';
import { ASSET_SCHEME, THEME_SCHEME, THUMB_SCHEME } from '@shared/api';
import { ASSET_NAME } from './assets';
import { join } from 'node:path';
import { initLogger, createLogger } from './logger';
import { SettingsStore } from './settingsStore';
import { WorkspaceStore, sanitizeWorkspaceName } from './workspaceStore';
import { registerIpc } from './ipc';
import { VersionStore } from './versions';
import { THUMB_NAME, Thumbnails } from './thumbnails';
import { FILE_SCHEME, MediaAccess } from './mediaAccess';
import { CoverMap } from './coverMap';
import { FileOps } from './fileOps';
import { SearchService } from './search/searchService';
import { PresetStore } from './presetStore';
import { BoardExporter } from './boardExport';
import { registerPresetIpc } from './ipcPresets';
import { registerThemeIpc } from './ipcThemes';
import { THEME_IMAGE_NAME, ThemeStore } from './themeStore';
import { filesFromArgv } from './fileTypes';
import { Desktop } from './desktop';
import { BoardIndexService } from './boardIndexService';
import { Reminders } from './reminders';
import { DailyBackups } from './dailyBackups';
import { registerBackupIpc } from './ipcBackups';
import { registerWorkspaceIpc } from './ipcWorkspace';
import { ClaudeService } from './claude/claudeService';
import { registerClaudeIpc } from './claude/ipcClaude';
import { appIconPng } from './appIcon';
import { mkdirSync } from 'node:fs';
import { IPC } from '@shared/api';
import type { AppContext } from './context';

initLogger(paths.logs);
const log = createLogger('main');

process.on('uncaughtException', (err) => log.error('uncaught exception', err));
process.on('unhandledRejection', (err) => log.error('unhandled rejection', err));

if (!app.requestSingleInstanceLock({ root: paths.root })) {
  app.quit();
}

// Pictures are served to the window through our own scheme, only from the open workspace's assets folder.
protocol.registerSchemesAsPrivileged([
  { scheme: ASSET_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
  { scheme: THUMB_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
  { scheme: THEME_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
  { scheme: FILE_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }
]);

let mainWindow: BrowserWindow | null = null;
let workspace: WorkspaceStore | null = null;
let desktop: Desktop | null = null;
let windowIcon: Electron.NativeImage | null = null;
/** Started by the Claude connector (or with --background): no window until the user opens it from the tray. */
const background = process.argv.includes('--background') || process.env.MOSAIC_HIDDEN === '1';

/** A window showing the app's page (the main window, or the hidden one that draws board exports). */
function openAppWindow(opts: Electron.BrowserWindowConstructorOptions, hash = ''): BrowserWindow {
  const win = new BrowserWindow({
    backgroundColor: '#17181c',
    title: 'Mosaic',
    icon: (windowIcon ??= nativeImage.createFromBuffer(appIconPng(64))),
    autoHideMenuBar: true,
    ...opts,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: !hash,
      backgroundThrottling: !hash
    }
  });
  // Never navigate the app window away; open external links in the browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (url !== win.webContents.getURL()) e.preventDefault();
  });
  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(`${process.env.ELECTRON_RENDERER_URL}${hash}`);
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'), hash ? { hash: hash.slice(1) } : undefined);
  }
  return win;
}

function createWindow(): BrowserWindow {
  const win = openAppWindow({ width: 1400, height: 900, minWidth: 720, minHeight: 480, show: false });
  win.once('ready-to-show', () => {
    if (!background) win.show();
  });
  // .mosaicpreset / .mosaicboard files Mosaic was started with (double-click in Explorer)
  win.webContents.once('did-finish-load', () => sendOpenFiles(process.argv));
  return win;
}

function sendOpenFiles(argv: string[]): void {
  if (!mainWindow) return;
  for (const req of filesFromArgv(argv)) mainWindow.webContents.send(IPC.systemOpenFile, req);
}

app.on('second-instance', (_e, argv) => {
  // the Claude connector starting Mosaic again while it already runs: stay in the tray
  if (argv.includes('--background')) return;
  if (mainWindow) {
    desktop?.showMain();
    sendOpenFiles(argv);
  }
});

app.whenReady().then(async () => {
  log.info(`Mosaic ${app.getVersion()} starting; root=${paths.root}`);
  const settings = new SettingsStore(paths.settingsFile);
  let s = await settings.load();
  // test runs skip the welcome steps (never in the installed app)
  if (!app.isPackaged && process.env.MOSAIC_SKIP_WELCOME === '1' && !s.onboarded) s = await settings.update({ onboarded: true });
  const wsName = sanitizeWorkspaceName(s.activeWorkspace);
  const wsDir = s.workspaceLocations[wsName] ?? join(paths.workspaces, wsName);
  workspace = await WorkspaceStore.open(wsDir, wsName);
  const versions = new VersionStore(join(paths.backups, workspace.workspace.id));
  const purged = await workspace.purgeTrash(s.trashRetentionDays);
  if (purged) log.info(`emptied ${purged} old trash item(s)`);

  const thumbs = new Thumbnails(paths.thumbnails);
  const media = new MediaAccess();
  const covers = new CoverMap(join(workspace.dir, 'covers.json'));
  mkdirSync(paths.index, { recursive: true });
  const search = new SearchService({
    dbFile: join(paths.index, 'mosaic.sqlite'),
    appRoot: paths.root,
    settings: () => settings.get(),
    workspace: () => {
      if (!workspace) throw new Error('No workspace open');
      return workspace;
    },
    onStatus: (st) => {
      for (const w of BrowserWindow.getAllWindows()) w.webContents.send(IPC.searchStatusChanged, st);
    }
  });
  const boardIndex = new BoardIndexService(() => {
    if (!workspace) throw new Error('No workspace open');
    return workspace;
  });
  workspace.onBoardSaved = (b) => {
    search.boardSaved(b);
    boardIndex.boardSaved(b);
  };
  workspace.onBoardRemoved = (id) => {
    search.boardRemoved();
    boardIndex.boardRemoved(id);
  };
  boardIndex.onChange(() => {
    for (const w of BrowserWindow.getAllWindows()) w.webContents.send(IPC.indexChanged);
  });
  search.start();
  app.on('will-quit', () => search.stop());
  const ctx: AppContext = {
    paths,
    settings,
    workspace: () => {
      if (!workspace) throw new Error('No workspace open');
      return workspace;
    },
    versions: () => versions,
    thumbs,
    media,
    covers: () => covers,
    fileOps: new FileOps(join(paths.data, 'file-operations.jsonl')),
    search,
    presets: new PresetStore(paths.presets),
    themes: new ThemeStore(paths.themes, join(paths.cache, 'theme-images')),
    exporter: new BoardExporter(paths.temp, openAppWindow),
    boardIndex,
    dailyBackups: new DailyBackups(join(paths.backups, workspace.workspace.id, 'daily'), () => {
      if (!workspace) throw new Error('No workspace open');
      return workspace;
    }, () => settings.get())
  };
  registerIpc(ctx);
  registerPresetIpc(ctx);
  registerThemeIpc(ctx);
  registerBackupIpc(ctx);
  registerWorkspaceIpc(ctx);
  protocol.handle(THEME_SCHEME, async (req) => {
    const name = new URL(req.url).pathname.replace(/^\//, '');
    if (!THEME_IMAGE_NAME.test(name)) return new Response('Not found', { status: 404 });
    try {
      const res = await net.fetch(pathToFileURL(join(ctx.themes.imageDir, name)).toString());
      const headers = new Headers(res.headers);
      headers.set('Cache-Control', 'max-age=31536000, immutable');
      return new Response(res.body, { status: res.status, headers });
    } catch {
      return new Response('Not found', { status: 404 });
    }
  });
  protocol.handle(ASSET_SCHEME, async (req) => {
    const name = decodeURIComponent(new URL(req.url).pathname.replace(/^\//, ''));
    if (!workspace || !ASSET_NAME.test(name)) return new Response('Not found', { status: 404 });
    try {
      const res = await net.fetch(pathToFileURL(join(workspace.dir, 'assets', name)).toString());
      const headers = new Headers(res.headers);
      headers.set('Cache-Control', 'max-age=31536000, immutable');
      if (name.endsWith('.svg')) headers.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'");
      return new Response(res.body, { status: res.status, headers });
    } catch {
      return new Response('Not found', { status: 404 });
    }
  });
  protocol.handle(THUMB_SCHEME, async (req) => {
    const name = new URL(req.url).pathname.replace(/^\//, '');
    if (!THUMB_NAME.test(name)) return new Response('Not found', { status: 404 });
    try {
      const res = await net.fetch(pathToFileURL(join(paths.thumbnails, name)).toString());
      const headers = new Headers(res.headers);
      headers.set('Cache-Control', 'max-age=31536000, immutable');
      return new Response(res.body, { status: res.status, headers });
    } catch {
      return new Response('Not found', { status: 404 });
    }
  });
  // Files the window was given a token for (hover previews). Range requests pass through so videos can seek.
  protocol.handle(FILE_SCHEME, async (req) => {
    const file = media.pathFor(req.url);
    if (!file) return new Response('Not found', { status: 404 });
    try {
      const res = await net.fetch(pathToFileURL(file).toString(), { headers: req.headers });
      const headers = new Headers(res.headers);
      // the window reads these to draw waveforms and video frames; the token is the permission
      headers.set('Access-Control-Allow-Origin', '*');
      return new Response(res.body, { status: res.status, headers });
    } catch {
      return new Response('Not found', { status: 404 });
    }
  });
  desktop = new Desktop(ctx, openAppWindow);
  // started in the background: the tray icon is the way in, even when "run in the tray" is off
  desktop.forceTray = background;
  const claude = new ClaudeService(ctx, () => mainWindow, app.getVersion());
  registerClaudeIpc(ctx);
  ctx.onSettingsChanged = (next) => {
    desktop?.apply(next);
    void claude.apply(next);
  };
  mainWindow = createWindow();
  desktop.attachMain(mainWindow);
  desktop.apply(settings.get());
  mainWindow.on('closed', () => (mainWindow = null));
  mainWindow.webContents.on('did-start-loading', () => claude.windowLoading());
  void claude.apply(settings.get());
  app.on('will-quit', () => claude.stopSync());
  // due dates, backlinks and progress across all boards, then reminders
  const reminders = new Reminders(join(paths.data, 'reminders.json'), boardIndex, () => settings.get(), {
    openCard: (boardId, cardId) => desktop?.command({ kind: 'openCard', boardId, cardId }),
    openDueSoon: () => desktop?.command({ kind: 'dueSoon' })
  });
  void boardIndex.start().then(() => reminders.start()).catch((err: unknown) => log.error('board index failed', err));
  app.on('will-quit', () => reminders.stop());
  // one whole-workspace backup a day (tests can make it happen sooner)
  const backupDelay = !app.isPackaged && process.env.MOSAIC_E2E_BACKUP_DELAY ? Number(process.env.MOSAIC_E2E_BACKUP_DELAY) : 60_000;
  ctx.dailyBackups.start(backupDelay);
  app.on('will-quit', () => ctx.dailyBackups.stop());
}).catch((err) => {
  log.error('startup failed', err);
  app.exit(1);
});

app.on('window-all-closed', () => {
  app.quit();
});
