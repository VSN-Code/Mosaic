import type { Board, BoardElement, BoardSummary, CoverRef, SmartFilter, Workspace } from './model';
import type { Settings } from './settings';
import type { BoardHit, CardHit, FileQuery, FileResults, IndexStatus } from './search';
import type { PresetSummary, PresetVariable, ScaffoldEntry, ScaffoldPlan } from './presets';
import type { Theme, ThemeSummary } from './themes';
import type { IndexSnapshot } from './boardIndex';
import type { ClaudeActivity, ClaudeStatus, ConnectorSetup, DesktopConfigResult, WindowToolResult } from './claudeTools';

/** Everything the renderer may ask the main process to do. Kept minimal on purpose. */
export interface MosaicApi {
  /** process.platform of this PC ('win32', 'linux'): decides how file paths are written. */
  platform: string;
  app: {
    info(): Promise<AppInfo>;
    log(level: 'info' | 'warn' | 'error', message: string): void;
    /** Text about this copy of Mosaic and the PC (no personal folders), also put on the clipboard. */
    diagnostics(): Promise<string>;
    openLogs(): void;
    /** Something asked the window to do something (tray menu, notification click). */
    onCommand(cb: (cmd: AppCommand) => void): () => void;
  };
  capture: {
    /** Opens the quick capture window. */
    open(): void;
    close(): void;
    /** From the quick capture window: adds the items to a board's Unsorted panel. */
    submit(payload: CapturePayload): Promise<CaptureResult>;
    /** From the quick capture window: drag a box over the screen; returns the picture's asset name. */
    snip(): Promise<string | null>;
    /** The capture window was shown again (reset it). */
    onShown(cb: () => void): () => void;
    /** In the main window: puts captured items on their board. */
    onIncoming(cb: (payload: CapturePayload) => Promise<CaptureResult>): () => void;
    /** Screenshot straight onto the open board. */
    screenshotToBoard(): void;
    onScreenshot(cb: (asset: string) => void): () => void;
  };
  snip: {
    /** In the screenshot window: the picture of the screen to choose from. */
    job(): Promise<SnipJob | null>;
    /** The chosen box in window pixels, or null to cancel. */
    done(rect: { x: number; y: number; w: number; h: number } | null): void;
  };
  settings: {
    get(): Promise<Settings>;
    update(patch: Partial<Settings>): Promise<Settings>;
  };
  workspace: {
    current(): Promise<WorkspaceInfo>;
    listBoards(): Promise<BoardSummary[]>;
    loadBoard(id: string): Promise<Board>;
    saveBoard(board: Board): Promise<BoardSummary>;
    createBoard(title: string, parentId: string | null): Promise<Board>;
    trashBoard(id: string): Promise<void>;
    renameBoard(id: string, title: string): Promise<BoardSummary>;
    /** Copies the workspace to a folder the user picks, then uses it (Mosaic restarts). */
    move(): Promise<WorkspaceMoveResult>;
    /** Uses a workspace folder from another PC or a sync folder (Mosaic restarts). */
    useFolder(): Promise<WorkspaceMoveResult>;
    showFolder(): void;
  };
  /** Facts across all boards: due dates, links between cards, progress. */
  index: {
    get(): Promise<IndexSnapshot>;
    onChanged(cb: () => void): () => void;
  };
  /** Reading a Milanote export (the window turns it into boards). */
  importer: {
    /** Asks for a file; null when the person cancels. */
    pickMilanote(): Promise<ImportSource | null>;
  };
  /** The Claude connector (Settings → Claude, the activity log, and the changes Claude asks for). */
  claude: {
    status(): Promise<ClaudeStatus>;
    onStatus(cb: (s: ClaudeStatus) => void): () => void;
    activity(): Promise<ClaudeActivity[]>;
    onActivity(cb: (list: ClaudeActivity[]) => void): () => void;
    clearActivity(): Promise<void>;
    undoLast(): Promise<{ ok: boolean; result?: unknown; error?: string }>;
    /** Don't ask before Claude creates folders, until Mosaic closes. */
    trustSession(on: boolean): Promise<ClaudeStatus>;
    /** How Claude Desktop / Claude Code start the connector. */
    setup(): Promise<ConnectorSetup>;
    /** Adds Mosaic to Claude Desktop's config (after asking, with backups). */
    addToDesktop(): Promise<DesktopConfigResult>;
    /** Which board a card is on (looks through saved boards). */
    findCard(cardId: string): Promise<string | null>;
    /** The window handles the changes Claude asks for. */
    onRun(handler: (tool: string, args: Record<string, unknown>, tag: string) => Promise<WindowToolResult>): () => void;
    /** Tells Mosaic the window can take Claude's changes now. */
    ready(): void;
  };
  /** Daily whole-workspace backups (zips in the app's backups folder). */
  backups: {
    list(): Promise<DailyBackupInfo[]>;
    /** Makes a backup straight away; returns the new list. */
    backupNow(): Promise<DailyBackupInfo[]>;
    /** Puts the workspace back as it was (after asking). The window reloads afterwards. */
    restore(name: string): Promise<RestoreResult>;
    showFolder(): void;
  };
  trash: {
    list(): Promise<TrashEntrySummary[]>;
    putElements(boardId: string, elements: BoardElement[]): Promise<TrashEntrySummary>;
    /** Removes the entry from the trash and returns it so the caller can put the items back. */
    take(entryId: string): Promise<TrashEntry>;
    restoreToClosedBoard(boardId: string, elements: BoardElement[]): Promise<void>;
  };
  assets: {
    /** Stores image bytes (e.g. pasted from the clipboard) in the workspace; returns the asset name. */
    saveImage(bytes: Uint8Array, ext: string): Promise<string>;
    /** Copies image files the user dropped or picked into the workspace (originals untouched). */
    importImages(paths: string[]): Promise<ImportedImage[]>;
    /** Opens the system file picker for images and imports the chosen ones. */
    pickImages(): Promise<ImportedImage[]>;
  };
  links: {
    /** Fetches title/description/picture for a web link. Fails when previews are switched off. */
    preview(url: string): Promise<LinkPreview>;
  };
  versions: {
    list(boardId: string): Promise<VersionInfo[]>;
    load(boardId: string, versionId: string): Promise<Board>;
    /** Keeps a copy of the board as it is now. */
    saveNow(board: Board): Promise<VersionInfo>;
  };
  files: {
    /** Full path of a file dropped from Explorer ('' when it has none). */
    pathFor(file: File): string;
    /** Details of files/folders (never opens them, so cloud-only files stay in the cloud). */
    info(paths: string[]): Promise<FileInfo[]>;
    /** Where a Windows shortcut (.lnk) points, or null. */
    shortcutTarget(path: string): Promise<string | null>;
    list(dir: string, filter: SmartFilter | null): Promise<FolderListing>;
    /** A few pictures from inside a folder (looking into subfolders if needed), for its cover. */
    peek(dir: string): Promise<FolderEntry[]>;
    /** Item count and total size, worked out in the background. */
    summary(dir: string, fresh?: boolean): Promise<FolderSummary>;
    watch(dir: string): void;
    unwatch(dir: string): void;
    /** Called (debounced) when a watched folder changes. Returns a function that stops listening. */
    onFolderChanged(cb: (dir: string) => void): () => void;
    pickFiles(): Promise<string[]>;
    pickFolder(): Promise<string | null>;
    open(path: string): Promise<string>;
    openWith(path: string): Promise<void>;
    showInFolder(path: string): void;
    /** A URL to play/show a picture, video or sound file (null for other types or cloud-only files). */
    mediaUrl(path: string): Promise<string | null>;
    /** The first lines of a text file. */
    textHead(path: string): Promise<string>;
    /** Files copied in Explorer (Ctrl+C), if any. */
    clipboardPaths(): Promise<string[]>;
    /** Looks for a moved file (same name, size, date) in the path roots and near where it was. */
    findMoved(name: string, size: number | null, mtime: string | null, near: string | null): Promise<MovedCandidate[]>;
    /** Copies a path as text to the clipboard. */
    copyPath(path: string): Promise<void>;
  };
  fileOps: {
    /** Each asks for confirmation in a Windows box first; null/[] means the user said no. */
    rename(path: string, newName: string): Promise<FileOp | null>;
    transfer(paths: string[], destDir: string, only?: 'copy' | 'move'): Promise<FileOp[]>;
    newFolder(parent: string, name: string): Promise<FileOp | null>;
    undo(id: string): Promise<FileOp | null>;
    list(): Promise<FileOp[]>;
  };
  covers: {
    /** Covers set "everywhere" for a path (key: the portable path, lower-case). */
    all(): Promise<Record<string, CoverRef>>;
    set(key: string, cover: CoverRef | null): Promise<Record<string, CoverRef>>;
  };
  thumbs: {
    /** Cached thumbnail name for a file (see thumbUrl), or null when there's no real thumbnail. */
    get(path: string): Promise<string | null>;
    /** Saves a thumbnail the window drew itself (PNG bytes). */
    store(path: string, png: Uint8Array): Promise<string | null>;
  };
  search: {
    /** Cards on every board whose text matches. */
    cards(text: string, limit?: number): Promise<CardHit[]>;
    /** Boards whose title matches. */
    boards(text: string): Promise<BoardHit[]>;
    /** Files and folders by name (and text, if switched on) in the folders chosen in Settings. */
    files(query: FileQuery): Promise<FileResults>;
    status(): Promise<IndexStatus>;
    /** Called when the file index's progress changes. Returns a function that stops listening. */
    onStatus(cb: (s: IndexStatus) => void): () => void;
    pause(): void;
    resume(): void;
    /** Reads the folders again; full = even folders that look unchanged. */
    rescan(full: boolean): void;
  };
  presets: {
    /** Built-in presets first, then the ones in data/presets. */
    list(): Promise<PresetSummary[]>;
    /** Saves cards (and the boards inside them) as a new preset file. */
    save(input: SavePresetInput): Promise<PresetSummary>;
    /** Makes fresh cards (and nested boards) from a preset with the placeholders filled in. */
    insert(id: string, values: Record<string, string>, mode: 'cards' | 'board', parentBoardId: string): Promise<PresetInsertResult>;
    /** The exact folders/files the preset would create, and which already exist. Touches nothing. */
    checkScaffold(id: string, values: Record<string, string>, base: string | null): Promise<ScaffoldCheck>;
    /** Creates them after a Windows confirmation listing every path. */
    scaffold(id: string, values: Record<string, string>, base: string | null): Promise<ScaffoldOutcome>;
    /** Imports a .mosaicpreset (asks for one when path is null). */
    importFile(path: string | null): Promise<PresetSummary | null>;
    /** Saves a copy of a preset where the user chooses. */
    exportFile(id: string): Promise<string | null>;
    /** Sends a preset file to the Recycle Bin (after asking). */
    remove(id: string): Promise<boolean>;
    showFolder(): void;
  };
  packages: {
    /** Saves a board (with the boards inside it) as a .mosaicboard file. */
    exportBoard(boardId: string, mode: 'reference' | 'embed'): Promise<string | null>;
    /** Adds a .mosaicboard as a new board inside `parentBoardId` (asks for the file when path is null). */
    importBoard(path: string | null, parentBoardId: string): Promise<PackageImportResult | null>;
  };
  exports: {
    /** Picture of the whole board (PNG), the same as a PDF, or printed. Returns the saved file. */
    image(boardId: string, format: 'png' | 'pdf' | 'print'): Promise<string | null>;
    /** Writes Markdown made by the window; pictures are copied next to it. */
    markdown(title: string, markdown: string, assets: string[]): Promise<string | null>;
  };
  themes: {
    list(): Promise<ThemeSummary[]>;
    /** Saves a user theme (a built-in's id gets a fresh id, so built-ins are never changed). */
    save(theme: Theme): Promise<ThemeSummary>;
    /** Adds a .mosaictheme file (asks for one when path is null). */
    importFile(path: string | null): Promise<ThemeSummary | null>;
    /** Saves a copy of the theme where the user chooses; returns the path or null. */
    exportFile(id: string): Promise<string | null>;
    /** Sends a user theme's file to the Recycle Bin after asking. */
    remove(id: string): Promise<boolean>;
    /** Lets the user pick a picture for the canvas; returns its name (or null). */
    pickImage(): Promise<string | null>;
    showFolder(): void;
  };
  system: {
    /** Names of the fonts installed in Windows. */
    fonts(): Promise<string[]>;
    /** Whether the system-wide shortcuts could be set up. */
    hotkeys(): Promise<HotkeyStatus>;
    /** A .mosaicpreset or .mosaicboard was opened with Mosaic (double-click in Explorer). */
    onOpenFile(cb: (req: OpenFileRequest) => void): () => void;
    fileTypes(): Promise<FileTypesStatus>;
    /** Adds or removes "open with Mosaic" for .mosaicpreset and .mosaicboard (for this Windows user). */
    setFileTypes(on: boolean): Promise<FileTypesStatus>;
  };
  exportView: {
    /** In the hidden export window: what to draw. */
    job(): Promise<ExportJob | null>;
    /** Takes a picture of the top-left w×h of the window and puts it at x, y of the final image. */
    capture(place: { x: number; y: number; w: number; h: number }): Promise<void>;
    /** All pieces taken: the final image is w×h (or ok = false with a reason). */
    finish(ok: boolean, size: { w: number; h: number } | null, message?: string): void;
  };
}

