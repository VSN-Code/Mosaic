/**
 * The search index: one SQLite file (data/index/mosaic.sqlite) with full-text tables for card text,
 * file names (trigram, so any part of a name matches) and, optionally, the text inside small text files.
 * Everything here can be thrown away and rebuilt, so on any schema change the tables are simply recreated.
 * Uses Node's built-in SQLite (no extra dependency). Synchronous on purpose: it runs in its own process.
 */
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { categoryExts } from '@shared/fileTypes';
import { caseKey, isPosix, rootLength, sep, slashes, trimSep } from '@shared/osPath';
import {
  cardMatchQuery, folderKey, nameMatchQuery, passesFilters, queryWords, scoreLabel, scoreName, sortHits,
  DATE_RANGE_MS, SIZE_RANGE,
  type BoardHit, type CardHit, type CardText, type FileHit, type FileQuery
} from '@shared/search';

const SCHEMA_VERSION = '1';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS boards(board_id TEXT PRIMARY KEY, title TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS cards(
  id INTEGER PRIMARY KEY, board_id TEXT NOT NULL, element_id TEXT NOT NULL, type TEXT NOT NULL,
  title TEXT NOT NULL, body TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS cards_board ON cards(board_id);
CREATE VIRTUAL TABLE IF NOT EXISTS cards_fts USING fts5(title, body, content='cards', content_rowid='id',
  tokenize='unicode61 remove_diacritics 2', prefix='2 3');
CREATE TRIGGER IF NOT EXISTS cards_ai AFTER INSERT ON cards BEGIN
  INSERT INTO cards_fts(rowid, title, body) VALUES (new.id, new.title, new.body); END;
CREATE TRIGGER IF NOT EXISTS cards_ad AFTER DELETE ON cards BEGIN
  INSERT INTO cards_fts(cards_fts, rowid, title, body) VALUES ('delete', old.id, old.title, old.body); END;

CREATE TABLE IF NOT EXISTS files(
  id INTEGER PRIMARY KEY, key TEXT NOT NULL UNIQUE, path TEXT NOT NULL, parent TEXT NOT NULL,
  name TEXT NOT NULL COLLATE NOCASE, ext TEXT NOT NULL, is_dir INTEGER NOT NULL, size INTEGER, mtime INTEGER,
  scanned INTEGER);
CREATE INDEX IF NOT EXISTS files_parent ON files(parent);
CREATE INDEX IF NOT EXISTS files_name ON files(name COLLATE NOCASE);
CREATE VIRTUAL TABLE IF NOT EXISTS files_fts USING fts5(name, content='files', content_rowid='id', tokenize='trigram');
CREATE VIRTUAL TABLE IF NOT EXISTS text_fts USING fts5(body, content='', contentless_delete=1,
  tokenize='unicode61 remove_diacritics 2');
CREATE TRIGGER IF NOT EXISTS files_ai AFTER INSERT ON files BEGIN
  INSERT INTO files_fts(rowid, name) VALUES (new.id, new.name); END;
CREATE TRIGGER IF NOT EXISTS files_ad AFTER DELETE ON files BEGIN
  INSERT INTO files_fts(files_fts, rowid, name) VALUES ('delete', old.id, old.name);
  DELETE FROM text_fts WHERE rowid = old.id; END;
CREATE TRIGGER IF NOT EXISTS files_au AFTER UPDATE OF name ON files BEGIN
  INSERT INTO files_fts(files_fts, rowid, name) VALUES ('delete', old.id, old.name);
  INSERT INTO files_fts(rowid, name) VALUES (new.id, new.name); END;
`;

const TABLES = ['meta', 'boards', 'cards', 'cards_fts', 'files', 'files_fts', 'text_fts'];

/** One file or folder as the scanner saw it. */
export interface ScannedEntry {
  path: string;
  name: string;
  isDir: boolean;
  size: number | null;
  mtime: number | null;
}

export interface FileRow {
  id: number;
  key: string;
  path: string;
  name: string;
  is_dir: number;
  size: number | null;
  mtime: number | null;
  scanned: number | null;
}

/** Key of a path (lower-case on Windows), without a trailing separator (except for a root like "d:\" or "/"). */
export function pathKey(p: string): string {
  return trimSep(caseKey(slashes(p)));
}

/** Key of the folder that holds a path ('' for a root). */
export function parentKey(p: string): string {
  const k = pathKey(p);
  const i = k.lastIndexOf(sep());
  if (i < 0 || k.length <= rootLength()) return '';
  if (isPosix()) return i === 0 ? '/' : k.slice(0, i);
  return i === 2 ? k.slice(0, 3) : k.slice(0, i);
}

const extOf = (name: string, isDir: boolean) => {
  if (isDir) return '';
  const i = name.lastIndexOf('.');
  return i > 0 ? name.slice(i + 1).toLowerCase() : '';
};

/** Bounds that select every key inside a folder: [folder\, folder]) — ']' sorts right after '\'. */
function insideRange(folder: string): [string, string] {
  const f = folderKey(folder);
  return [f, `${f.slice(0, -1)}]`];
}

export class SearchIndex {
  readonly db: DatabaseSync;
  private st: Record<string, StatementSync> = {};
  private inTx = false;

  constructor(file: string) {
    this.db = new DatabaseSync(file);
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA temp_store=MEMORY; PRAGMA cache_size=-32000;');
    this.db.exec('CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT)');
    const v = this.db.prepare("SELECT value FROM meta WHERE key='schema'").get() as { value?: string } | undefined;
    if (v?.value !== SCHEMA_VERSION) {
      for (const t of TABLES) this.db.exec(`DROP TABLE IF EXISTS ${t}`);
    }
    this.db.exec(SCHEMA);
    this.setMeta('schema', SCHEMA_VERSION);
  }

  private s(sql: string): StatementSync {
    let st = this.st[sql];
    if (!st) {
      st = this.db.prepare(sql);
      this.st[sql] = st;
    }
    return st;
  }

  close(): void {
    this.commit();
    this.db.close();
  }

  getMeta(key: string): string | null {
    const r = this.s('SELECT value FROM meta WHERE key=?').get(key) as { value: string } | undefined;
    return r?.value ?? null;
  }

  setMeta(key: string, value: string): void {
    this.s('INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, value);
  }

  /** Groups many small writes into one transaction (the scanner commits every few hundred ms). */
  begin(): void {
    if (!this.inTx) {
      this.db.exec('BEGIN');
      this.inTx = true;
    }
  }

  commit(): void {
    if (this.inTx) {
      this.db.exec('COMMIT');
      this.inTx = false;
    }
  }

  private tx(fn: () => void): void {
    if (this.inTx) return fn();
    this.db.exec('BEGIN');
    try {
      fn();
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  // ---------- boards and cards ----------

  /** Card text belongs to one workspace; switching workspace starts the card index again. */
  useWorkspace(id: string): void {
    if (this.getMeta('workspace') === id) return;
    this.tx(() => {
      this.db.exec('DELETE FROM cards; DELETE FROM boards;');
      this.setMeta('workspace', id);
    });
  }

  boardStamps(): Map<string, string> {
    const rows = this.s('SELECT board_id, updated_at FROM boards').all() as { board_id: string; updated_at: string }[];
    return new Map(rows.map((r) => [r.board_id, r.updated_at]));
  }

  replaceBoard(id: string, title: string, updatedAt: string, cards: CardText[]): void {
    this.tx(() => {
      this.s('DELETE FROM cards WHERE board_id=?').run(id);
      const ins = this.s('INSERT INTO cards(board_id, element_id, type, title, body) VALUES (?, ?, ?, ?, ?)');
      for (const c of cards) ins.run(id, c.id, c.type, c.title, c.body);
      this.s(
        'INSERT INTO boards(board_id, title, updated_at) VALUES (?, ?, ?) ON CONFLICT(board_id) DO UPDATE SET title=excluded.title, updated_at=excluded.updated_at'
      ).run(id, title, updatedAt);
    });
  }

  removeBoard(id: string): void {
    this.tx(() => {
      this.s('DELETE FROM cards WHERE board_id=?').run(id);
      this.s('DELETE FROM boards WHERE board_id=?').run(id);
    });
  }

  searchCards(text: string, limit = 50): CardHit[] {
    const q = cardMatchQuery(text);
    if (!q) return [];
    const rows = this.s(
      `SELECT c.board_id AS boardId, COALESCE(b.title, '') AS boardTitle, c.element_id AS elementId, c.type AS type,
              c.title AS title, snippet(cards_fts, -1, char(1), char(2), '…', 14) AS snippet,
              bm25(cards_fts, 4.0, 1.0) AS rank
         FROM cards_fts JOIN cards c ON c.id = cards_fts.rowid LEFT JOIN boards b ON b.board_id = c.board_id
        WHERE cards_fts MATCH ? ORDER BY rank LIMIT ?`
    ).all(q, limit) as unknown as (Omit<CardHit, 'score'> & { rank: number })[];
    return rows.map(({ rank, ...r }) => ({ ...r, score: -rank }));
  }

  searchBoards(text: string, limit = 20): BoardHit[] {
    const words = queryWords(text);
    if (!words.length) return [];
    const rows = this.s('SELECT board_id, title FROM boards').all() as { board_id: string; title: string }[];
    return rows
      .map((r) => ({ boardId: r.board_id, title: r.title, score: scoreLabel(text, r.title) }))
      .filter((h) => h.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  }

  // ---------- files ----------

  /** What the index holds directly inside a folder. */
  children(dir: string): FileRow[] {
    return this.s('SELECT id, key, path, name, is_dir, size, mtime, scanned FROM files WHERE parent=?').all(pathKey(dir)) as unknown as FileRow[];
  }

  row(path: string): FileRow | null {
    return (this.s('SELECT id, key, path, name, is_dir, size, mtime, scanned FROM files WHERE key=?').get(pathKey(path)) as unknown as FileRow | undefined) ?? null;
  }

  /** Adds or updates one entry; returns its row id. A changed folder is marked as needing a new listing. */
  upsert(e: ScannedEntry): number {
    const key = pathKey(e.path);
    const r = this.s(
      `INSERT INTO files(key, path, parent, name, ext, is_dir, size, mtime, scanned) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)
       ON CONFLICT(key) DO UPDATE SET path=excluded.path, name=excluded.name, ext=excluded.ext, is_dir=excluded.is_dir,
         size=excluded.size, mtime=excluded.mtime,
         scanned=CASE WHEN files.mtime IS excluded.mtime AND files.is_dir = excluded.is_dir THEN files.scanned ELSE NULL END
       WHERE files.path IS NOT excluded.path OR files.size IS NOT excluded.size OR files.mtime IS NOT excluded.mtime
          OR files.is_dir IS NOT excluded.is_dir
       RETURNING id`
    ).get(key, e.path, parentKey(e.path), e.name, extOf(e.name, e.isDir), e.isDir ? 1 : 0, e.size, e.mtime) as { id: number } | undefined;
    if (r) return r.id;
    return (this.s('SELECT id FROM files WHERE key=?').get(key) as { id: number }).id;
  }

  /** Remembers that a folder's listing is complete as of its modified time. */
  markScanned(dir: string, mtime: number | null): void {
    this.s('UPDATE files SET scanned=? WHERE key=?').run(mtime ?? 0, pathKey(dir));
  }

  /** Forgets a file, or a folder and everything inside it. */
  removeTree(path: string): void {
    const key = pathKey(path);
    const [lo, hi] = insideRange(path);
    this.s('DELETE FROM files WHERE key=? OR (key>=? AND key<?)').run(key, lo, hi);
  }

  /** Drops everything that isn't inside one of these folders (after the user changes the list). */
  keepOnly(folders: string[]): void {
    if (!folders.length) {
      this.db.exec('DELETE FROM files');
      return;
    }
    const conds: string[] = [];
    const args: string[] = [];
    for (const f of folders) {
      const [lo, hi] = insideRange(f);
      conds.push('key=? OR (key>=? AND key<?)');
      args.push(pathKey(f), lo, hi);
    }
    this.db.prepare(`DELETE FROM files WHERE NOT (${conds.join(' OR ')})`).run(...args);
  }

  setText(id: number, body: string): void {
    this.s('DELETE FROM text_fts WHERE rowid=?').run(id);
    if (body) this.s('INSERT INTO text_fts(rowid, body) VALUES (?, ?)').run(id, body);
  }

  clearFiles(): void {
    this.db.exec('DELETE FROM files');
  }

  counts(): { files: number; folders: number } {
    const rows = this.s('SELECT is_dir, COUNT(*) AS n FROM files GROUP BY is_dir').all() as { is_dir: number; n: number }[];
    let files = 0;
    let folders = 0;
    for (const r of rows) {
      if (r.is_dir) folders = r.n;
      else files = r.n;
    }
    return { files, folders };
  }

  /**
   * Finds files and folders by name (any part of the name; every word must match), with filters.
   * The filters that the database can apply quickly (folder, extension, size, date, place) are applied there;
   * ranking is done on the few thousand candidates that are left.
   */
  searchFiles(q: FileQuery, opts: { withText?: boolean; now?: number } = {}): FileHit[] {
    const now = opts.now ?? Date.now();
    const limit = Math.min(q.limit ?? 100, 1000);
    const words = queryWords(q.text);
    const where: string[] = [];
    const args: (string | number)[] = [];

    const cat = q.category ?? 'any';
    if (cat === 'folder') where.push('f.is_dir=1');
    else if (cat !== 'any') {
      where.push('f.is_dir=0');
      const exts = categoryExts(cat);
      if (exts.length) {
        where.push(`f.ext IN (${exts.map(() => '?').join(',')})`);
        args.push(...exts);
      }
    }
    if (q.ext) {
      where.push('f.ext=?');
      args.push(q.ext.toLowerCase().replace(/^\./, ''));
    }
    if (q.size && q.size !== 'any') {
      const [lo, hi] = SIZE_RANGE[q.size];
      where.push('f.is_dir=0 AND f.size>=? AND f.size<?');
      args.push(lo, hi);
    }
    if (q.modified && q.modified !== 'any') {
      where.push('f.mtime>=?');
      args.push(now - DATE_RANGE_MS[q.modified]);
    }
    if (q.location) {
      const [lo, hi] = insideRange(q.location);
      where.push('f.key>=? AND f.key<?');
      args.push(lo, hi);
    }
    // words shorter than 3 letters can't use the trigram index; they're checked on the candidates
    const short = words.filter((w) => [...w].length < 3);
    for (const w of short) {
      where.push("f.name LIKE ? ESCAPE '!'");
      args.push(`%${w.replace(/[!%_]/g, '!$&')}%`);
    }
    const filter = where.length ? ` AND ${where.join(' AND ')}` : '';
    const cols = 'f.id, f.path, f.name, f.ext, f.is_dir, f.size, f.mtime';
    type Row = { id: number; path: string; name: string; ext: string; is_dir: number; size: number | null; mtime: number | null };
    const found = new Map<number, Row>();
    const match = nameMatchQuery(q.text);
    if (match) {
      const rows = this.db
        .prepare(`SELECT ${cols} FROM files_fts JOIN files f ON f.id = files_fts.rowid WHERE files_fts MATCH ?${filter} LIMIT 20000`)
        .all(match, ...args) as unknown as Row[];
      for (const r of rows) found.set(r.id, r);
      // names that start with the search always make the shortlist, however many other matches there are
      const first = words[0]!;
      const starts = this.db
        .prepare(`SELECT ${cols} FROM files f WHERE f.name >= ? AND f.name < ?${filter} LIMIT 500`)
        .all(first, `${first}\uffff`, ...args) as unknown as Row[];
      for (const r of starts) found.set(r.id, r);
    } else if (words.length) {
      const rows = this.db
        .prepare(`SELECT ${cols} FROM files f WHERE 1=1${filter} LIMIT 20000`)
        .all(...args) as unknown as Row[];
      for (const r of rows) found.set(r.id, r);
    } else if (where.length) {
      // filters only (e.g. "Blender files changed this week"): newest first
      const rows = this.db
        .prepare(`SELECT ${cols} FROM files f WHERE 1=1${filter} ORDER BY f.mtime DESC LIMIT ?`)
        .all(...args, limit) as unknown as Row[];
      for (const r of rows) found.set(r.id, r);
    }

    let hits: FileHit[] = [];
    for (const r of found.values()) {
      const hit: FileHit = {
        path: r.path, name: r.name, ext: r.ext, kind: r.is_dir ? 'folder' : 'file', size: r.size, mtime: r.mtime,
        score: words.length ? scoreName(q.text, r.name) : 1
      };
      if (hit.score > 0 && passesFilters(hit, q, now)) hits.push(hit);
    }

    if (opts.withText && words.length) {
      const tq = cardMatchQuery(q.text);
      if (tq) {
        const ids = this.s('SELECT rowid AS id FROM text_fts WHERE text_fts MATCH ? ORDER BY rank LIMIT 200').all(tq) as { id: number }[];
        const have = new Set(hits.map((h) => h.path));
        const one = this.s(`SELECT ${cols} FROM files f WHERE f.id=?`);
        for (const { id } of ids) {
          const r = one.get(id) as unknown as Row | undefined;
          if (!r || have.has(r.path)) continue;
          const hit: FileHit = {
            path: r.path, name: r.name, ext: r.ext, kind: 'file', size: r.size, mtime: r.mtime, score: 10, inText: true
          };
          if (passesFilters(hit, q, now)) hits.push(hit);
        }
      }
    }
    hits = sortHits(hits, q.sort ?? 'relevance');
    return hits.slice(0, limit);
  }
}
