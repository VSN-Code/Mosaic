import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { newId, isSafeId } from '@shared/ids';
import {
  BOARD_SCHEMA_VERSION, WORKSPACE_SCHEMA_VERSION, nowIso,
  type Board, type BoardElement, type BoardSummary, type Workspace
} from '@shared/model';
import type { TrashEntry, TrashEntrySummary } from '@shared/api';
import { migrateBoard, migrateWorkspace } from '@shared/schema/documents';
import { cleanupTempFiles, readJsonWithRecovery, writeJsonAtomic } from './fsutil';
import { createLogger } from './logger';

const log = createLogger('workspace');

/** Workspace names become folder names: keep them Windows-safe. */
export function sanitizeWorkspaceName(name: string): string {
  const cleaned = [...name]
    .filter((ch) => ch.charCodeAt(0) >= 32 && !'<>:"/\\|?*'.includes(ch))
    .join('')
    .replace(/[. ]+$/g, '')
    .trim();
  const reserved = /^(con|prn|aux|nul|com\d|lpt\d)$/i;
  if (!cleaned || reserved.test(cleaned)) return 'Workspace';
  return cleaned.slice(0, 80);
}

export function newBoard(title: string, parentId: string | null, id = newId()): Board {
  const t = nowIso();
  return {
    schemaVersion: BOARD_SCHEMA_VERSION,
    id, title, icon: null, cover: null, background: null, parentId,
    createdAt: t, updatedAt: t, elements: {}
  };
}

export class WorkspaceStore {
  workspace!: Workspace;
  private summaries = new Map<string, BoardSummary>();
  /** Told about every saved / removed board (keeps the search index current). */
  onBoardSaved: ((board: Board) => void) | null = null;
  onBoardRemoved: ((id: string) => void) | null = null;

  private constructor(readonly dir: string) {}

  get boardsDir(): string { return join(this.dir, 'boards'); }
  get assetsDir(): string { return join(this.dir, 'assets'); }
  get trashDir(): string { return join(this.dir, 'trash'); }
  get trashItemsDir(): string { return join(this.dir, 'trash', 'items'); }
  private boardFile(id: string): string {
    if (!isSafeId(id)) throw new Error(`Invalid board id: ${String(id)}`);
    return join(this.boardsDir, `${id}.json`);
  }

  /** Opens a workspace folder, creating it (with a Home board) if it doesn't exist yet. */
  static async open(dir: string, name: string): Promise<WorkspaceStore> {
    const store = new WorkspaceStore(dir);
    await fs.mkdir(store.boardsDir, { recursive: true });
    await fs.mkdir(store.assetsDir, { recursive: true });
    await fs.mkdir(store.trashItemsDir, { recursive: true });
    await cleanupTempFiles(store.boardsDir);
    await cleanupTempFiles(dir);

    const wsFile = join(dir, 'workspace.json');
    const res = await readJsonWithRecovery(wsFile);
    if (res.ok) {
      const { doc, migrated } = migrateWorkspace(res.value);
      store.workspace = doc;
      if (migrated || res.fromBackup) await store.saveWorkspace();
    } else {
      if (!res.missing) log.error('workspace.json unreadable and no backup', res.error);
      const t = nowIso();
      const home = newBoard('Home', null);
      store.workspace = {
        schemaVersion: WORKSPACE_SCHEMA_VERSION, id: newId(), name,
        homeBoardId: home.id, createdAt: t, updatedAt: t
      };
      await store.saveBoard(home);
      await store.saveWorkspace();
      log.info('created workspace', name, dir);
    }
    await store.scanBoards();
    if (!store.summaries.has(store.workspace.homeBoardId)) {
      log.warn('home board missing; recreating');
      const home = newBoard('Home', null, store.workspace.homeBoardId);
      await store.saveBoard(home);
    }
    return store;
  }

  /** Reads workspace.json and the boards folder again (after a restore). */
  async reload(): Promise<void> {
    const res = await readJsonWithRecovery(join(this.dir, 'workspace.json'));
    if (!res.ok) throw new Error('workspace.json could not be read');
    this.workspace = migrateWorkspace(res.value).doc;
    await this.scanBoards();
    if (!this.summaries.has(this.workspace.homeBoardId)) await this.saveBoard(newBoard('Home', null, this.workspace.homeBoardId));
  }

  async saveWorkspace(): Promise<void> {
    this.workspace.updatedAt = nowIso();
    await writeJsonAtomic(join(this.dir, 'workspace.json'), this.workspace);
  }

  private async scanBoards(): Promise<void> {
    this.summaries.clear();
    const files = (await fs.readdir(this.boardsDir)).filter((f) => f.endsWith('.json'));
    for (const f of files) {
      const id = f.slice(0, -5);
      if (!isSafeId(id)) continue;
      try {
        const b = await this.loadBoard(id);
        this.summaries.set(id, summarize(b));
      } catch (err) {
        log.error('could not read board', f, err);
      }
    }
  }

