/**
 * Main-process side of search: starts the index process (at a lower CPU priority), keeps it fed with
 * board changes and settings, and answers the window's searches.
 */
import { utilityProcess, type UtilityProcess } from 'electron';
import { constants, setPriority } from 'node:os';
import indexerPath from './indexerProcess?modulePath';
import type { Board } from '@shared/model';
import type { Settings } from '@shared/settings';
import {
  boardCardTexts, buildExclusions, excludedAnywhere, isInside, passesFilters, scoreName, sortHits,
  type BoardHit, type CardHit, type FileHit, type FileQuery, type FileResults, type IndexStatus
} from '@shared/search';
import type { WorkspaceStore } from '../workspaceStore';
import { createLogger } from '../logger';
import { Everything } from './everything';
import type { FromIndexer, ToIndexer } from './protocol';

const log = createLogger('search');
const QUERY_TIMEOUT_MS = 8000;
const MAX_RESTARTS = 5;

type DistOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

interface Waiter {
  resolve(v: unknown): void;
  reject(e: Error): void;
  timer: ReturnType<typeof setTimeout>;
}

export interface SearchServiceOptions {
  dbFile: string;
  /** Mosaic's own folder: never indexed (it changes all the time). */
  appRoot: string;
  settings: () => Settings;
  workspace: () => WorkspaceStore;
  onStatus: (s: IndexStatus) => void;
}

export class SearchService {
  private child: UtilityProcess | null = null;
  private ready = false;
  private outbox: ToIndexer[] = [];
  private nextId = 1;
  private waiting = new Map<number, Waiter>();
  private restarts = 0;
  private stopping = false;
  private everythingOk = false;
  private current: IndexStatus = {
    state: 'starting', files: 0, folders: 0, current: null, queued: 0, lastScanAt: null, everything: false, message: null
  };
  readonly everything = new Everything();

  constructor(private readonly o: SearchServiceOptions) {}

  start(): void {
    this.stopping = false;
    this.spawn();
  }

  private spawn(): void {
    const child = utilityProcess.fork(indexerPath, [`--index-db=${this.o.dbFile}`], {
      serviceName: 'Mosaic search index',
      stdio: 'pipe'
    });
    this.child = child;
    this.ready = false;
    child.on('spawn', () => {
      try {
        if (child.pid) setPriority(child.pid, constants.priority.PRIORITY_BELOW_NORMAL);
      } catch (err) {
        log.warn('could not lower the search index priority', err);
      }
    });
    child.stdout?.on('data', (d: Buffer) => log.info(`index: ${d.toString().trim()}`));
    child.stderr?.on('data', (d: Buffer) => {
      const text = d.toString().trim();
      // Node prints a notice the first time its built-in SQLite is used; it isn't a problem
      if (text && !/ExperimentalWarning|--trace-warnings/.test(text)) log.warn(`index: ${text}`);
    });
    child.on('message', (m: FromIndexer) => this.onMessage(m));
    child.on('exit', (code) => {
      if (this.child === child) {
        this.child = null;
        this.ready = false;
      }
      for (const [id, w] of this.waiting) {
        clearTimeout(w.timer);
        w.reject(new Error('The search index stopped'));
        this.waiting.delete(id);
      }
      if (this.stopping) return;
      log.warn(`search index process ended (code ${code})`);
      if (this.restarts < MAX_RESTARTS) {
        this.restarts++;
        setTimeout(() => this.spawn(), 2000 * this.restarts);
      } else {
        this.setStatus({ ...this.current, state: 'error', message: 'Search stopped working. Restart Mosaic to try again.' });
      }
    });
  }

  private onMessage(m: FromIndexer): void {
    switch (m.t) {
      case 'ready':
        this.ready = true;
        this.configure();
        this.syncBoards();
        for (const msg of this.outbox.splice(0)) this.child?.postMessage(msg);
        break;
      case 'needBoards':
        void this.sendBoards(m.ids);
        break;
      case 'result':
      case 'error': {
        const w = this.waiting.get(m.id);
        if (!w) return;
        this.waiting.delete(m.id);
        clearTimeout(w.timer);
        if (m.t === 'result') w.resolve(m.data);
        else w.reject(new Error(m.message));
        break;
      }
      case 'status':
        this.setStatus({ ...m.status, everything: this.everythingOk });
        break;
      case 'log':
        log[m.level](m.message);
        break;
    }
  }

