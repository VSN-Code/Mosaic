/**
 * Presets: reusable sets of cards — optionally with nested boards and a folder
 * structure to create on disk — saved as `.mosaicpreset` zip files.
 *
 * Everything here is pure so the window, the main process and (later) the Claude connector share it.
 */
import { z } from 'zod';
import { ASSET_NAME } from './api';
import { cloneElements } from './boardOps';
import { newId } from './ids';
import { BOARD_SCHEMA_VERSION, nowIso, type Board, type BoardElement, type ElementType } from './model';
import { caseKey, isAbsolutePath, isPosix, sep, slashes } from './osPath';
import { aliasRoot, normPath, resolveAlias } from './pathRoots';
import type { PathRoot } from './settings';
import { boardSchema, elementSchema } from './validation';

export const PRESET_EXT = '.mosaicpreset';
export const BOARD_PACKAGE_EXT = '.mosaicboard';
export const PRESET_SCHEMA_VERSION = 1;
export const BOARD_PACKAGE_SCHEMA_VERSION = 1;

export interface PresetVariable {
  key: string;
  label: string;
  /** Pre-filled value; `{{date}}` defaults to today when this is empty. */
  default: string;
}

/** One folder or file the preset can create on disk. Paths may use path roots and placeholders. */
export interface ScaffoldEntry {
  path: string;
  kind: 'folder' | 'file';
  /** Text written into a new file (placeholders filled in). */
  content?: string;
}

export interface PresetManifest {
  format: 'mosaic-preset';
  schemaVersion: number;
  id: string;
  name: string;
  description: string;
  author: string;
  version: string;
  createdAt: string;
  /** File name of the preview picture inside the zip, if any. */
  preview: string | null;
  variables: PresetVariable[];
  tags: string[];
  /** How it's inserted when simply clicked: as loose cards, or as a new nested board. */
  insertAs: 'cards' | 'board';
}

export interface PresetContent {
  /** Title for the new board when inserted as a nested board. */
  title: string;
  /** The cards (top level). Board cards point at entries of `boards`. */
  elements: BoardElement[];
  /** Nested boards the cards contain (and boards inside those). */
  boards: Board[];
  scaffold: ScaffoldEntry[];
}

/** A small drawing of the cards, used for gallery previews. */
export interface LayoutBox {
  x: number;
  y: number;
  w: number;
  h: number;
  type: ElementType;
  color: string | null;
  title: string;
}

export interface PresetSummary {
  manifest: PresetManifest;
  builtIn: boolean;
  /** File name inside the presets folder (null for built-in presets). */
  file: string | null;
  layout: LayoutBox[];
  cardCount: number;
  boardCount: number;
  scaffoldCount: number;
  /** Placeholders found in the preset, with labels and defaults. */
  variables: PresetVariable[];
}

export interface BoardPackageManifest {
  format: 'mosaic-board';
  schemaVersion: number;
  title: string;
  createdAt: string;
  author: string;
  /** reference = file cards point at paths; embed = the files are inside the package. */
  mode: 'reference' | 'embed';
  rootBoardId: string;
  /** Files copied into the package: original full path -> entry name under files/. */
  embedded: { path: string; entry: string; size: number }[];
}

export interface BoardPackageContent {
  boards: Board[];
}

// ---------------------------------------------------------------- placeholders

const PLACEHOLDER = /\{\{\s*([A-Za-z][A-Za-z0-9_]{0,40})\s*\}\}/g;

/** Labels for the placeholders every preset can use. */
export const STANDARD_VARIABLES: Record<string, string> = {
  project_name: 'Project name',
  date: 'Date',
  number: 'Number'
};

export function todayIso(d = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function walkStrings(value: unknown, visit: (s: string, key: string | null) => void, key: string | null = null): void {
  if (typeof value === 'string') visit(value, key);
  else if (Array.isArray(value)) for (const v of value) walkStrings(v, visit, key);
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) walkStrings(v, visit, k);
  }
}

