/**
 * Read-only look at the user's files and folders: details, folder listings, folder sizes and live updates.
 * Nothing here opens file contents, so cloud-only files are never downloaded.
 */
import { caseKey } from '@shared/osPath';
import { BrowserWindow, shell, type WebContents } from 'electron';
import { promises as fs, statSync, watch, type Dirent, type FSWatcher } from 'node:fs';
import { join } from 'node:path';
import type { FileInfo, FolderEntry, FolderListing, FolderSummary } from '@shared/api';
import type { SmartFilter } from '@shared/model';
import { baseName, extOf, matchesPattern, normPath } from '@shared/pathRoots';
import { fileCategory } from '@shared/fileTypes';
import { dirAttributes, isCloudAttr } from './cloud';
import { createLogger } from './logger';

const log = createLogger('files');

const HIDDEN = 0x2;
const SYSTEM = 0x4;
const JUNK = new Set(['desktop.ini', 'thumbs.db', '.ds_store']);

export { isAbsolutePath } from '@shared/osPath';

/**
 * Stats a path. Electron opens an .asar file (another Electron app's program files) as an archive when it is
 * stat'ed, and keeps it open, which stops that app from updating; here it is looked at as a plain file.
 */
const ASAR = /\.asar$/i;

export async function statPath(path: string): Promise<import('node:fs').Stats> {
  if (!ASAR.test(path)) return fs.stat(path);
  const before = process.noAsar;
  process.noAsar = true; // synchronous call below, so nothing else runs while this is switched
  try {
    return statSync(path);
  } finally {
    process.noAsar = before;
  }
}

export async function fileInfo(path: string): Promise<FileInfo> {
  const p = normPath(path);
  const name = baseName(p);
  try {
    const st = await statPath(p);
    const kind = st.isDirectory() ? 'folder' : 'file';
    let cloud = false;
    if (kind === 'file' && process.platform === 'win32') {
      const attrs = await dirAttributes(join(p, '..'));
      cloud = isCloudAttr(attrs.get(name.toLowerCase()));
    }
    return {
      path: p, name, ext: kind === 'file' ? extOf(name) : '', kind, size: kind === 'file' ? st.size : null,
      mtime: st.mtime.toISOString(), created: st.birthtime.toISOString(), cloud
    };
  } catch {
    return { path: p, name, ext: extOf(name), kind: 'missing', size: null, mtime: null, cloud: false };
  }
}

/** The target of a Windows shortcut (.lnk), or null when it can't be read. */
export function shortcutTarget(path: string): string | null {
  if (process.platform !== 'win32' || extOf(path) !== 'lnk') return null;
  try {
    const t = shell.readShortcutLink(path).target;
    return t ? normPath(t) : null;
  } catch {
    return null;
  }
}

