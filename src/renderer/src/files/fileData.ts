/**
 * Live facts about files on disk (exists? size? thumbnail? folder contents?), cached in the window.
 * These are never stored in the board, so looking at a board never creates undo steps.
 */
import { useEffect, useSyncExternalStore } from 'react';
import type { FileInfo, FolderEntry, FolderListing, FolderSummary } from '@shared/api';
import type { SmartFilter } from '@shared/model';
import { caseKey, sep } from '@shared/osPath';
import { dirName, normPath } from '@shared/pathRoots';

type Entry<T> = { value: T | undefined; at: number; loading: boolean; error: boolean };

/** A small keyed cache that React components can subscribe to. */
class Cache<T> {
  private map = new Map<string, Entry<T>>();
  private subs = new Set<() => void>();
  private version = 0;
  constructor(private readonly load: (key: string) => Promise<T>, private readonly ttl: number) {}

  subscribe = (cb: () => void) => {
    this.subs.add(cb);
    return () => this.subs.delete(cb);
  };
  getVersion = () => this.version;
  private emit() {
    this.version++;
    for (const s of this.subs) s();
  }

  peek(key: string): Entry<T> | undefined {
    return this.map.get(key);
  }

  /** Returns what we have and starts loading when it is missing or old. */
  read(key: string): Entry<T> {
    let e = this.map.get(key);
    if (!e) {
      e = { value: undefined, at: 0, loading: false, error: false };
      this.map.set(key, e);
    }
    if (!e.loading && Date.now() - e.at > this.ttl) this.fetch(key, e);
    return e;
  }

  private fetch(key: string, e: Entry<T>) {
    e.loading = true;
    this.load(key)
      .then((v) => this.map.set(key, { value: v, at: Date.now(), loading: false, error: false }))
      .catch(() => this.map.set(key, { value: e.value, at: Date.now(), loading: false, error: true }))
      .finally(() => this.emit());
  }

  invalidate(pred: (key: string) => boolean) {
    let changed = false;
    for (const [k, e] of this.map) {
      if (pred(k) && !e.loading) {
        e.at = 0;
        changed = true;
      }
    }
    if (changed) this.emit();
  }

  set(key: string, value: T) {
    this.map.set(key, { value, at: Date.now(), loading: false, error: false });
    this.emit();
  }
}

function useCache<T>(cache: Cache<T>, key: string | null): Entry<T> | null {
  useSyncExternalStore(cache.subscribe, cache.getVersion);
  return key ? cache.read(key) : null;
}

// ---------- file details (batched) ----------
let pending: { path: string; resolve(v: FileInfo): void; reject(e: unknown): void }[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
function infoBatched(path: string): Promise<FileInfo> {
  return new Promise((resolve, reject) => {
    pending.push({ path, resolve, reject });
    timer ??= setTimeout(() => {
      const batch = pending;
      pending = [];
      timer = null;
      for (let i = 0; i < batch.length; i += 400) {
        const part = batch.slice(i, i + 400);
        window.mosaic.files
          .info(part.map((p) => p.path))
          .then((res) => part.forEach((p, j) => p.resolve(res[j]!)))
          .catch((err: unknown) => part.forEach((p) => p.reject(err)));
      }
    }, 30);
  });
}

const keyOf = (p: string) => caseKey(normPath(p));

export const infoCache = new Cache<FileInfo>((k) => infoBatched(k), 30_000);
export const thumbCache = new Cache<string | null>((k) => window.mosaic.thumbs.get(k), 5 * 60_000);
const peekCache = new Cache<FolderEntry[]>((k) => window.mosaic.files.peek(k), 5 * 60_000);
export const useFolderPeek = (path: string | null) => useCache(peekCache, path ? keyOf(path) : null);
const summaryCache = new Cache<FolderSummary>((k) => window.mosaic.files.summary(k), 5 * 60_000);
const listingCache = new Cache<FolderListing>((k) => {
  const [dir, filter] = k.split('\n');
  return window.mosaic.files.list(dir!, filter ? (JSON.parse(filter) as SmartFilter) : null);
}, 60_000);

export const useFileInfo = (path: string | null) => useCache(infoCache, path ? keyOf(path) : null);
export const useThumb = (path: string | null) => useCache(thumbCache, path ? keyOf(path) : null);
export const useFolderSummary = (path: string | null) => useCache(summaryCache, path ? keyOf(path) : null);
export const useFolderListing = (path: string | null, filter: SmartFilter | null) =>
  useCache(listingCache, path ? `${keyOf(path)}\n${filter ? JSON.stringify(filter) : ''}` : null);

/** Re-reads everything we know about a path (after a rename, relink, etc.). */
export function refreshPath(path: string): void {
  const k = keyOf(path);
  const parent = keyOf(dirName(path));
  infoCache.invalidate((x) => x === k);
  thumbCache.invalidate((x) => x === k);
  summaryCache.invalidate((x) => x === k || x === parent);
  listingCache.invalidate((x) => x.startsWith(`${k}\n`) || x.startsWith(`${parent}\n`));
  peekCache.invalidate((x) => x === k || x === parent);
}

export function setThumb(path: string, name: string | null): void {
  thumbCache.set(keyOf(path), name);
}

// ---------- live folder updates ----------
let listening = false;
function listen() {
  if (listening) return;
  listening = true;
  window.mosaic.files.onFolderChanged((dir) => {
    const k = keyOf(dir);
    const inside = (x: string) => x.startsWith(`${k}${sep()}`) && !x.slice(k.length + 1).includes(sep());
    infoCache.invalidate(inside);
    thumbCache.invalidate(inside);
    summaryCache.invalidate((x) => x === k || k.startsWith(`${x}${sep()}`));
    listingCache.invalidate((x) => x.startsWith(`${k}\n`));
    peekCache.invalidate((x) => x === k);
  });
}

/** When the user comes back to Mosaic, files may have changed in the meantime: check again. */
export function installFileRefresh(): void {
  window.addEventListener('focus', () => {
    infoCache.invalidate(() => true);
    thumbCache.invalidate(() => true);
  });
}

const watchCounts = new Map<string, number>();
/** Keeps a folder watched while a card showing it is on screen. */
export function useFolderWatch(path: string | null): void {
  useEffect(() => {
    if (!path) return;
    listen();
    const k = keyOf(path);
    const n = watchCounts.get(k) ?? 0;
    watchCounts.set(k, n + 1);
    if (n === 0) window.mosaic.files.watch(path);
    return () => {
      const left = (watchCounts.get(k) ?? 1) - 1;
      if (left <= 0) {
        watchCounts.delete(k);
        window.mosaic.files.unwatch(path);
      } else watchCounts.set(k, left);
    };
  }, [path]);
}