/** Placeholder names used anywhere in the text of the preset, in order of first use. */
export function findPlaceholders(content: PresetContent): string[] {
  const found: string[] = [];
  const see = (s: string) => {
    for (const m of s.matchAll(PLACEHOLDER)) if (!found.includes(m[1]!)) found.push(m[1]!);
  };
  see(content.title);
  for (const e of content.elements) {
    walkStrings(e.content, see);
    e.labels.forEach(see);
  }
  for (const b of content.boards) {
    see(b.title);
    for (const e of Object.values(b.elements)) walkStrings(e.content, see);
  }
  for (const s of content.scaffold) {
    see(s.path);
    if (s.content) see(s.content);
  }
  return found;
}

/** The questions to ask before inserting: declared variables first, then any other placeholder found. */
export function presetVariables(declared: PresetVariable[], content: PresetContent): PresetVariable[] {
  const out: PresetVariable[] = [];
  const used = findPlaceholders(content);
  for (const v of declared) if (used.includes(v.key) && !out.some((o) => o.key === v.key)) out.push(v);
  for (const key of used) {
    if (out.some((o) => o.key === key)) continue;
    out.push({ key, label: STANDARD_VARIABLES[key] ?? humanize(key), default: '' });
  }
  return out;
}

function humanize(key: string): string {
  const s = key.replace(/_/g, ' ').trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Values to start the form with. */
export function defaultValues(vars: PresetVariable[], now = new Date()): Record<string, string> {
  const out: Record<string, string> = {};
  for (const v of vars) out[v.key] = v.default || (v.key === 'date' ? todayIso(now) : '');
  return out;
}

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Replaces {{name}} with its value. Unknown placeholders are left as they are. */
export function fillText(text: string, values: Record<string, string>, html = false): string {
  return text.replace(PLACEHOLDER, (all, key: string) => {
    const v = values[key];
    if (v === undefined) return all;
    return html ? escapeHtml(v) : v;
  });
}

/** Fills placeholders in every string inside a value (HTML fields get escaped values). */
export function fillDeep<T>(value: T, values: Record<string, string>, key: string | null = null): T {
  if (typeof value === 'string') return fillText(value, values, key === 'html') as T;
  if (Array.isArray(value)) return value.map((v) => fillDeep(v, values, key)) as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = fillDeep(v, values, k);
    return out as T;
  }
  return value;
}

// ---------------------------------------------------------------- assets

/** Picture files (assets) mentioned anywhere in a value. */
export function collectAssets(value: unknown, into = new Set<string>()): Set<string> {
  walkStrings(value, (s) => {
    if (ASSET_NAME.test(s)) into.add(s);
  });
  return into;
}

/** Renames asset references (when a picture is stored under another name on import). */
export function renameAssets<T>(value: T, map: Map<string, string>): T {
  if (!map.size) return value;
  if (typeof value === 'string') return (map.get(value) ?? value) as T;
  if (Array.isArray(value)) return value.map((v) => renameAssets(v, map)) as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = renameAssets(v, map);
    return out as T;
  }
  return value;
}

// ---------------------------------------------------------------- copying boards

const boardIdOf = (e: BoardElement): string | null =>
  e.type === 'board' && typeof e.content.boardId === 'string' ? e.content.boardId : null;

/** Board ids that the given cards point at. */
export function referencedBoards(elements: Iterable<BoardElement>): string[] {
  const out: string[] = [];
  for (const e of elements) {
    const id = boardIdOf(e);
    if (id && !out.includes(id)) out.push(id);
  }
  return out;
}

/**
 * Gives every board and card fresh ids (so a preset can be inserted many times), keeps lines, columns
 * and comments connected, and points board cards at the new boards. Boards that are referenced but
 * missing become empty boards, so no card points nowhere.
 */