  listBoards(): BoardSummary[] {
    return [...this.summaries.values()];
  }

  async loadBoard(id: string): Promise<Board> {
    const res = await readJsonWithRecovery(this.boardFile(id));
    if (!res.ok) throw new Error(res.missing ? `Board ${id} not found` : `Board ${id} is unreadable: ${res.error}`);
    if (res.fromBackup) log.warn('board was damaged; loaded backup', id);
    const { doc, migrated } = migrateBoard(res.value);
    if (doc.id !== id) doc.id = id;
    if (migrated) await writeJsonAtomic(this.boardFile(id), doc);
    return doc;
  }

  async saveBoard(board: Board): Promise<BoardSummary> {
    await writeJsonAtomic(this.boardFile(board.id), board);
    const s = summarize(board);
    this.summaries.set(board.id, s);
    this.onBoardSaved?.(board);
    return s;
  }

  async createBoard(title: string, parentId: string | null): Promise<Board> {
    const b = newBoard(title, parentId);
    await this.saveBoard(b);
    return b;
  }

  async renameBoard(id: string, title: string): Promise<BoardSummary> {
    const b = await this.loadBoard(id);
    b.title = title;
    b.updatedAt = nowIso();
    return this.saveBoard(b);
  }

  // ---------- app trash (restorable; auto-emptied after N days) ----------

  async trashElements(boardId: string, elements: BoardElement[]): Promise<TrashEntrySummary> {
    const deletedAt = nowIso();
    const id = `${deletedAt.replace(/[:.]/g, '-')}-${newId(6)}`;
    const entry: TrashEntry = {
      schemaVersion: 1, id, kind: 'elements', boardId,
      boardTitle: this.summaries.get(boardId)?.title ?? '', deletedAt, elements
    };
    await writeJsonAtomic(join(this.trashItemsDir, `${id}.json`), entry);
    return toTrashSummary(entry);
  }

  async listTrash(): Promise<TrashEntrySummary[]> {
    const files = (await fs.readdir(this.trashItemsDir)).filter((f) => f.endsWith('.json'));
    const out: TrashEntrySummary[] = [];
    for (const f of files) {
      const r = await readJsonWithRecovery(join(this.trashItemsDir, f));
      if (r.ok) out.push(toTrashSummary(r.value as TrashEntry));
    }
    return out.sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
  }

  /** Takes an entry out of the trash (for restoring). */
  async takeTrashEntry(id: string): Promise<TrashEntry> {
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(id)) throw new Error('Invalid trash id');
    const file = join(this.trashItemsDir, `${id}.json`);
    const r = await readJsonWithRecovery(file);
    if (!r.ok) throw new Error('That item is no longer in the trash');
    await fs.rm(file, { force: true });
    await fs.rm(`${file}.bak`, { force: true });
    return r.value as TrashEntry;
  }

  /** Adds elements to a board that is not open in the window (e.g. restoring from trash). */
  async addElementsToBoard(boardId: string, elements: BoardElement[]): Promise<void> {
    const b = await this.loadBoard(boardId);
    for (const e of elements) b.elements[e.id] = e;
    b.updatedAt = nowIso();
    await this.saveBoard(b);
  }

  /** App-internal trash entries older than `days` are removed (auto-emptied after 30 days). */
  async purgeTrash(days: number): Promise<number> {
    const cutoff = Date.now() - days * 86_400_000;
    let n = 0;
    for (const dir of [this.trashItemsDir, this.trashDir]) {
      for (const f of await fs.readdir(dir)) {
        const p = join(dir, f);
        try {
          const st = await fs.stat(p);
          if (st.isFile() && st.mtimeMs < cutoff) {
            await fs.rm(p, { force: true });
            n++;
          }
        } catch {
          // ignore
        }
      }
    }
    return n;
  }

  /** Moves a board file into the app-internal trash (never deleted outright). */
  async trashBoard(id: string): Promise<void> {
    if (id === this.workspace.homeBoardId) throw new Error('The Home board cannot be moved to the trash');
    const src = this.boardFile(id);
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    await fs.rename(src, join(this.trashDir, `board-${id}-${stamp}.json`));
    this.summaries.delete(id);
    this.onBoardRemoved?.(id);
  }
}

function toTrashSummary(e: TrashEntry): TrashEntrySummary {
  return {
    id: e.id, kind: e.kind, boardId: e.boardId, boardTitle: e.boardTitle, deletedAt: e.deletedAt,
    count: e.elements.length, preview: e.elements.map(previewText).filter(Boolean).slice(0, 3).join(' · ').slice(0, 140)
  };
}

function previewText(e: BoardElement): string {
  const c = e.content as Record<string, unknown>;
  const raw = typeof c.html === 'string' ? c.html : typeof c.title === 'string' ? c.title : typeof c.text === 'string' ? c.text : e.type;
  return raw.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim() || e.type;
}

function summarize(b: Board): BoardSummary {
  return { id: b.id, title: b.title, icon: b.icon, parentId: b.parentId, updatedAt: b.updatedAt };
}
