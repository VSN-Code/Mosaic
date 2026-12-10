/**
 * The phone's boards, trash and version history: the same rules as the PC's workspace folder
 * (src/main/workspaceStore.ts, versions.ts), written through PhoneStorage instead of Node's fs.
 */
import { newId, isSafeId } from '@shared/ids';
import { BOARD_SCHEMA_VERSION, WORKSPACE_SCHEMA_VERSION, nowIso, type Board, type BoardElement, type BoardSummary, type Workspace } from '@shared/model';
import type { TrashEntry, TrashEntrySummary, VersionInfo } from '@shared/api';
import { migrateBoard, migrateWorkspace } from '@shared/schema/documents';
import { boardFacts, buildSnapshot, type BoardFacts, type IndexSnapshot } from '@shared/boardIndex';
import { boardCardTexts, HIT_END, HIT_START, queryWords, scoreLabel, type BoardHit, type CardHit, type CardText } from '@shared/search';
import type { PhoneStorage } from './storage';

export type ReadJson = { ok: true; value: unknown; fromBackup: boolean } | { ok: false; missing: boolean };

/** Reads JSON; a damaged or missing file falls back to its .bak copy. */
export async function readJson(st: PhoneStorage, path: string): Promise<ReadJson> {
  const tryRead = async (p: string) => {
    const text = await st.readText(p);
    if (text == null) return { missing: true as const };
    try {
      return { value: JSON.parse(text.replace(/^\uFEFF/, '')) as unknown };
    } catch {
      return { missing: false as const };
    }
  };
  const main = await tryRead(path);
  if ('value' in main) return { ok: true, value: main.value, fromBackup: false };
  const bak = await tryRead(`${path}.bak`);
  if ('value' in bak) return { ok: true, value: bak.value, fromBackup: true };
  return { ok: false, missing: main.missing === true };
}

export const writeJson = (st: PhoneStorage, path: string, value: unknown) => st.writeText(path, JSON.stringify(value, null, 2) + '\n');

export function newBoard(title: string, parentId: string | null, id = newId()): Board {
  const t = nowIso();
  return { schemaVersion: BOARD_SCHEMA_VERSION, id, title, icon: null, cover: null, background: null, parentId, createdAt: t, updatedAt: t, elements: {} };
}

const summarize = (b: Board): BoardSummary => ({ id: b.id, title: b.title, icon: b.icon, parentId: b.parentId, updatedAt: b.updatedAt });
const boardFile = (id: string) => {
  if (!isSafeId(id)) throw new Error(`Invalid board id: ${String(id)}`);
  return `boards/${id}.json`;
};
/** 2026-12-09T10-30-00-000Z (a time made safe for file names) back to a date. */
export function stampTime(s: string): number {
  const m = /(\d{4})-(\d{2})-(\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z/.exec(s);
  return m ? Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +m[6]!, +m[7]!) : Number.NaN;
}
const fileStamp = (iso = new Date().toISOString()) => iso.replace(/[:.]/g, '-');

export class PhoneWorkspace {
  workspace!: Workspace;
  private summaries = new Map<string, BoardSummary>();
  private facts = new Map<string, BoardFacts>();
  private texts = new Map<string, CardText[]>();
  private snap: IndexSnapshot | null = null;
  private listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private lastAuto = new Map<string, number>();

  constructor(private readonly st: PhoneStorage) {}

  /** Opens the phone's workspace, creating it (with a Home board) the first time. */
  async open(trashDays: number): Promise<void> {
    const res = await readJson(this.st, 'workspace.json');
    if (res.ok) {
      const { doc, migrated } = migrateWorkspace(res.value);
      this.workspace = doc;
      if (migrated || res.fromBackup) await this.saveWorkspace();
    } else {
      const t = nowIso();
      const home = newBoard('Home', null);
      this.workspace = { schemaVersion: WORKSPACE_SCHEMA_VERSION, id: newId(), name: 'My Workspace', homeBoardId: home.id, createdAt: t, updatedAt: t };
      await this.saveBoard(home);
      await this.saveWorkspace();
    }
    for (const f of await this.st.list('boards')) {
      if (!f.endsWith('.json')) continue;
      const id = f.slice(0, -5);
      if (!isSafeId(id)) continue;
      try {
        this.remember(await this.loadBoard(id));
      } catch (err) {
        console.error('could not read board', f, err);
      }
    }
    if (!this.summaries.has(this.workspace.homeBoardId)) await this.saveBoard(newBoard('Home', null, this.workspace.homeBoardId));
    await this.purgeTrash(trashDays).catch(() => 0);
  }

