/**
 * Keeps the cross-board facts (due dates, backlinks, progress) up to date: reads every board once at
 * start, then each board again when it's saved. Tells the windows when something changed.
 */
import type { Board } from '@shared/model';
import { boardFacts, buildSnapshot, type BoardFacts, type IndexSnapshot } from '@shared/boardIndex';
import type { WorkspaceStore } from './workspaceStore';
import { createLogger } from './logger';

const log = createLogger('board-index');

export class BoardIndexService {
  private facts = new Map<string, BoardFacts>();
  private snap: IndexSnapshot | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private ready: Promise<void> = Promise.resolve();
  private listeners = new Set<() => void>();

  constructor(private readonly workspace: () => WorkspaceStore) {}

  /** Reads every board (in the background; the app works meanwhile). */
  start(): Promise<void> {
    this.ready = (async () => {
      const t0 = Date.now();
      const ws = this.workspace();
      this.facts.clear();
      for (const s of ws.listBoards()) {
        try {
          this.facts.set(s.id, boardFacts(await ws.loadBoard(s.id)));
        } catch (err) {
          log.warn(`couldn't read board ${s.id}`, err);
        }
      }
      this.snap = null;
      log.info(`read ${this.facts.size} boards in ${Date.now() - t0} ms`);
      this.changed();
    })();
    return this.ready;
  }

  whenReady(): Promise<void> {
    return this.ready;
  }

  boardSaved(board: Board): void {
    this.facts.set(board.id, boardFacts(board));
    this.snap = null;
    this.changed();
  }

  boardRemoved(id: string): void {
    if (this.facts.delete(id)) {
      this.snap = null;
      this.changed();
    }
  }

  snapshot(): IndexSnapshot {
    // board titles can change without the board itself being saved (rename): keep them current
    const titles = new Map(this.workspace().listBoards().map((b) => [b.id, b.title]));
    if (!this.snap) {
      for (const f of this.facts.values()) {
        const t = titles.get(f.id);
        if (t !== undefined && t !== f.title) {
          f.title = t;
          for (const d of f.dues) d.boardTitle = t;
          for (const l of f.links) l.fromBoardTitle = t;
        }
      }
      this.snap = buildSnapshot([...this.facts.values()].filter((f) => titles.has(f.id)));
    }
    return this.snap;
  }

  /** Called (at most every 300 ms) after something changed. */
  onChange(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private changed(): void {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      for (const l of this.listeners) l();
    }, 300);
  }
}
