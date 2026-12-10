/**
 * Search: shared types and the pure parts (card text, ranking, exclusions, query building),
 * so the index process, the main process, the window and the tests all agree.
 */
import type { Board, BoardElement } from './model';
import { fileCategory, type FileCategory } from './fileTypes';
import { caseKey, isPosix, sep, slashes } from './osPath';

// ---------- types ----------

/** One card's searchable text. */
export interface CardText {
  id: string;
  type: string;
  title: string;
  body: string;
}

export interface CardHit {
  boardId: string;
  boardTitle: string;
  elementId: string;
  type: string;
  title: string;
  /** Text around the match; matched words are wrapped in HIT_START / HIT_END. */
  snippet: string;
  score: number;
}

export interface BoardHit {
  boardId: string;
  title: string;
  score: number;
}

export interface FileHit {
  path: string;
  name: string;
  ext: string;
  kind: 'file' | 'folder';
  size: number | null;
  /** Milliseconds since 1970. */
  mtime: number | null;
  score: number;
  /** True when the match was found inside the file's text rather than its name. */
  inText?: boolean;
}

export type FileSort = 'relevance' | 'name' | 'date' | 'size';
export type DateRange = 'any' | 'day' | 'week' | 'month' | 'year';
export type SizeRange = 'any' | 'tiny' | 'small' | 'medium' | 'large' | 'huge';

export interface FileQuery {
  text: string;
  category?: FileCategory | 'folder' | 'any';
  /** Extension without the dot, lower case. */
  ext?: string;
  size?: SizeRange;
  modified?: DateRange;
  /** Only inside this folder. */
  location?: string;
  sort?: FileSort;
  limit?: number;
}

export interface FileResults {
  hits: FileHit[];
  /** 'everything' when voidtools Everything answered, 'index' for Mosaic's own index. */
  source: 'everything' | 'index' | 'none';
  tookMs: number;
}

export interface IndexStatus {
  state: 'off' | 'scanning' | 'watching' | 'paused' | 'starting' | 'error';
  files: number;
  folders: number;
  /** Folder being read right now. */
  current: string | null;
  /** Folders still waiting to be read in this pass. */
  queued: number;
  lastScanAt: string | null;
  everything: boolean;
  message: string | null;
}

export const HIT_START = '\u0001';
export const HIT_END = '\u0002';

// ---------- card text ----------

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** Plain text from the HTML the editors store (no DOM needed). */
export function htmlToText(html: string): string {
  return html
    .replace(/<(br|\/p|\/h[1-6]|\/li|\/div|\/blockquote|\/pre)[^>]*>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, code: string) => {
      if (code[0] === '#') {
        const n = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
        return Number.isFinite(n) ? String.fromCodePoint(n) : m;
      }
      return ENTITIES[code.toLowerCase()] ?? m;
    })
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim();
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** Title and body text of one card, or null when it has nothing worth finding. */
export function elementText(el: BoardElement): CardText | null {
  const c = el.content as Record<string, unknown>;
  let title: string;
  let body = '';
  switch (el.type) {
    case 'note':
      body = htmlToText(str(c.html));
      title = body.split('\n')[0]?.slice(0, 120) ?? '';
      break;
    case 'document':
      title = str(c.title);
      body = htmlToText(str(c.html));
      break;
    case 'column':
    case 'frame':
      title = str(c.title);
      break;
    case 'todo': {
      title = str(c.title);
      const items = Array.isArray(c.items) ? (c.items as { text?: unknown }[]) : [];
      body = items.map((i) => str(i.text)).filter(Boolean).join('\n');
      break;
    }
    case 'heading':
      title = str(c.text);
      break;
    case 'swatch':
      title = [str(c.name), str(c.color)].filter(Boolean).join(' ');
      break;
    case 'image':
      title = str(c.caption);
      break;
    case 'link':
      title = str(c.title) || str(c.url);
      body = [str(c.description), str(c.siteName), str(c.url)].filter(Boolean).join('\n');
      break;
    case 'line':
      title = str(c.label);
      break;
    case 'table': {
      const rows = Array.isArray(c.rows) ? (c.rows as { t?: unknown }[][]) : [];
      const lines = rows.map((r) => (Array.isArray(r) ? r.map((cell) => str(cell?.t)).join(' | ') : ''));
      title = lines[0] ?? '';
      body = lines.slice(1).join('\n');
      break;
    }
    case 'comment':
      body = str(c.text);
      title = body.slice(0, 80);
      break;
    case 'file':
    case 'folder':
      title = str(c.name);
      body = str(c.path);
      break;
    default:
      return null;
  }
  title = title.trim();
  body = body.trim();
  if (!title && !body) return null;
  return { id: el.id, type: el.type, title: title.slice(0, 500), body: body.slice(0, 20_000) };
}

/** All searchable cards of a board (board cards are found by their board's title instead). */
export function boardCardTexts(board: Board): CardText[] {
  const out: CardText[] = [];
  for (const el of Object.values(board.elements)) {
    const t = elementText(el);
    if (t) out.push(t);
  }
  return out;
}