  async saveWorkspace(): Promise<void> {
    this.workspace.updatedAt = nowIso();
    await writeJson(this.st, 'workspace.json', this.workspace);
  }

  listBoards(): BoardSummary[] {
    return [...this.summaries.values()];
  }

  async loadBoard(id: string): Promise<Board> {
    const res = await readJson(this.st, boardFile(id));
    if (!res.ok) throw new Error(res.missing ? `Board ${id} not found` : `Board ${id} is unreadable`);
    const { doc, migrated } = migrateBoard(res.value);
    if (doc.id !== id) doc.id = id;
    if (migrated) await writeJson(this.st, boardFile(id), doc);
    return doc;
  }

  async saveBoard(board: Board): Promise<BoardSummary> {
    await writeJson(this.st, boardFile(board.id), board);
    this.remember(board);
    return this.summaries.get(board.id)!;
  }

  private remember(board: Board): void {
    this.summaries.set(board.id, summarize(board));
    this.facts.set(board.id, boardFacts(board));
    this.texts.set(board.id, boardCardTexts(board));
    this.changed();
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

  /** Moves a board into Mosaic's own trash folder (never deleted outright). */
  async trashBoard(id: string): Promise<void> {
    if (id === this.workspace.homeBoardId) throw new Error('The Home board cannot be moved to the trash');
    await this.st.move(boardFile(id), `trash/board-${id}-${fileStamp()}.json`);
    this.summaries.delete(id);
    this.facts.delete(id);
    this.texts.delete(id);
    this.changed();
  }

  // ---------- trash of cards ----------

  async trashElements(boardId: string, elements: BoardElement[]): Promise<TrashEntrySummary> {
    const deletedAt = nowIso();
    const id = `${fileStamp(deletedAt)}-${newId(6)}`;
    const entry: TrashEntry = { schemaVersion: 1, id, kind: 'elements', boardId, boardTitle: this.summaries.get(boardId)?.title ?? '', deletedAt, elements };
    await writeJson(this.st, `trash/items/${id}.json`, entry);
    return toTrashSummary(entry);
  }

  async listTrash(): Promise<TrashEntrySummary[]> {
    const out: TrashEntrySummary[] = [];
    for (const f of await this.st.list('trash/items')) {
      if (!f.endsWith('.json')) continue;
      const r = await readJson(this.st, `trash/items/${f}`);
      if (r.ok) out.push(toTrashSummary(r.value as TrashEntry));
    }
    return out.sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
  }

  async takeTrashEntry(id: string): Promise<TrashEntry> {
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(id)) throw new Error('Invalid trash id');
    const file = `trash/items/${id}.json`;
    const r = await readJson(this.st, file);
    if (!r.ok) throw new Error('That item is no longer in the trash');
    await this.st.remove(file);
    await this.st.remove(`${file}.bak`);
    return r.value as TrashEntry;
  }

  async addElementsToBoard(boardId: string, elements: BoardElement[]): Promise<void> {
    const b = await this.loadBoard(boardId);
    for (const e of elements) b.elements[e.id] = e;
    b.updatedAt = nowIso();
    await this.saveBoard(b);
  }

  /** Trash older than the chosen number of days is emptied (as on the PC). */
  async purgeTrash(days: number): Promise<number> {
    const cutoff = Date.now() - days * 86_400_000;
    let n = 0;
    for (const dir of ['trash/items', 'trash']) {
      for (const f of await this.st.list(dir)) {
        const t = stampTime(f);
        if (Number.isFinite(t) && t < cutoff) {
          await this.st.remove(`${dir}/${f}`);
          n++;
        }
      }
    }
    return n;
  }

  // ---------- version history (versions/<board>/<stamp>.json, newest 50 kept) ----------

  async listVersions(boardId: string): Promise<VersionInfo[]> {
    const dir = versionDir(boardId);
    const out: VersionInfo[] = [];
    for (const n of await this.st.list(dir)) {
      const id = n.replace(/\.json$/, '');
      if (!n.endsWith('.json') || !VERSION_ID.test(id)) continue;
      const r = await readJson(this.st, `${dir}/${n}`);
      if (!r.ok) continue;
      const cards = Object.keys((r.value as Board).elements ?? {}).length;
      out.push({ id, at: new Date(parseVersion(id)).toISOString(), cards, label: id.endsWith('-manual') ? 'Saved by you' : 'Automatic' });
    }
    return out.sort((a, b) => b.id.localeCompare(a.id));
  }

