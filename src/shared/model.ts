/**
 * Mosaic data model.
 * JSON files are the source of truth. Every persisted document has a schemaVersion.
 * Unknown fields are always preserved: types below use index signatures for that.
 */

export const ELEMENT_TYPES = [
  'note', 'todo', 'column', 'board', 'link', 'image', 'file', 'folder', 'line',
  'table', 'sketch', 'heading', 'swatch', 'document', 'comment', 'frame'
] as const;
export type ElementType = (typeof ELEMENT_TYPES)[number];

export type Section = 'canvas' | 'column' | 'unsorted';

export interface ElementLocation {
  /** For section 'column': the column element id. Otherwise null. */
  parentId: string | null;
  section: Section;
  x: number;
  y: number;
  /** Order inside a column or the unsorted tray. */
  index: number;
}

export interface Size {
  w: number;
  /** null = height follows content. */
  h: number | null;
}

export interface ElementStyle {
  color?: string | null;
  [key: string]: unknown;
}

export interface BoardElement<C = Record<string, unknown>> {
  id: string;
  type: ElementType;
  location: ElementLocation;
  size: Size;
  zIndex: number;
  style: ElementStyle;
  locked: boolean;
  labels: string[];
  createdAt: string;
  updatedAt: string;
  content: C;
  [key: string]: unknown;
}

export interface BoardBackground {
  kind: 'theme' | 'solid' | 'gradient' | 'image' | 'pattern';
  [key: string]: unknown;
}

export const BOARD_SCHEMA_VERSION = 1;
export interface Board {
  schemaVersion: number;
  id: string;
  title: string;
  icon: string | null;
  cover: string | null;
  background: BoardBackground | null;
  parentId: string | null;
  createdAt: string;
  updatedAt: string;
  elements: Record<string, BoardElement>;
  [key: string]: unknown;
}

export const WORKSPACE_SCHEMA_VERSION = 1;
export interface Workspace {
  schemaVersion: number;
  id: string;
  name: string;
  homeBoardId: string;
  createdAt: string;
  updatedAt: string;
  [key: string]: unknown;
}

/** Light summary used for lists, breadcrumbs and search results. */
export interface BoardSummary {
  id: string;
  title: string;
  icon: string | null;
  parentId: string | null;
  updatedAt: string;
}

// ---- content shapes per element type ----
export interface NoteContent { html: string; [key: string]: unknown }
/** `status` turns a column into a kanban status: its cards count towards the board's progress. */
export interface ColumnContent { title: string; collapsed: boolean; status?: 'todo' | 'doing' | 'done'; [key: string]: unknown }
export interface BoardCardContent { boardId: string; color?: string | null; [key: string]: unknown }

export interface TodoItem { id: string; text: string; done: boolean; due: string | null }
export interface TodoContent { title: string; items: TodoItem[]; [key: string]: unknown }

export interface HeadingContent { text: string; [key: string]: unknown }

export interface SwatchContent { color: string; name: string; [key: string]: unknown }

/** Crop as fractions (0..1) of the original image. */
export interface Crop { x: number; y: number; w: number; h: number }
export interface ImageContent {
  /** File name inside the workspace's assets folder. */
  asset: string;
  caption: string;
  naturalW: number;
  naturalH: number;
  crop: Crop | null;
  [key: string]: unknown;
}

export interface LinkContent {
  url: string;
  title: string;
  description: string;
  siteName: string;
  /** Preview image saved in assets (file name), if any. */
  image: string | null;
  fetchedAt: string | null;
  [key: string]: unknown;
}

export interface LineEndpoint {
  /** Attached card, if any. x/y are kept as a fallback (and are the point itself when free). */
  elementId: string | null;
  x: number;
  y: number;
}
export interface LineContent {
  from: LineEndpoint;
  to: LineEndpoint;
  dash: 'solid' | 'dashed' | 'dotted';
  curve: 'straight' | 'curved';
  arrowStart: boolean;
  arrowEnd: boolean;
  label: string;
  color: string | null;
  width: number;
  [key: string]: unknown;
}

export interface TableCell { t: string; b?: boolean; a?: 'left' | 'center' | 'right' }
export interface TableContent {
  rows: TableCell[][];
  /** Relative column widths (sum doesn't matter). */
  colWidths: number[];
  header: boolean;
  [key: string]: unknown;
}

export interface SketchStroke { tool: 'pen' | 'highlighter'; color: string; width: number; points: number[] }
export interface SketchContent { strokes: SketchStroke[]; viewW: number; viewH: number; [key: string]: unknown }

export interface DocumentContent { title: string; html: string; [key: string]: unknown }

export interface CommentContent { text: string; targetId: string | null; resolved: boolean; [key: string]: unknown }

export interface FrameContent { title: string; [key: string]: unknown }

/** Card colour keys. The active theme decides what each looks like (Phase 6). */
export const CARD_COLORS = ['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink', 'grey'] as const;
export type CardColor = (typeof CARD_COLORS)[number];

export function nowIso(): string {
  return new Date().toISOString();
}

/** Picture shown on a file, folder or board card instead of its automatic look. */
export interface CoverRef {
  asset: string;
  fit: 'cover' | 'contain';
}

/** Show only some files of a folder (a "smart folder"). */
export interface SmartFilter {
  /** Simple wildcard patterns, e.g. "*.blend" or "*.mp4; *.mov". Empty = everything. */
  pattern: string;
  recursive: boolean;
  sort: 'name' | 'newest' | 'oldest' | 'largest';
  limit: number;
}

/**
 * Paths are kept twice: `alias` uses a path root ("{CREATIVE}\\Blender\\scene.blend") so boards work on
 * another PC, and `path` is the full path when it was added (fallback).
 */
export interface FileContent {
  alias: string;
  path: string;
  name: string;
  ext: string;
  size: number | null;
  mtime: string | null;
  cover: CoverRef | null;
  /** When added from a .lnk shortcut and the shortcut itself was kept, its full path. */
  shortcut: string | null;
  [key: string]: unknown;
}

export interface FolderContent {
  alias: string;
  path: string;
  name: string;
  expanded: boolean;
  view: 'list' | 'grid';
  filter: SmartFilter | null;
  cover: CoverRef | null;
  [key: string]: unknown;
}