export interface CapturePayload {
  /** Target board (null = the home board). */
  boardId: string | null;
  /** A note, or a web address (becomes a link card). */
  text: string;
  /** Pictures already stored as workspace assets. */
  images: string[];
  /** Files and folders to point at. */
  paths: string[];
}

export interface CaptureResult {
  ok: boolean;
  boardTitle: string;
  count: number;
  message?: string;
}

export interface SnipJob {
  /** PNG of the whole screen, at full resolution. */
  png: Uint8Array;
}

export interface HotkeyStatus {
  quickCapture: 'ok' | 'taken' | 'off';
  screenshot: 'ok' | 'taken' | 'off';
}

export type AppCommand =
  | { kind: 'dueSoon' }
  | { kind: 'openCard'; boardId: string; cardId: string | null }
  | { kind: 'settings' };

export interface SavePresetInput {
  name: string;
  description: string;
  author: string;
  insertAs: 'cards' | 'board';
  variables: PresetVariable[];
  scaffold: ScaffoldEntry[];
  /** Title of the board made when inserted as a nested board. */
  title: string;
  elements: BoardElement[];
  /** PNG bytes of the preview picture. */
  preview: Uint8Array | null;
}

export interface PresetInsertResult {
  title: string;
  /** Cards to put on the board (fresh ids, positions as saved). */
  elements: BoardElement[];
  /** Boards created for nested board cards. */
  boards: BoardSummary[];
}

