/**
 * Reads the folders the user chose to search and keeps the index up to date.
 * - First pass: breadth-first, in small steps, saved as it goes (so it survives a restart and can pause).
 * - Later passes skip folders whose modified time hasn't changed since they were last read.
 * - Between passes, Windows' change notifications (fs.watch, recursive) update single files and folders.
 * Only names, sizes and dates are read; file contents only for small text files when the user asks for it,
 * and never for online-only (cloud) files.
 */
import { promises as fs, watch, type FSWatcher } from 'node:fs';
import { join } from 'node:path';
import { isTextLike } from '@shared/fileTypes';
import { buildExclusions, folderKey, isExcluded, type Exclusions, type IndexStatus } from '@shared/search';
import { dirAttributes, isCloudAttr } from '../cloud';
import { caseKey, sep } from '@shared/osPath';
import { pathKey, type ScannedEntry, type SearchIndex } from './indexDb';

export interface ScanConfig {
  folders: string[];
  exclusions: string[];
  /** Folders never indexed whatever the settings say (Mosaic's own folder). */
  alwaysSkip: string[];
  fileText: boolean;
}

const TEXT_MAX_FILE = 256 * 1024;
const TEXT_READ = 64 * 1024;
const RESCAN_EVERY_MS = 6 * 60 * 60 * 1000;
const WATCH_DEBOUNCE_MS = 1500;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const driveName = (p: string) => (/^[a-z]:\\?$/i.test(p) ? p.slice(0, 2).toUpperCase() : p);
const nameOf = (p: string) => {
  const t = p.replace(/[\\/]+$/, '');
  return t.slice(t.lastIndexOf(sep()) + 1) || driveName(p);
};

export class FileScanner {
  private cfg: ScanConfig = { folders: [], exclusions: [], alwaysSkip: [], fileText: false };
  private ex: Exclusions = buildExclusions([]);
  private queue: string[] = [];
  private queued = new Set<string>();
  private force = new Set<string>();
  private running = false;
  private paused = false;
  private resumeWaiters: (() => void)[] = [];
  private watchers = new Map<string, FSWatcher>();
  private pending = new Set<string>();
  private pendingTimer: ReturnType<typeof setTimeout> | null = null;
  private rescanTimer: ReturnType<typeof setInterval> | null = null;
  private current: string | null = null;
  private counts = { files: 0, folders: 0 };
  private countsAt = 0;
  private lastStatusAt = 0;
  private message: string | null = null;
  /** Bumped when the folder list changes, so an old pass stops. */
  private generation = 0;

  constructor(
    private readonly db: SearchIndex,
    private readonly emit: (s: IndexStatus) => void,
    private readonly log: (level: 'info' | 'warn' | 'error', msg: string) => void,
    private readonly everything: () => boolean = () => false
  ) {
    this.counts = db.counts();
  }

  configure(cfg: ScanConfig): void {
    const before = JSON.stringify([this.cfg.folders.map(folderKey).sort(), this.cfg.exclusions, this.cfg.alwaysSkip]);
    const after = JSON.stringify([cfg.folders.map(folderKey).sort(), cfg.exclusions, cfg.alwaysSkip]);
    const textTurnedOn = cfg.fileText && !this.cfg.fileText;
    this.cfg = { ...cfg, folders: [...new Set(cfg.folders)] };
    this.ex = buildExclusions(cfg.exclusions, cfg.alwaysSkip);
    if (before !== after) {
      this.generation++;
      this.db.commit();
      this.db.keepOnly(this.cfg.folders);
      this.dropExcluded();
      this.counts = this.db.counts();
      this.resetWatchers();
      this.queue = [];
      this.queued.clear();
      this.start();
    } else if (textTurnedOn) {
      this.rescan(true);
    }
    if (!this.rescanTimer) this.rescanTimer = setInterval(() => this.start(), RESCAN_EVERY_MS);
    this.status(true);
  }

  /** Reads everything again; full = also re-read folders that look unchanged. */
  rescan(full: boolean): void {
    if (full) {
      this.db.commit();
      this.db.db.exec('UPDATE files SET scanned=NULL');
    }
    this.start();
  }

  pause(): void {
    this.paused = true;
    this.db.commit();
    this.status(true);
  }

  resume(): void {
    this.paused = false;
    for (const w of this.resumeWaiters.splice(0)) w();
    this.status(true);
  }

  stop(): void {
    this.generation++;
    for (const w of this.watchers.values()) w.close();
    this.watchers.clear();
    if (this.rescanTimer) clearInterval(this.rescanTimer);
    if (this.pendingTimer) clearTimeout(this.pendingTimer);
    this.db.commit();
  }