export function copyBoards(
  elements: BoardElement[],
  boards: Board[],
  parentBoardId: string,
  makeId: () => string = newId
): { elements: BoardElement[]; boards: Board[] } {
  const known = new Map(boards.map((b) => [b.id, b]));
  const idMap = new Map<string, string>();
  const mapBoard = (old: string) => {
    let n = idMap.get(old);
    if (!n) {
      n = makeId();
      idMap.set(old, n);
    }
    return n;
  };
  const t = nowIso();
  const outBoards: Board[] = [];
  const done = new Set<string>();

  const cloneSet = (els: BoardElement[]): BoardElement[] => {
    const all = Object.fromEntries(els.map((e) => [e.id, e]));
    const copies = cloneElements(els, all, { x: 0, y: 0 });
    for (const c of copies) {
      const old = boardIdOf(c);
      if (old) c.content = { ...c.content, boardId: mapBoard(old) };
    }
    return copies;
  };

  const visit = (oldId: string, parent: string) => {
    if (done.has(oldId)) return;
    done.add(oldId);
    const src = known.get(oldId);
    const els = src ? Object.values(src.elements) : [];
    const copies = cloneSet(els);
    outBoards.push({
      ...(src ?? {}),
      schemaVersion: BOARD_SCHEMA_VERSION,
      id: mapBoard(oldId),
      title: src?.title ?? 'Board',
      icon: src?.icon ?? null,
      cover: src?.cover ?? null,
      background: src?.background ?? null,
      parentId: parent,
      createdAt: t,
      updatedAt: t,
      elements: Object.fromEntries(copies.map((e) => [e.id, e]))
    });
    for (const child of referencedBoards(els)) visit(child, mapBoard(oldId));
  };

  const top = cloneSet(elements);
  for (const id of referencedBoards(elements)) visit(id, parentBoardId);
  return { elements: top, boards: outBoards };
}

/** Everything needed to put a preset onto a board: placeholders filled, fresh ids, new boards. */
export function instantiatePreset(
  content: PresetContent,
  values: Record<string, string>,
  parentBoardId: string,
  makeId: () => string = newId
): { title: string; elements: BoardElement[]; boards: Board[] } {
  const filled: PresetContent = {
    title: fillText(content.title, values),
    elements: content.elements.map((e) => ({ ...e, content: fillDeep(e.content, values), labels: fillDeep(e.labels, values) })),
    boards: content.boards.map((b) => ({
      ...b,
      title: fillText(b.title, values),
      elements: Object.fromEntries(Object.entries(b.elements).map(([id, e]) => [id, { ...e, content: fillDeep(e.content, values) }]))
    })),
    scaffold: []
  };
  const { elements, boards } = copyBoards(filled.elements, filled.boards, parentBoardId, makeId);
  return { title: filled.title, elements, boards };
}

/** Moves top-level canvas cards so their top-left corner is at `at`. Column children keep their place. */
export function placeAt(elements: BoardElement[], at: { x: number; y: number }): BoardElement[] {
  const top = elements.filter((e) => e.location.section !== 'column');
  if (!top.length) return elements;
  const canvas = top.filter((e) => e.location.section === 'canvas');
  const minX = canvas.length ? Math.min(...canvas.map((e) => e.location.x)) : 0;
  const minY = canvas.length ? Math.min(...canvas.map((e) => e.location.y)) : 0;
  let stack = 0;
  return elements.map((e) => {
    if (e.location.section === 'column') return e;
    const copy = JSON.parse(JSON.stringify(e)) as BoardElement;
    if (copy.location.section !== 'canvas') {
      // cards from a tray land in a small stack next to the others
      copy.location = { parentId: null, section: 'canvas', x: at.x + stack * 24, y: at.y + stack * 24, index: 0 };
      stack++;
      return copy;
    }
    const dx = at.x - minX;
    const dy = at.y - minY;
    copy.location.x += dx;
    copy.location.y += dy;
    if (copy.type === 'line') {
      const c = copy.content as { from: { x: number; y: number }; to: { x: number; y: number } };
      c.from.x += dx;
      c.from.y += dy;
      c.to.x += dx;
      c.to.y += dy;
    }
    return copy;
  });
}