export interface ScaffoldCheck {
  plan: ScaffoldPlan;
  /** Per item of plan.items: already on disk? */
  exists: boolean[];
}

export interface ScaffoldResult {
  ops: FileOp[];
  folders: number;
  files: number;
  existing: number;
  cancelled: boolean;
}

export type ScaffoldOutcome =
  | { kind: 'done'; result: ScaffoldResult }
  | { kind: 'needsRoot'; root: string }
  | { kind: 'needsBase' }
  | { kind: 'problems'; problems: string[] };

export interface PackageImportResult {
  title: string;
  /** The board card to place on the open board. */
  element: BoardElement;
  boards: BoardSummary[];
  embeddedFiles: number;
}

export interface OpenFileRequest {
  path: string;
  kind: 'preset' | 'board' | 'theme';
}

export interface FileTypesStatus {
  registered: boolean;
  /** False when this build can't register (not Windows). */
  supported: boolean;
}

export interface ExportJob {
  boardId: string;
  /** Size of the hidden window, i.e. of each captured piece (CSS pixels). */
  tileW: number;
  tileH: number;
  /** Largest picture allowed (pixels); the window picks a zoom that fits. */
  maxPixels: number;
}

/** One real change to the user's files, as kept in the operations log. */
export interface FileOp {
  id: string;
  at: string;
  kind: 'rename' | 'move' | 'copy' | 'mkdir' | 'create';
  from: string | null;
  to: string;
  undone: boolean;
  undoneAt?: string;
}