  getStatus(): IndexStatus {
    const state: IndexStatus['state'] = !this.cfg.folders.length
      ? 'off'
      : this.paused
        ? 'paused'
        : this.running
          ? 'scanning'
          : 'watching';
    return {
      state,
      files: this.counts.files,
      folders: this.counts.folders,
      current: this.running ? this.current : null,
      queued: this.queue.length,
      lastScanAt: this.db.getMeta('lastScanAt'),
      everything: this.everything(),
      message: this.message
    };
  }

  private status(now = false): void {
    const t = Date.now();
    if (!now && t - this.lastStatusAt < 500) return;
    this.lastStatusAt = t;
    if (t - this.countsAt > 2000 || now) {
      this.counts = this.db.counts();
      this.countsAt = t;
    }
    this.emit(this.getStatus());
  }

  /** Removes folders that are excluded now but weren't when they were indexed. */
  private dropExcluded(): void {
    const rows = this.db.db.prepare('SELECT path, name FROM files WHERE is_dir=1').all() as { path: string; name: string }[];
    for (const r of rows) if (isExcluded(r.path, r.name, this.ex, true)) this.db.removeTree(r.path);
  }

  private enqueue(dir: string, force = false): void {
    const k = pathKey(dir);
    if (force) this.force.add(k);
    if (this.queued.has(k)) return;
    this.queued.add(k);
    this.queue.push(dir);
  }

  private start(): void {
    for (const f of this.cfg.folders) this.enqueue(f);
    void this.run();
  }

  private async run(): Promise<void> {
    if (this.running) return;
    this.running = true;
    const gen = this.generation;
    let commitAt = Date.now();
    let restAt = Date.now();
    this.message = null;
    this.status(true);
    try {
      this.db.begin();
      while (this.queue.length && gen === this.generation) {
        if (this.paused) {
          this.db.commit();
          await new Promise<void>((r) => this.resumeWaiters.push(r));
          if (gen !== this.generation) break;
          this.db.begin();
        }
        const dir = this.queue.shift()!;
        this.queued.delete(pathKey(dir));
        this.current = dir;
        try {
          await this.readDir(dir);
        } catch (err) {
          this.log('warn', `index: could not read ${dir}: ${String(err)}`);
        }
        const t = Date.now();
        if (t - commitAt > 300) {
          this.db.commit();
          this.db.begin();
          commitAt = t;
        }
        // stay in the background: a short rest after every ~40 ms of work
        if (t - restAt > 40) {
          await sleep(4);
          restAt = Date.now();
        }
        this.status();
      }
      this.db.commit();
      if (gen === this.generation && !this.queue.length) {
        this.db.setMeta('lastScanAt', new Date().toISOString());
        this.ensureWatchers();
      }
    } catch (err) {
      this.message = `Search index problem: ${String(err)}`;
      this.log('error', `index pass failed: ${String(err)}`);
      try {
        this.db.commit();
      } catch {
        /* nothing to commit */
      }
    } finally {
      this.running = false;
      this.current = null;
      this.status(true);
    }
    if (this.queue.length && gen === this.generation) void this.run();
  }

  private isRoot(dir: string): boolean {
    const k = folderKey(dir);
    return this.cfg.folders.some((f) => folderKey(f) === k);
  }

  private async readDir(dir: string): Promise<void> {
    let st;
    try {
      st = await fs.stat(dir);
    } catch {
      this.db.removeTree(dir);
      if (this.isRoot(dir)) this.message = `Can't reach ${dir} right now.`;
      return;
    }
    if (!st.isDirectory()) return;
    const mtime = Math.floor(st.mtimeMs);
    const key = pathKey(dir);
    let row = this.db.row(dir);
    if (!row || row.mtime !== mtime) {
      this.db.upsert({ path: dir, name: nameOf(dir), isDir: true, size: null, mtime });
      row = this.db.row(dir);
    }
    const forced = this.force.delete(key);
    if (row && row.scanned !== null && row.scanned === mtime && !forced) {
      // unchanged since the last listing: just walk into its subfolders
      for (const c of this.db.children(dir)) {
        if (!c.is_dir) continue;
        if (isExcluded(c.path, c.name, this.ex, true)) this.db.removeTree(c.path);
        else this.enqueue(c.path);
      }
      return;
    }

    const dirents = await fs.readdir(dir, { withFileTypes: true });
    const existing = new Map(this.db.children(dir).map((c) => [c.key, c]));
    const entries: ScannedEntry[] = [];
    for (let i = 0; i < dirents.length; i += 32) {
      await Promise.all(
        dirents.slice(i, i + 32).map(async (d) => {
          if (d.isSymbolicLink()) return; // junctions and links: their target is indexed where it really lives
          const isDir = d.isDirectory();
          if (!isDir && !d.isFile()) return;
          const p = join(dir, d.name);
          if (isExcluded(p, d.name, this.ex, isDir)) return;
          try {
            const s = await fs.stat(p);
            entries.push({ path: p, name: d.name, isDir, size: isDir ? null : s.size, mtime: Math.floor(s.mtimeMs) });
          } catch {
            /* vanished or locked: skip */
          }
        })
      );
    }
    const textWanted: { id: number; path: string; name: string }[] = [];
    const seen = new Set<string>();
    for (const e of entries) {
      const k = pathKey(e.path);
      seen.add(k);
      const old = existing.get(k);
      const changed = !old || old.size !== e.size || old.mtime !== e.mtime || !!old.is_dir !== e.isDir || old.path !== e.path;
      const id = changed ? this.db.upsert(e) : old.id;
      if (e.isDir) this.enqueue(e.path);
      else if (changed && this.cfg.fileText && e.size !== null && e.size <= TEXT_MAX_FILE && isTextLike(extOf(e.name))) {
        textWanted.push({ id, path: e.path, name: e.name });
      }
    }
    for (const [k, old] of existing) if (!seen.has(k)) this.db.removeTree(old.path);
    this.db.markScanned(dir, mtime);
    if (textWanted.length) await this.readTexts(dir, textWanted);
  }