// ---------- queries ----------

/** Words of a search, lower case, without FTS syntax characters. */
export function queryWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/["*^():{}[\]\\]/g, ' ')
    .split(/\s+/)
    .map((w) => w.replace(/^[-+]+/, ''))
    .filter(Boolean)
    .slice(0, 12);
}

/** FTS5 query for card text: every word must appear, the last one may be the start of a word. */
export function cardMatchQuery(text: string): string | null {
  const words = queryWords(text);
  if (!words.length) return null;
  return words.map((w, i) => `"${w.replace(/"/g, '""')}"${i === words.length - 1 ? '*' : ''}`).join(' AND ');
}

/** FTS5 trigram query for file names: words of 3+ letters must appear anywhere in the name. */
export function nameMatchQuery(text: string): string | null {
  const words = queryWords(text).filter((w) => [...w].length >= 3);
  if (!words.length) return null;
  return words.map((w) => `"${w.replace(/"/g, '""')}"`).join(' AND ');
}

// ---------- ranking ----------

const isBoundary = (ch: string | undefined) => ch === undefined || /[\s._\-()[\]{}]/.test(ch);

/**
 * How well a name matches the search, 0 = not at all. Exact name > start of name > start of a word >
 * anywhere; every word must match. Shorter names win ties.
 */
export function scoreName(query: string, name: string): number {
  const words = queryWords(query);
  if (!words.length) return 0;
  const lower = name.toLowerCase();
  const dot = lower.lastIndexOf('.');
  const stem = dot > 0 ? lower.slice(0, dot) : lower;
  const whole = words.join(' ');
  if (lower === whole || stem === whole) return 1000 - Math.min(lower.length, 200) / 10;
  let score = 0;
  for (const w of words) {
    const at = lower.indexOf(w);
    if (at < 0) return 0;
    if (at === 0) score += 60;
    else {
      // prefer a match at the start of any word in the name
      let best = 20;
      let i = at;
      while (i >= 0) {
        if (isBoundary(lower[i - 1])) {
          best = 40;
          break;
        }
        i = lower.indexOf(w, i + 1);
      }
      score += best;
    }
  }
  if (lower.startsWith(whole)) score += 100;
  else if (lower.includes(whole)) score += 30;
  return score + 20 - Math.min(lower.length, 200) / 10;
}

/** Ranking for the command palette and board titles: like scoreName, plus loose initials ("nn" → "New note"). */
export function scoreLabel(query: string, label: string): number {
  const s = scoreName(query, label);
  if (s > 0) return s;
  const q = query.toLowerCase().replace(/\s+/g, '');
  if (!q) return 0;
  // letters in order (fuzzy), worth less than any real word match
  let i = 0;
  const l = label.toLowerCase();
  for (const ch of l) if (ch === q[i]) i++;
  return i === q.length ? 5 - Math.min(l.length, 40) / 10 : 0;
}

// ---------- filters ----------

const DAY = 86_400_000;
export const DATE_RANGE_MS: Record<Exclude<DateRange, 'any'>, number> = { day: DAY, week: 7 * DAY, month: 31 * DAY, year: 366 * DAY };
export const SIZE_RANGE: Record<Exclude<SizeRange, 'any'>, [number, number]> = {
  tiny: [0, 16 * 1024],
  small: [16 * 1024, 1024 * 1024],
  medium: [1024 * 1024, 128 * 1024 * 1024],
  large: [128 * 1024 * 1024, 1024 * 1024 * 1024],
  huge: [1024 * 1024 * 1024, Number.MAX_SAFE_INTEGER]
};

/** True when a hit passes the query's filters. */
export function passesFilters(hit: FileHit, q: FileQuery, now = Date.now()): boolean {
  const cat = q.category ?? 'any';
  if (cat === 'folder' && hit.kind !== 'folder') return false;
  if (cat !== 'any' && cat !== 'folder' && (hit.kind !== 'file' || fileCategory(hit.ext) !== cat)) return false;
  if (q.ext && hit.ext !== q.ext.toLowerCase().replace(/^\./, '')) return false;
  if (q.size && q.size !== 'any') {
    const [lo, hi] = SIZE_RANGE[q.size];
    if (hit.kind !== 'file' || hit.size === null || hit.size < lo || hit.size >= hi) return false;
  }
  if (q.modified && q.modified !== 'any') {
    if (hit.mtime === null || hit.mtime < now - DATE_RANGE_MS[q.modified]) return false;
  }
  if (q.location && !isInside(hit.path, q.location)) return false;
  return true;
}

export function sortHits(hits: FileHit[], sort: FileSort = 'relevance'): FileHit[] {
  const by: Record<FileSort, (a: FileHit, b: FileHit) => number> = {
    relevance: (a, b) => b.score - a.score || (b.mtime ?? 0) - (a.mtime ?? 0),
    name: (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }),
    date: (a, b) => (b.mtime ?? 0) - (a.mtime ?? 0),
    size: (a, b) => (b.size ?? -1) - (a.size ?? -1)
  };
  return [...hits].sort(by[sort]);
}