export interface MovedCandidate {
  path: string;
  size: number;
  mtime: string;
  /** How sure we are: same name + size + date = 3. */
  score: number;
}

export interface FileInfo {
  path: string;
  name: string;
  ext: string;
  kind: 'file' | 'folder' | 'missing';
  size: number | null;
  mtime: string | null;
  created?: string | null;
  /** Only in the cloud (OneDrive online-only); reading it would download it. */
  cloud: boolean;
}

export interface FolderEntry {
  name: string;
  path: string;
  kind: 'file' | 'folder';
  ext: string;
  size: number | null;
  mtime: string | null;
  cloud: boolean;
}

export interface FolderListing {
  path: string;
  entries: FolderEntry[];
  /** How many items matched in all (entries may be fewer). */
  total: number;
  truncated: boolean;
}

export interface FolderSummary {
  path: string;
  files: number;
  folders: number;
  bytes: number;
  /** True when the folder was too big to finish counting. */
  partial: boolean;
  computedAt: string;
}

export interface ImportSource {
  /** File name without its extension. */
  name: string;
  /** A connector's JSON, as text. */
  json?: string;
  /** Markdown / text files (path inside a zip, or the file name). */
  markdown: { name: string; text: string }[];
  /** Pictures from a zip: path inside the zip → stored asset name. */
  images: Record<string, string>;
}