  async loadVersion(boardId: string, versionId: string): Promise<Board> {
    if (!VERSION_ID.test(versionId)) throw new Error('Invalid version');
    const r = await readJson(this.st, `${versionDir(boardId)}/${versionId}.json`);
    if (!r.ok) throw new Error('That version isn’t there any more.');
    return migrateBoard(r.value).doc;
  }

  async saveVersion(board: Board, manual: boolean): Promise<VersionInfo> {
    const now = new Date();
    const id = `${now.toISOString().replace(/[-:.]/g, '')}${manual ? '-manual' : ''}`;
    await writeJson(this.st, `${versionDir(board.id)}/${id}.json`, board);
    if (!manual) this.lastAuto.set(board.id, now.getTime());
    const names = (await this.st.list(versionDir(board.id))).filter((n) => n.endsWith('.json')).sort();
    for (const n of names.slice(0, Math.max(0, names.length - 50))) await this.st.remove(`${versionDir(board.id)}/${n}`);
    return { id, at: now.toISOString(), cards: Object.keys(board.elements).length, label: manual ? 'Saved by you' : 'Automatic' };
  }

  /** After a save: keeps a copy when the last automatic one is 10 minutes old. */
  async maybeSnapshot(board: Board): Promise<void> {
    let last = this.lastAuto.get(board.id);
    if (last === undefined) {
      const names = (await this.st.list(versionDir(board.id))).filter((n) => n.endsWith('Z.json')).sort();
      last = names.length ? parseVersion(names[names.length - 1]!) : 0;
      this.lastAuto.set(board.id, last);
    }
    if (Date.now() - last >= 10 * 60 * 1000) await this.saveVersion(board, false);
  }

  // ---------- facts across boards (due dates, links, progress) and search ----------

  snapshot(): IndexSnapshot {
    if (!this.snap) {
      for (const f of this.facts.values()) {
        const t = this.summaries.get(f.id)?.title;
        if (t !== undefined && t !== f.title) {
          f.title = t;
          for (const d of f.dues) d.boardTitle = t;
          for (const l of f.links) l.fromBoardTitle = t;
        }
      }
      this.snap = buildSnapshot([...this.facts.values()].filter((f) => this.summaries.has(f.id)));
    }
    return this.snap;
  }

  onChange(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private changed(): void {
    this.snap = null;
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      for (const l of this.listeners) l();
    }, 300);
  }

  searchCards(text: string, limit = 50): CardHit[] {
    const words = queryWords(text);
    if (!words.length) return [];
    const hits: CardHit[] = [];
    for (const [boardId, cards] of this.texts) {
      const boardTitle = this.summaries.get(boardId)?.title ?? '';
      for (const c of cards) {
        const score = cardScore(words, c);
        if (score > 0) hits.push({ boardId, boardTitle, elementId: c.id, type: c.type, title: c.title, snippet: snippet(words, c.body || c.title), score });
      }
    }
    return hits.sort((a, b) => b.score - a.score).slice(0, limit);
  }

  searchBoards(text: string, limit = 20): BoardHit[] {
    if (!queryWords(text).length) return [];
    return this.listBoards()
      .map((b) => ({ boardId: b.id, title: b.title, score: scoreLabel(text, b.title) }))
      .filter((h) => h.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  }
}

const VERSION_ID = /^\d{8}T\d{9}Z(-manual)?$/;
const versionDir = (boardId: string) => {
  if (!isSafeId(boardId)) throw new Error('Invalid board id');
  return `versions/${boardId}`;
};
function parseVersion(id: string): number {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(\d{3})Z/.exec(id);
  return m ? Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +m[6]!, +m[7]!) : 0;
}

/** Every word must appear (the last one may be the start of a word); words in the title count more. */
function cardScore(words: string[], c: CardText): number {
  const title = c.title.toLowerCase();
  const body = c.body.toLowerCase();
  let score = 0;
  for (const w of words) {
    const inTitle = title.includes(w);
    const inBody = body.includes(w);
    if (!inTitle && !inBody) return 0;
    score += (inTitle ? 4 : 0) + (inBody ? 1 : 0);
  }
  return score;
}

function snippet(words: string[], text: string): string {
  const lower = text.toLowerCase();
  const first = Math.max(0, Math.min(...words.map((w) => lower.indexOf(w)).filter((i) => i >= 0)));
  const start = Math.max(0, first - 40);
  let out = (start > 0 ? '…' : '') + text.slice(start, start + 160) + (start + 160 < text.length ? '…' : '');
  for (const w of [...words].sort((a, b) => b.length - a.length)) {
    out = out.replace(new RegExp(w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), (m) => `${HIT_START}${m}${HIT_END}`);
  }
  return out.replace(/\s+/g, ' ');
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
