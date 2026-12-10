import { z } from 'zod';
import { ELEMENT_TYPES } from './model';
import { LANGUAGES } from './settings';

const safeId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);

/** Loose schemas: required fields are checked, unknown fields pass through untouched. */
export const elementSchema = z.looseObject({
  id: safeId,
  type: z.enum(ELEMENT_TYPES),
  location: z.looseObject({
    parentId: safeId.nullable(),
    section: z.enum(['canvas', 'column', 'unsorted']),
    x: z.number().finite(),
    y: z.number().finite(),
    index: z.number().finite()
  }),
  size: z.looseObject({ w: z.number().finite(), h: z.number().finite().nullable() }),
  zIndex: z.number().finite(),
  style: z.looseObject({}),
  locked: z.boolean(),
  labels: z.array(z.string()),
  createdAt: z.string(),
  updatedAt: z.string(),
  content: z.looseObject({})
});

export const boardSchema = z.looseObject({
  schemaVersion: z.number().int(),
  id: safeId,
  title: z.string().max(500),
  icon: z.string().nullable(),
  cover: z.string().nullable(),
  background: z.looseObject({ kind: z.string() }).nullable(),
  parentId: safeId.nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  elements: z.record(z.string(), elementSchema)
});

/** A system-wide shortcut: modifiers + one key, or '' for none. */
export const HOTKEY = /^$|^((Ctrl|Alt|Shift|Super)\+){1,4}([A-Z0-9]|F([1-9]|1[0-2])|Space|PrintScreen|Insert|Home|End|PageUp|PageDown)$/;
export const hotkeySchema = z.string().max(60).regex(HOTKEY);

export const settingsPatchSchema = z.looseObject({
  activeWorkspace: z.string().min(1).max(80).optional(),
  workspaceLocations: z.record(z.string(), z.string()).optional(),
  themeId: z.string().max(100).optional(),
  followSystemTheme: z.boolean().optional(),
  lightThemeId: z.string().max(100).optional(),
  darkThemeId: z.string().max(100).optional(),
  pathRoots: z.array(z.object({ name: z.string().regex(/^[A-Z0-9_]{1,32}$/), path: z.string().min(1) })).optional(),
  linkPreviews: z.boolean().optional(),
  trashRetentionDays: z.number().int().min(1).max(3650).optional(),
  snapToGrid: z.boolean().optional(),
  gridSize: z.number().int().min(4).max(200).optional(),
  showMinimap: z.boolean().optional(),
  reduceMotion: z.enum(['system', 'on', 'off']).optional(),
  resolveShortcuts: z.boolean().optional(),
  folderDoubleClick: z.enum(['explorer', 'inapp']).optional(),
  hoverPreviews: z.boolean().optional(),
  searchFolders: z.array(z.string().min(2).max(1000)).max(100).optional(),
  searchExclusions: z.array(z.string().min(1).max(1000)).max(500).optional(),
  searchFileText: z.boolean().optional(),
  searchEverything: z.boolean().optional(),
  authorName: z.string().max(200).optional(),
  runInTray: z.boolean().optional(),
  quickCaptureHotkey: hotkeySchema.optional(),
  screenshotHotkey: hotkeySchema.optional(),
  captureBoardId: z.string().max(100).nullable().optional(),
  reminders: z.boolean().optional(),
  reminderTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
  dailyBackups: z.boolean().optional(),
  keepDailyBackups: z.number().int().min(1).max(365).optional(),
  uiZoom: z.number().min(0.7).max(2).optional(),
  language: z.enum(LANGUAGES).optional(),
  onboarded: z.boolean().optional(),
  claudeEnabled: z.boolean().optional(),
  claudeBoards: z.boolean().optional(),
  claudeReadRoots: z.array(z.string().regex(/^[A-Z0-9_]{1,32}$/)).max(100).optional(),
  claudeFileOps: z.boolean().optional()
});

export { safeId };