export interface DailyBackupInfo {
  name: string;
  /** YYYY-MM-DD */
  date: string;
  size: number;
  createdAt: string;
}

export interface WorkspaceMoveResult {
  done: boolean;
  /** What to tell the user (null: they cancelled). */
  message: string | null;
  /** Mosaic is about to restart. */
  restarting: boolean;
}

export interface RestoreResult {
  /** false when the person said no. */
  restored: boolean;
  /** Where the boards that were replaced were moved. */
  keptIn: string | null;
}

export interface VersionInfo {
  id: string;
  at: string;
  cards: number;
  label: string;
}

export interface ImportedImage {
  path: string;
  asset?: string;
  skipped?: 'cloud' | 'type' | 'size' | 'error';
}

export interface LinkPreview {
  url: string;
  title: string;
  description: string;
  siteName: string;
  image: string | null;
  fetchedAt: string;
}

/** Picture files kept in a workspace's assets folder are named by their content hash. */
export const ASSET_NAME = /^[a-f0-9]{32}\.(png|jpe?g|gif|webp|avif|bmp|svg|ico)$/;

export const ASSET_SCHEME = 'mosaic-asset';
/** The phone version serves pictures its own way (set once at start, before anything is drawn). */
let pictureUrl: ((name: string) => string) | null = null;
export function setPictureUrl(fn: ((name: string) => string) | null): void {
  pictureUrl = fn;
}
export const assetUrl = (name: string): string => (pictureUrl ? pictureUrl(name) : `${ASSET_SCHEME}://ws/${encodeURIComponent(name)}`);

export const THUMB_SCHEME = 'mosaic-thumb';
/** Pictures used by themes: `mosaic-theme://image/<hash>.<ext>`. */
export const THEME_SCHEME = 'mosaic-theme';
/** On the phone, theme pictures are kept with the other pictures. */
export const themeImageUrl = (name: string): string => (pictureUrl ? pictureUrl(name) : `${THEME_SCHEME}://image/${encodeURIComponent(name)}`);
export const thumbUrl = (name: string): string => `${THUMB_SCHEME}://t/${name}`;

export interface AppInfo {
  version: string;
  root: string;
  dataDir: string;
  isPackaged: boolean;
  platform: string;
}

export interface WorkspaceInfo {
  workspace: Workspace;
  dir: string;
}

export interface TrashEntry {
  schemaVersion: number;
  id: string;
  kind: 'elements';
  boardId: string;
  boardTitle: string;
  deletedAt: string;
  elements: BoardElement[];
}

export interface TrashEntrySummary {
  id: string;
  kind: 'elements';
  boardId: string;
  boardTitle: string;
  deletedAt: string;
  count: number;
  preview: string;
}