// ---------- folders and exclusions ----------

/** Folder paths compare with a trailing separator (and without case on Windows). */
export const folderKey = (p: string): string => {
  const k = caseKey(slashes(p));
  return k.endsWith(sep()) ? k : `${k}${sep()}`;
};

/** True when path is the folder itself or anything inside it. */
export function isInside(path: string, folder: string): boolean {
  const f = folderKey(folder);
  const p = caseKey(slashes(path));
  return p === f.slice(0, -1) || p.startsWith(f);
}

/** Folders skipped unless the user removes them from the list. */
export const DEFAULT_EXCLUSIONS = [
  'Windows',
  'Program Files',
  'Program Files (x86)',
  'ProgramData',
  'AppData',
  '$Recycle.Bin',
  'System Volume Information',
  'Recovery',
  'PerfLogs',
  'node_modules',
  '.git',
  '.svn',
  '.cache',
  '__pycache__',
  '.venv'
];

const SKIP_FILES = new Set(['desktop.ini', 'thumbs.db', 'pagefile.sys', 'hiberfil.sys', 'swapfile.sys']);

export interface Exclusions {
  names: RegExp[];
  folders: string[];
}

/**
 * Builds the exclusion test. An entry with a backslash or drive letter is a folder path (skipped with
 * everything inside it); any other entry is a name skipped wherever it appears (* is a wildcard).
 */
export function buildExclusions(entries: string[], alwaysSkip: string[] = []): Exclusions {
  const names: RegExp[] = [];
  const folders: string[] = alwaysSkip.map(folderKey);
  for (const raw of entries) {
    const e = raw.trim();
    if (!e) continue;
    if (/[\\/]/.test(e) || /^[a-z]:/i.test(e)) folders.push(folderKey(e));
    else {
      const re = e.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
      names.push(new RegExp(`^${re}$`, 'i'));
    }
  }
  return { names, folders };
}

/** True when a file or folder should not be indexed. */
export function isExcluded(path: string, name: string, ex: Exclusions, isDir: boolean): boolean {
  if (!isDir && SKIP_FILES.has(name.toLowerCase())) return true;
  if (isDir && name.startsWith('$')) return true;
  if (ex.names.some((r) => r.test(name))) return true;
  if (isDir && ex.folders.length) {
    const k = folderKey(path);
    if (ex.folders.some((f) => k === f || k.startsWith(f))) return true;
  }
  return false;
}

/** True when the path, or any folder on the way to it, is excluded. */
export function excludedAnywhere(path: string, ex: Exclusions, isDir: boolean): boolean {
  const parts = slashes(path).split(sep()).filter(Boolean);
  let cur = isPosix() ? `/${parts[0] ?? ''}` : (parts[0] ?? '');
  for (let i = 1; i < parts.length; i++) {
    cur = `${cur}${sep()}${parts[i]}`;
    if (isExcluded(cur, parts[i]!, ex, i < parts.length - 1 || isDir)) return true;
  }
  return false;
}

// ---------- voidtools Everything ----------

/** Splits one CSV line (quotes, doubled quotes) into fields. */
export function csvFields(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (q) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') q = false;
      else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

/**
 * Reads the output of `es.exe -csv -size -dm -date-format 1 -size-format 1 -attributes`: a header line, then
 * one file per line. Columns are found by their header name, so their order doesn't matter.
 */
export function parseEverythingCsv(text: string): Omit<FileHit, 'score'>[] {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) return [];
  const head = csvFields(lines[0]!).map((h) => h.trim().toLowerCase());
  const col = (...names: string[]) => head.findIndex((h) => names.includes(h));
  const iName = col('filename', 'full path & name', 'name');
  const iSize = col('size');
  const iDate = col('date modified');
  const iAttr = col('attributes');
  if (iName < 0) return [];
  const out: Omit<FileHit, 'score'>[] = [];
  for (const line of lines.slice(1)) {
    const f = csvFields(line);
    const path = f[iName]?.trim();
    if (!path) continue;
    const name = path.slice(path.lastIndexOf('\\') + 1) || path;
    const attrs = iAttr >= 0 ? (f[iAttr] ?? '') : '';
    const sizeText = iSize >= 0 ? (f[iSize] ?? '').trim() : '';
    const isDir = attrs.includes('D') || (sizeText === '' && iSize >= 0 && !name.includes('.'));
    const size = sizeText && /^\d+$/.test(sizeText) ? Number(sizeText) : null;
    const dt = iDate >= 0 ? Date.parse((f[iDate] ?? '').trim()) : NaN;
    const dot = name.lastIndexOf('.');
    out.push({
      path,
      name,
      ext: !isDir && dot > 0 ? name.slice(dot + 1).toLowerCase() : '',
      kind: isDir ? 'folder' : 'file',
      size: isDir ? null : size,
      mtime: Number.isFinite(dt) ? dt : null
    });
  }
  return out;
}