// ---------------------------------------------------------------- gallery preview

function boxTitle(e: BoardElement): string {
  const c = e.content as Record<string, unknown>;
  const raw = typeof c.title === 'string' && c.title ? c.title
    : typeof c.text === 'string' ? c.text
      : typeof c.name === 'string' ? c.name
        : typeof c.html === 'string' ? c.html.replace(/<[^>]*>/g, ' ') : '';
  return raw.replace(/\s+/g, ' ').trim().slice(0, 40);
}

/** Rough boxes of the top-level cards (column heights estimated from their children). */
export function presetLayout(elements: BoardElement[]): LayoutBox[] {
  const children = new Map<string, number>();
  for (const e of elements) {
    if (e.location.section === 'column' && e.location.parentId) children.set(e.location.parentId, (children.get(e.location.parentId) ?? 0) + 1);
  }
  const est: Partial<Record<ElementType, number>> = { heading: 50, note: 110, todo: 140, swatch: 120, board: 140, table: 140, file: 150, folder: 170, comment: 60 };
  return elements
    .filter((e) => e.location.section === 'canvas' && e.type !== 'line')
    .slice(0, 300)
    .map((e) => ({
      x: e.location.x,
      y: e.location.y,
      w: Math.max(20, e.size.w),
      h: e.size.h ?? (e.type === 'column' ? 70 + (children.get(e.id) ?? 0) * 60 : est[e.type] ?? 120),
      type: e.type,
      color: typeof e.style.color === 'string' ? e.style.color : null,
      title: boxTitle(e)
    }));
}

// ---------------------------------------------------------------- folder scaffolding

export interface ScaffoldItem {
  path: string;
  kind: 'folder' | 'file';
  content: string;
}

export interface ScaffoldPlan {
  items: ScaffoldItem[];
  /** Path roots the plan needs that aren't set up on this PC. */
  unknownRoots: string[];
  /** True when the paths are relative and a base folder must be chosen. */
  needsBase: boolean;
  problems: string[];
}