  /** Reads the start of small text files for "search inside text files" — never online-only files. */
  private async readTexts(dir: string, files: { id: number; path: string; name: string }[]): Promise<void> {
    const attrs = await dirAttributes(dir);
    for (const f of files) {
      const a = attrs.get(f.name);
      if (a === undefined || isCloudAttr(a)) continue;
      try {
        const h = await fs.open(f.path, 'r');
        try {
          const buf = Buffer.alloc(TEXT_READ);
          const { bytesRead } = await h.read(buf, 0, TEXT_READ, 0);
          const slice = buf.subarray(0, bytesRead);
          if (slice.includes(0)) continue; // binary after all
          this.db.setText(f.id, slice.toString('utf8'));
        } finally {
          await h.close();
        }
      } catch {
        /* locked or gone */
      }
    }
  }

  // ---------- live changes ----------

  private resetWatchers(): void {
    for (const w of this.watchers.values()) w.close();
    this.watchers.clear();
  }

  private ensureWatchers(): void {
    for (const root of this.cfg.folders) {
      const k = folderKey(root);
      if (this.watchers.has(k)) continue;
      try {
        const w = watch(root, { recursive: true, persistent: false }, (_ev, name) => {
          if (typeof name === 'string' && name) this.changed(join(root, name));
        });
        w.on('error', (err) => {
          this.log('warn', `index: stopped watching ${root}: ${String(err)}`);
          w.close();
          this.watchers.delete(k);
          // try again later (e.g. a USB drive coming back)
          setTimeout(() => this.ensureWatchers(), 60_000);
        });
        this.watchers.set(k, w);
      } catch (err) {
        this.log('warn', `index: can't watch ${root}: ${String(err)}`);
      }
    }
  }

  /** True when any folder between the search root and the path is excluded. */
  private excludedPath(p: string): boolean {
    const root = this.cfg.folders.find((f) => caseKey(p).startsWith(folderKey(f)));
    if (!root) return true;
    const rest = p.slice(folderKey(root).length).split(sep());
    let cur = root.replace(/[\\/]+$/, '');
    for (let i = 0; i < rest.length; i++) {
      cur = `${cur}${sep()}${rest[i]}`;
      if (isExcluded(cur, rest[i]!, this.ex, i < rest.length - 1)) return true;
    }
    return false;
  }

  private changed(path: string): void {
    if (this.excludedPath(path)) return;
    this.pending.add(path);
    if (this.pendingTimer) clearTimeout(this.pendingTimer);
    this.pendingTimer = setTimeout(() => void this.applyChanges(), WATCH_DEBOUNCE_MS);
  }

  private async applyChanges(): Promise<void> {
    this.pendingTimer = null;
    const paths = [...this.pending];
    this.pending.clear();
    let touched = false;
    for (const p of paths) {
      try {
        const s = await fs.lstat(p);
        if (s.isSymbolicLink()) continue;
        const name = p.slice(p.lastIndexOf(sep()) + 1);
        if (isExcluded(p, name, this.ex, s.isDirectory())) continue;
        if (s.isDirectory()) {
          this.db.upsert({ path: p, name, isDir: true, size: null, mtime: Math.floor(s.mtimeMs) });
          this.enqueue(p, true);
        } else if (s.isFile()) {
          const id = this.db.upsert({ path: p, name, isDir: false, size: s.size, mtime: Math.floor(s.mtimeMs) });
          if (this.cfg.fileText && s.size <= TEXT_MAX_FILE && isTextLike(extOf(name))) {
            await this.readTexts(p.slice(0, p.lastIndexOf(sep())) || p, [{ id, path: p, name }]);
          }
        }
        touched = true;
      } catch {
        this.db.removeTree(p);
        touched = true;
      }
    }
    if (this.queue.length) void this.run();
    else if (touched) this.status(true);
  }
}

function extOf(name: string): string {
  const i = name.lastIndexOf('.');
  return i > 0 ? name.slice(i + 1).toLowerCase() : '';
}