function sortEntries(entries: FolderEntry[], sort: SmartFilter['sort']): void {
  const byName = (a: FolderEntry, b: FolderEntry) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
  const time = (e: FolderEntry) => (e.mtime ? Date.parse(e.mtime) : 0);
  entries.sort((a, b) => {
    if (sort === 'name' && a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1;
    if (sort === 'newest') return time(b) - time(a) || byName(a, b);
    if (sort === 'oldest') return time(a) - time(b) || byName(a, b);
    if (sort === 'largest') return (b.size ?? -1) - (a.size ?? -1) || byName(a, b);
    return byName(a, b);
  });
}

async function readEntries(dir: string): Promise<{ dirents: Dirent[]; attrs: Map<string, number> }> {
  const [dirents, attrs] = await Promise.all([fs.readdir(dir, { withFileTypes: true }), dirAttributes(dir)]);
  return {
    dirents: dirents.filter((d) => {
      if (JUNK.has(d.name.toLowerCase())) return false;
      const a = attrs.get(d.name.toLowerCase()) ?? 0;
      return (a & (HIDDEN | SYSTEM)) === 0;
    }),
    attrs
  };
}

async function toEntry(dir: string, d: Dirent, attrs: Map<string, number>): Promise<FolderEntry | null> {
  if (d.isSymbolicLink()) return null; // junctions and links can loop; leave them out
  const path = join(dir, d.name);
  const folder = d.isDirectory() && !ASAR.test(d.name);
  try {
    const st = await statPath(path);
    return {
      name: d.name,
      path,
      kind: folder ? 'folder' : 'file',
      ext: folder ? '' : extOf(d.name),
      size: folder ? null : st.size,
      mtime: st.mtime.toISOString(),
      cloud: !folder && isCloudAttr(attrs.get(d.name.toLowerCase()))
    };
  } catch {
    return null;
  }
}

const MAX_LIST = 5000;

/** What's inside a folder. With a smart filter: only matching files, optionally from subfolders too. */
export async function listFolder(dir: string, filter: SmartFilter | null, limit = 500): Promise<FolderListing> {
  const root = normPath(dir);
  const cap = Math.min(Math.max(1, filter?.limit ?? limit), MAX_LIST);
  const out: FolderEntry[] = [];
  let total = 0;
  let truncated = false;
  const started = Date.now();
  const queue = [root];
  while (queue.length) {
    const cur = queue.shift()!;
    let listed: Awaited<ReturnType<typeof readEntries>>;
    try {
      listed = await readEntries(cur);
    } catch (err) {
      if (cur === root) throw err;
      continue;
    }
    const entries = await Promise.all(listed.dirents.map((d) => toEntry(cur, d, listed.attrs)));
    for (const e of entries) {
      if (!e) continue;
      if (filter) {
        if (e.kind === 'folder') {
          if (filter.recursive) queue.push(e.path);
          continue;
        }
        if (!matchesPattern(e.name, filter.pattern)) continue;
      }
      total++;
      if (out.length < MAX_LIST) out.push(e);
    }
    if (!filter?.recursive) break;
    if (out.length >= MAX_LIST || Date.now() - started > 15_000) {
      truncated = queue.length > 0;
      break;
    }
  }
  sortEntries(out, filter?.sort ?? 'name');
  return { path: root, entries: out.slice(0, cap), total, truncated: truncated || total > cap };
}

// ---------- folder look: a few pictures from inside ----------

const PEEK_KINDS = ['image', 'video', 'blend', 'pdf', 'project', 'model3d'];

/**
 * Up to `count` files worth showing on a folder's cover, best-looking kinds first,
 * looking a few levels down when the folder itself only holds subfolders. Small and time-limited.
 */
export async function peekFolder(dir: string, count = 4): Promise<FolderEntry[]> {
  const found: FolderEntry[] = [];
  let level = [normPath(dir)];
  let seen = 0;
  const started = Date.now();
  for (let depth = 0; depth < 4 && level.length && found.length < count; depth++) {
    const next: string[] = [];
    for (const d of level) {
      if (seen > 3000 || Date.now() - started > 4000) break;
      let dirents: Dirent[];
      try {
        dirents = (await fs.readdir(d, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
      } catch {
        continue;
      }
      seen += dirents.length;
      const files = dirents.filter((x) => x.isFile() && PEEK_KINDS.includes(fileCategory(extOf(x.name))) && !JUNK.has(x.name.toLowerCase()));
      files.sort((a, b) => PEEK_KINDS.indexOf(fileCategory(extOf(a.name))) - PEEK_KINDS.indexOf(fileCategory(extOf(b.name))));
      if (files.length) {
        const attrs = await dirAttributes(d);
        for (const f of files) {
          if (found.length >= count) break;
          const e = await toEntry(d, f, attrs);
          if (e && !e.cloud) found.push(e);
        }
      }
      if (found.length >= count) break;
      for (const x of dirents) if (x.isDirectory() && !x.isSymbolicLink() && !x.name.startsWith('.') && !x.name.startsWith('$')) next.push(join(d, x.name));
    }
    level = next.slice(0, 40);
  }
  return found;
}

// ---------- folder size (background walk) ----------

const summaries = new Map<string, { at: number; value: FolderSummary }>();
const summaryRuns = new Map<string, Promise<FolderSummary>>();
const SUMMARY_TTL = 60_000;

async function walkSummary(root: string): Promise<FolderSummary> {
  const res: FolderSummary = { path: root, files: 0, folders: 0, bytes: 0, partial: false, computedAt: '' };
  const started = Date.now();
  const stack = [root];
  let seen = 0;
  while (stack.length) {
    if (Date.now() - started > 30_000 || seen > 300_000) {
      res.partial = true;
      break;
    }
    const dir = stack.pop()!;
    let dirents: Dirent[];
    try {
      dirents = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    const files: string[] = [];
    for (const d of dirents) {
      seen++;
      if (d.isSymbolicLink()) continue;
      if (d.isDirectory()) {
        res.folders++;
        stack.push(join(dir, d.name));
      } else if (d.isFile()) {
        res.files++;
        files.push(join(dir, d.name));
      }
    }
    // stat in small batches; sizes of cloud-only files are read without downloading them
    for (let i = 0; i < files.length; i += 64) {
      const sizes = await Promise.all(files.slice(i, i + 64).map((f) => statPath(f).then((s) => s.size, () => 0)));
      for (const s of sizes) res.bytes += s;
    }
  }
  res.computedAt = new Date().toISOString();
  return res;
}

export function folderSummary(dir: string, fresh = false): Promise<FolderSummary> {
  const key = caseKey(normPath(dir));
  const hit = summaries.get(key);
  if (!fresh && hit && Date.now() - hit.at < SUMMARY_TTL) return Promise.resolve(hit.value);
  const running = summaryRuns.get(key);
  if (running) return running;
  const p = walkSummary(normPath(dir))
    .then((value) => {
      summaries.set(key, { at: Date.now(), value });
      if (summaries.size > 1000) summaries.delete(summaries.keys().next().value as string);
      return value;
    })
    .finally(() => summaryRuns.delete(key));
  summaryRuns.set(key, p);
  return p;
}

// ---------- live updates ----------

interface Watch {
  watcher: FSWatcher;
  subscribers: Set<number>;
  timer: NodeJS.Timeout | null;
}

/** Watches folders that are shown on a board and tells the window (debounced) when they change. */
export class FolderWatchers {
  private watches = new Map<string, Watch>();

  constructor(private readonly channel: string) {}

  watch(sender: WebContents, dir: string): void {
    const key = caseKey(normPath(dir));
    const existing = this.watches.get(key);
    if (existing) {
      existing.subscribers.add(sender.id);
      return;
    }
    let watcher: FSWatcher;
    try {
      watcher = watch(normPath(dir), { persistent: false }, () => this.changed(key, normPath(dir)));
    } catch (err) {
      log.warn(`cannot watch ${dir}`, err);
      return;
    }
    watcher.on('error', () => this.drop(key));
    this.watches.set(key, { watcher, subscribers: new Set([sender.id]), timer: null });
    sender.once('destroyed', () => this.unwatchAll(sender.id));
  }

  unwatch(sender: WebContents, dir: string): void {
    const key = caseKey(normPath(dir));
    const w = this.watches.get(key);
    if (!w) return;
    w.subscribers.delete(sender.id);
    if (!w.subscribers.size) this.drop(key);
  }

  private unwatchAll(senderId: number): void {
    for (const [key, w] of this.watches) {
      w.subscribers.delete(senderId);
      if (!w.subscribers.size) this.drop(key);
    }
  }

  private changed(key: string, dir: string): void {
    const w = this.watches.get(key);
    if (!w) return;
    if (w.timer) clearTimeout(w.timer);
    w.timer = setTimeout(() => {
      w.timer = null;
      summaries.delete(key);
      for (const win of BrowserWindow.getAllWindows()) {
        if (w.subscribers.has(win.webContents.id)) win.webContents.send(this.channel, dir);
      }
    }, 500);
  }

  private drop(key: string): void {
    const w = this.watches.get(key);
    if (!w) return;
    if (w.timer) clearTimeout(w.timer);
    w.watcher.close();
    this.watches.delete(key);
  }

  closeAll(): void {
    for (const key of [...this.watches.keys()]) this.drop(key);
  }
}