export const IPC = {
  appInfo: 'app:info',
  appLog: 'app:log',
  settingsGet: 'settings:get',
  settingsUpdate: 'settings:update',
  wsCurrent: 'ws:current',
  wsListBoards: 'ws:listBoards',
  wsLoadBoard: 'ws:loadBoard',
  wsSaveBoard: 'ws:saveBoard',
  wsCreateBoard: 'ws:createBoard',
  wsTrashBoard: 'ws:trashBoard',
  wsRenameBoard: 'ws:renameBoard',
  trashList: 'trash:list',
  trashPut: 'trash:put',
  trashTake: 'trash:take',
  trashRestoreClosed: 'trash:restoreClosed',
  assetSaveImage: 'asset:saveImage',
  assetImportImages: 'asset:importImages',
  assetPickImages: 'asset:pickImages',
  linkPreview: 'link:preview',
  versionsList: 'versions:list',
  versionsLoad: 'versions:load',
  versionsSave: 'versions:save',
  filesInfo: 'files:info',
  filesShortcut: 'files:shortcut',
  filesList: 'files:list',
  filesSummary: 'files:summary',
  filesPeek: 'files:peek',
  filesWatch: 'files:watch',
  filesUnwatch: 'files:unwatch',
  filesChanged: 'files:changed',
  filesPickFiles: 'files:pickFiles',
  filesPickFolder: 'files:pickFolder',
  filesOpen: 'files:open',
  filesOpenWith: 'files:openWith',
  filesShow: 'files:show',
  filesMediaUrl: 'files:mediaUrl',
  filesTextHead: 'files:textHead',
  filesClipboard: 'files:clipboard',
  coversAll: 'covers:all',
  coversSet: 'covers:set',
  filesFindMoved: 'files:findMoved',
  filesCopyPath: 'files:copyPath',
  opsRename: 'ops:rename',
  opsTransfer: 'ops:transfer',
  opsNewFolder: 'ops:newFolder',
  opsUndo: 'ops:undo',
  opsList: 'ops:list',
  thumbsGet: 'thumbs:get',
  thumbsStore: 'thumbs:store',
  searchCards: 'search:cards',
  searchBoards: 'search:boards',
  searchFiles: 'search:files',
  searchStatus: 'search:status',
  searchStatusChanged: 'search:statusChanged',
  searchPause: 'search:pause',
  searchResume: 'search:resume',
  searchRescan: 'search:rescan',
  presetsList: 'presets:list',
  presetsSave: 'presets:save',
  presetsInsert: 'presets:insert',
  presetsCheckScaffold: 'presets:checkScaffold',
  presetsScaffold: 'presets:scaffold',
  presetsImport: 'presets:import',
  presetsExport: 'presets:export',
  presetsRemove: 'presets:remove',
  presetsShowFolder: 'presets:showFolder',
  packagesExport: 'packages:export',
  packagesImport: 'packages:import',
  exportsImage: 'exports:image',
  exportsMarkdown: 'exports:markdown',
  systemOpenFile: 'system:openFile',
  systemFileTypes: 'system:fileTypes',
  systemSetFileTypes: 'system:setFileTypes',
  systemFonts: 'system:fonts',
  themesList: 'themes:list',
  themesSave: 'themes:save',
  themesImport: 'themes:import',
  themesExport: 'themes:export',
  themesRemove: 'themes:remove',
  themesPickImage: 'themes:pickImage',
  themesShowFolder: 'themes:showFolder',
  appDiagnostics: 'app:diagnostics',
  appOpenLogs: 'app:openLogs',
  appCommand: 'app:command',
  captureOpen: 'capture:open',
  captureClose: 'capture:close',
  captureSubmit: 'capture:submit',
  captureSnip: 'capture:snip',
  captureShown: 'capture:shown',
  captureIncoming: 'capture:incoming',
  captureHandled: 'capture:handled',
  captureScreenshot: 'capture:screenshot',
  captureScreenshotTaken: 'capture:screenshotTaken',
  snipJob: 'snip:job',
  snipDone: 'snip:done',
  systemHotkeys: 'system:hotkeys',
  indexGet: 'index:get',
  backupsList: 'backups:list',
  importMilanote: 'import:milanote',
  backupsNow: 'backups:now',
  backupsRestore: 'backups:restore',
  workspaceMove: 'workspace:move',
  workspaceUseFolder: 'workspace:use-folder',
  workspaceShowFolder: 'workspace:show-folder',
  backupsShowFolder: 'backups:showFolder',
  claudeRun: 'claude:run',
  claudeDone: 'claude:done',
  claudeReady: 'claude:ready',
  claudeStatus: 'claude:status',
  claudeStatusChanged: 'claude:statusChanged',
  claudeActivity: 'claude:activity',
  claudeActivityChanged: 'claude:activityChanged',
  claudeClearActivity: 'claude:clearActivity',
  claudeUndoLast: 'claude:undoLast',
  claudeTrust: 'claude:trust',
  claudeSetup: 'claude:setup',
  claudeAddToDesktop: 'claude:addToDesktop',
  claudeFindCard: 'claude:findCard',
  indexChanged: 'index:changed',
  exportViewJob: 'exportView:job',
  exportViewCapture: 'exportView:capture',
  exportViewFinish: 'exportView:finish'
} as const;
