import { DEFAULT_EXCLUSIONS } from './search';

export const SETTINGS_SCHEMA_VERSION = 1;

/** Languages Mosaic's interface comes in. */
export const LANGUAGES = ['en', 'de'] as const;
export type Language = (typeof LANGUAGES)[number];

export interface PathRoot {
  name: string;
  path: string;
}

export interface Settings {
  schemaVersion: number;
  /** Name of the workspace that opens on start. */
  activeWorkspace: string;
  /** Workspaces moved outside data/workspaces: name -> absolute folder. */
  workspaceLocations: Record<string, string>;
  themeId: string;
  /** Switch between two themes when Windows changes between light and dark. */
  followSystemTheme: boolean;
  lightThemeId: string;
  darkThemeId: string;
  pathRoots: PathRoot[];
  linkPreviews: boolean;
  trashRetentionDays: number;
  snapToGrid: boolean;
  gridSize: number;
  showMinimap: boolean;
  reduceMotion: 'system' | 'on' | 'off';
  /** Dropping a Windows shortcut adds the file it points to (true) or the shortcut itself. */
  resolveShortcuts: boolean;
  /** What double-clicking a folder card does. */
  folderDoubleClick: 'explorer' | 'inapp';
  /** Play/show a preview when hovering video, sound and text file cards. */
  hoverPreviews: boolean;
  /** Folders and drives whose file names may be indexed for search (nothing until the user picks some). */
  searchFolders: string[];
  /** Names (anywhere) or folder paths that are never indexed. */
  searchExclusions: string[];
  /** Also index the text inside small text files. */
  searchFileText: boolean;
  /** Ask voidtools Everything for file names when it's installed. */
  searchEverything: boolean;
  /** Name written into presets and boards you share (empty = none). */
  authorName: string;
  /** Closing the window keeps Mosaic running in the notification area (for quick capture and reminders). */
  runInTray: boolean;
  /** System-wide shortcuts, e.g. "Ctrl+Alt+Space" ('' = off). */
  quickCaptureHotkey: string;
  screenshotHotkey: string;
  /** Board that quick capture adds to (null = the home board). */
  captureBoardId: string | null;
  /** Windows notifications when something is due. */
  reminders: boolean;
  /** Time of day ("HH:MM") for reminders of dates without a time. */
  reminderTime: string;
  /** A zip of the whole workspace once a day, keeping the newest `keepDailyBackups`. */
  dailyBackups: boolean;
  keepDailyBackups: number;
  /** Size of the whole interface (1 = 100%). */
  uiZoom: number;
  /** Language of Mosaic's own menus, buttons and messages (boards are never translated). */
  language: Language;
  /** The welcome steps have been shown. */
  onboarded: boolean;
  /** Claude connector: the local API is running. */
  claudeEnabled: boolean;
  /** Claude may read and change boards. */
  claudeBoards: boolean;
  /** Names of the path roots whose files Claude may read (nothing until the user ticks some). */
  claudeReadRoots: string[];
  /** Claude may create folders on disk (preset folder structures), each time after a confirmation. */
  claudeFileOps: boolean;
  [key: string]: unknown;
}

export function defaultSettings(): Settings {
  return {
    schemaVersion: SETTINGS_SCHEMA_VERSION,
    activeWorkspace: 'My Workspace',
    workspaceLocations: {},
    themeId: 'mosaic-dark',
    followSystemTheme: false,
    lightThemeId: 'paper',
    darkThemeId: 'mosaic-dark',
    pathRoots: [],
    linkPreviews: true,
    trashRetentionDays: 30,
    snapToGrid: true,
    gridSize: 20,
    showMinimap: false,
    reduceMotion: 'system',
    resolveShortcuts: true,
    folderDoubleClick: 'explorer',
    hoverPreviews: true,
    searchFolders: [],
    searchExclusions: [...DEFAULT_EXCLUSIONS],
    searchFileText: false,
    searchEverything: true,
    authorName: '',
    runInTray: true,
    quickCaptureHotkey: 'Ctrl+Alt+Space',
    screenshotHotkey: 'Ctrl+Alt+S',
    captureBoardId: null,
    reminders: true,
    reminderTime: '09:00',
    dailyBackups: true,
    keepDailyBackups: 14,
    uiZoom: 1,
    language: 'en',
    onboarded: false,
    claudeEnabled: true,
    claudeBoards: true,
    claudeReadRoots: [],
    claudeFileOps: false
  };
}