const BAD_CHARS = /[<>:"/\\|?*]/;
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

function segmentProblem(seg: string): string | null {
  if (!seg.trim()) return 'an empty folder name';
  if (seg === '.' || seg === '..') return '“..” isn’t allowed';
  if (BAD_CHARS.test(seg) || [...seg].some((ch) => ch.charCodeAt(0) < 32)) return `“${seg}” contains a character Windows doesn’t allow`;
  if (RESERVED.test(seg)) return `Windows doesn’t allow “${seg}” as a name`;
  if (seg.endsWith('.') || seg.endsWith(' ')) return `“${seg}” can’t end with a full stop or space`;
  return null;
}

const dropTrailing = (p: string) => p.replace(/[\\/]+$/, '');

/**
 * Works out the exact folders and files a preset would create, with placeholders filled and path roots
 * resolved. Nothing is touched on disk here.
 */
export function planScaffold(
  entries: ScaffoldEntry[],
  values: Record<string, string>,
  roots: PathRoot[],
  base: string | null
): ScaffoldPlan {
  const items: ScaffoldItem[] = [];
  const unknownRoots: string[] = [];
  const problems: string[] = [];
  let needsBase = false;
  for (const entry of entries) {
    const raw = slashes(fillText(entry.path, values)).trim();
    if (!raw) continue;
    if (/\{\{/.test(raw)) {
      problems.push(`${raw}: fill in every value first`);
      continue;
    }
    let full: string | null;
    let rest = raw;
    const root = aliasRoot(dropTrailing(raw));
    if (root) {
      full = resolveAlias(dropTrailing(raw), roots);
      if (!full) {
        if (!unknownRoots.includes(root)) unknownRoots.push(root);
        continue;
      }
      rest = raw.slice(raw.indexOf('}') + 1);
    } else if (isAbsolutePath(raw)) {
      full = normPath(raw);
      rest = isPosix() ? raw : raw.replace(/^[a-zA-Z]:/, '').replace(/^\\\\[^\\]+\\[^\\]+/, '');
    } else {
      if (!base) {
        needsBase = true;
        continue;
      }
      full = `${dropTrailing(normPath(base))}${sep()}${raw}`;
    }
    const bad = rest.split(/[\\/]/).filter(Boolean).map(segmentProblem).find(Boolean);
    if (bad) {
      problems.push(`${raw}: ${bad}`);
      continue;
    }
    const path = normPath(full);
    if (items.some((i) => caseKey(i.path) === caseKey(path))) continue;
    items.push({ path, kind: entry.kind, content: entry.kind === 'file' ? fillText(entry.content ?? '', values) : '' });
  }
  return { items, unknownRoots, needsBase, problems };
}

/**
 * Scaffold written as text, one per line: folders end with a backslash, files don't.
 * (The save dialog edits this; file contents are kept from the existing entries.)
 */
export function scaffoldToText(entries: ScaffoldEntry[]): string {
  return entries.map((e) => (e.kind === 'folder' ? `${dropTrailing(e.path)}${sep()}` : e.path)).join('\n');
}

export function scaffoldFromText(text: string, previous: ScaffoldEntry[] = []): ScaffoldEntry[] {
  const out: ScaffoldEntry[] = [];
  for (const line of text.split(/\r?\n/)) {
    const t = slashes(line.trim());
    if (!t) continue;
    if (t.endsWith(sep())) out.push({ path: dropTrailing(t), kind: 'folder' });
    else {
      const old = previous.find((p) => p.kind === 'file' && p.path === t);
      out.push({ path: t, kind: 'file', content: old?.content ?? '' });
    }
  }
  return out;
}

// ---------------------------------------------------------------- validation (files from other PCs)

const variableSchema = z.object({
  key: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,40}$/),
  label: z.string().max(100),
  default: z.string().max(1000)
});

export const presetManifestSchema = z.looseObject({
  format: z.literal('mosaic-preset'),
  schemaVersion: z.number().int().min(1),
  id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  name: z.string().min(1).max(200),
  description: z.string().max(2000).default(''),
  author: z.string().max(200).default(''),
  version: z.string().max(40).default('1'),
  createdAt: z.string().max(40).default(''),
  preview: z.string().max(100).nullable().default(null),
  variables: z.array(variableSchema).max(50).default([]),
  tags: z.array(z.string().max(40)).max(20).default([]),
  insertAs: z.enum(['cards', 'board']).default('cards')
});

const scaffoldSchema = z.object({
  path: z.string().min(1).max(1000),
  kind: z.enum(['folder', 'file']),
  content: z.string().max(200_000).optional()
});

export const presetContentSchema = z.object({
  title: z.string().max(500).default(''),
  elements: z.array(elementSchema).max(20_000),
  boards: z.array(boardSchema).max(500).default([]),
  scaffold: z.array(scaffoldSchema).max(500).default([])
});

export const boardPackageManifestSchema = z.looseObject({
  format: z.literal('mosaic-board'),
  schemaVersion: z.number().int().min(1),
  title: z.string().max(500),
  createdAt: z.string().max(40).default(''),
  author: z.string().max(200).default(''),
  mode: z.enum(['reference', 'embed']),
  rootBoardId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  embedded: z.array(z.object({ path: z.string().max(4000), entry: z.string().max(300), size: z.number().nonnegative() })).max(10_000).default([])
});

export const boardPackageContentSchema = z.object({
  boards: z.array(boardSchema).min(1).max(2000)
});

/** File-name-safe version of a name (for preset and export files). */
export function fileSafeName(name: string, fallback = 'Untitled'): string {
  const cleaned = [...name]
    .filter((ch) => ch.charCodeAt(0) >= 32 && !'<>:"/\\|?*'.includes(ch))
    .join('')
    .replace(/[. ]+$/g, '')
    .trim()
    .slice(0, 80);
  if (!cleaned || RESERVED.test(cleaned)) return fallback;
  return cleaned;
}