  private setStatus(s: IndexStatus): void {
    this.current = s;
    this.o.onStatus(s);
  }

  private post(m: ToIndexer): void {
    if (this.ready && this.child) this.child.postMessage(m);
    else if (m.t !== 'config' && m.t !== 'syncBoards') this.outbox.push(m);
  }

  private query<T>(m: DistOmit<Extract<ToIndexer, { t: 'query' }>, 'id' | 't'>): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id);
        reject(new Error('Search took too long'));
      }, QUERY_TIMEOUT_MS);
      this.waiting.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
      this.post({ ...m, t: 'query', id } as ToIndexer);
    });
  }

  /** Sends the current settings (call after they change). */
  configure(): void {
    this.postConfig();
    const want = this.o.settings().searchEverything;
    void (want ? this.everything.available() : Promise.resolve(false)).then((ok) => {
      if (ok === this.everythingOk) return;
      this.everythingOk = ok;
      this.postConfig();
    });
  }

  private postConfig(): void {
    const s = this.o.settings();
    this.post({
      t: 'config',
      workspaceId: this.o.workspace().workspace.id,
      everything: this.everythingOk,
      scan: { folders: s.searchFolders, exclusions: s.searchExclusions, alwaysSkip: [this.o.appRoot], fileText: s.searchFileText }
    });
  }

  syncBoards(): void {
    this.post({ t: 'syncBoards', boards: this.o.workspace().listBoards().map((b) => ({ id: b.id, updatedAt: b.updatedAt })) });
  }

  private async sendBoards(ids: string[]): Promise<void> {
    for (const id of ids) {
      try {
        this.boardSaved(await this.o.workspace().loadBoard(id));
      } catch (err) {
        log.warn('could not index board', id, err);
      }
    }
  }

  boardSaved(b: Board): void {
    this.post({ t: 'board', id: b.id, title: b.title, updatedAt: b.updatedAt, cards: boardCardTexts(b) });
  }

  boardRemoved(): void {
    this.syncBoards();
  }

  status(): IndexStatus {
    return this.current;
  }

  searchCards(text: string, limit = 50): Promise<CardHit[]> {
    return this.query({ kind: 'cards', text, limit });
  }

  searchBoards(text: string, limit = 20): Promise<BoardHit[]> {
    return this.query({ kind: 'boards', text, limit });
  }

  async searchFiles(q: FileQuery): Promise<FileResults> {
    const t0 = Date.now();
    const s = this.o.settings();
    if (s.searchEverything && q.text.trim() && (await this.everything.available())) {
      const raw = await this.everything.search(q.text);
      if (raw) {
        const ex = buildExclusions(s.searchExclusions, [this.o.appRoot]);
        const folders = s.searchFolders;
        const hits: FileHit[] = [];
        for (const r of raw) {
          if (folders.length && !folders.some((f) => isInside(r.path, f))) continue;
          if (excludedAnywhere(r.path, ex, r.kind === 'folder')) continue;
          const hit = { ...r, score: scoreName(q.text, r.name) };
          if (hit.score > 0 && passesFilters(hit, q)) hits.push(hit);
        }
        return { hits: sortHits(hits, q.sort).slice(0, q.limit ?? 100), source: 'everything', tookMs: Date.now() - t0 };
      }
    }
    if (!s.searchFolders.length) return { hits: [], source: 'none', tookMs: 0 };
    const hits = await this.query<FileHit[]>({ kind: 'files', query: q, withText: s.searchFileText });
    return { hits, source: 'index', tookMs: Date.now() - t0 };
  }

  pause(): void {
    this.post({ t: 'pause' });
  }

  resume(): void {
    this.post({ t: 'resume' });
  }

  rescan(full: boolean): void {
    this.post({ t: 'rescan', full });
  }

  stop(): void {
    this.stopping = true;
    const child = this.child;
    if (!child) return;
    try {
      child.postMessage({ t: 'stop' } satisfies ToIndexer);
    } catch {
      /* already gone */
    }
    setTimeout(() => child.kill(), 1500).unref();
  }
}
