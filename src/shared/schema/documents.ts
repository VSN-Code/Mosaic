import { migrate, type Migration, type MigrateResult } from './migrate';
import { BOARD_SCHEMA_VERSION, WORKSPACE_SCHEMA_VERSION, type Board, type Workspace } from '../model';
import { SETTINGS_SCHEMA_VERSION, defaultSettings, type Settings } from '../settings';

/** Version 0 = files written before schemaVersion existed (or hand-made). Fill defaults. */
const boardMigrations: Migration[] = [
  {
    from: 0,
    up: (d) => ({
      icon: null, cover: null, background: null, parentId: null, elements: {},
      ...d
    })
  }
];

const workspaceMigrations: Migration[] = [{ from: 0, up: (d) => ({ ...d }) }];

const settingsMigrations: Migration[] = [{ from: 0, up: (d) => ({ ...defaultSettings(), ...d }) }];

export const migrateBoard = (doc: unknown): MigrateResult<Board> =>
  migrate<Board>('board', doc, boardMigrations, BOARD_SCHEMA_VERSION);
export const migrateWorkspace = (doc: unknown): MigrateResult<Workspace> =>
  migrate<Workspace>('workspace', doc, workspaceMigrations, WORKSPACE_SCHEMA_VERSION);
export const migrateSettings = (doc: unknown): MigrateResult<Settings> =>
  migrate<Settings>('settings', doc, settingsMigrations, SETTINGS_SCHEMA_VERSION);
