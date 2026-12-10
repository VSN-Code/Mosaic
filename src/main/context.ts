import type { AppPaths } from './paths';
import type { SettingsStore } from './settingsStore';
import type { WorkspaceStore } from './workspaceStore';
import type { VersionStore } from './versions';
import type { Thumbnails } from './thumbnails';
import type { MediaAccess } from './mediaAccess';
import type { CoverMap } from './coverMap';
import type { FileOps } from './fileOps';
import type { SearchService } from './search/searchService';
import type { PresetStore } from './presetStore';
import type { BoardExporter } from './boardExport';
import type { ThemeStore } from './themeStore';
import type { Settings } from '@shared/settings';
import type { BoardIndexService } from './boardIndexService';
import type { DailyBackups } from './dailyBackups';

export interface AppContext {
  paths: AppPaths;
  settings: SettingsStore;
  workspace: () => WorkspaceStore;
  versions: () => VersionStore;
  thumbs: Thumbnails;
  media: MediaAccess;
  covers: () => CoverMap;
  fileOps: FileOps;
  search: SearchService;
  presets: PresetStore;
  exporter: BoardExporter;
  themes: ThemeStore;
  boardIndex: BoardIndexService;
  dailyBackups: DailyBackups;
  /** Called after the settings changed (tray, shortcuts, reminders…). */
  onSettingsChanged?: (s: Settings) => void;
}
