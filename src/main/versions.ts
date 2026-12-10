import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import type { Board } from '@shared/model';
import { isSafeId } from '@shared/ids';
import { migrateBoard } from '@shared/schema/documents';
import { writeJsonAtomic } from './fsutil';

export interface VersionInfo {
  id: string;
  at: string;
  cards: number;
  label: string;
}

const AUTO_EVERY_MS = 10 * 60 * 1000;
const KEEP = 50;
const ID = /^\d{8}T\d{9}Z(-manual)?$/;

const stamp = (d: Date) => d.toISOString().replace(/[-:.]/g, '');
const parseStamp = (id: string) => {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(\d{3})Z/.exec(id);
  return m ? new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +m[6]!, +m[7]!)) : new Date(0);
};

/**
 * Board version history: a copy of each board at most every 10 minutes while it is being changed,
 * plus any the user saves by hand. The newest 50 per board are kept. Lives in the app's backups folder.
 */
export class VersionStore {
  private lastAuto = new Map<string, number>();

  constructor(private readonly root: string) {}

  private dir(boardId: string): string {
    if (!isSafeId(boardId)) throw new Error('Invalid board id');
    return join(this.root, 'boards', boardId);
  }

  async list(boardId: string): Promise<VersionInfo[]> {
    const names = await fs.readdir(this.dir(boardId)).catch(() => [] as string[]);
    const out: VersionInfo[] = [];
    for (const n of names) {
      const id = n.replace(/\.json$/, '');
      if (!n.endsWith('.json') || !ID.test(id)) continue;
      const cards = await fs
        .readFile(join(this.dir(boardId), n), 'utf8')
        .then((t) => Object.keys((JSON.parse(t) as Board).elements ?? {}).length)
        .catch(() => -1);
      if (cards < 0) continue;
      out.push({ id, at: parseStamp(id).toISOString(), cards, label: id.endsWith('-manual') ? 'Saved by you' : 'Automatic' });
    }
    return out.sort((a, b) => b.id.localeCompare(a.id));
  }

  async load(boardId: string, versionId: string): Promise<Board> {
    if (!ID.test(versionId)) throw new Error('Invalid version');
    const raw = JSON.parse(await fs.readFile(join(this.dir(boardId), `${versionId}.json`), 'utf8')) as unknown;
    return migrateBoard(raw).doc;
  }

  async save(board: Board, manual: boolean): Promise<VersionInfo> {
    const now = new Date();
    const id = `${stamp(now)}${manual ? '-manual' : ''}`;
    await writeJsonAtomic(join(this.dir(board.id), `${id}.json`), board);
    if (!manual) this.lastAuto.set(board.id, now.getTime());
    await this.prune(board.id);
    return { id, at: now.toISOString(), cards: Object.keys(board.elements).length, label: manual ? 'Saved by you' : 'Automatic' };
  }

  /** Called after every save; keeps a copy when the last automatic one is old enough. */
  async maybeSnapshot(board: Board): Promise<boolean> {
    const last = this.lastAuto.get(board.id) ?? (await this.newestAuto(board.id));
    if (Date.now() - last < AUTO_EVERY_MS) {
      this.lastAuto.set(board.id, last);
      return false;
    }
    await this.save(board, false);
    return true;
  }

  private async newestAuto(boardId: string): Promise<number> {
    try {
      const names = (await fs.readdir(this.dir(boardId))).filter((n) => n.endsWith('Z.json')).sort();
      const newest = names[names.length - 1];
      return newest ? parseStamp(newest).getTime() : 0;
    } catch {
      return 0;
    }
  }

  /** Rotating backups: only the newest 50 copies of each board are kept. */
  private async prune(boardId: string): Promise<void> {
    const dir = this.dir(boardId);
    const names = (await fs.readdir(dir)).filter((n) => n.endsWith('.json')).sort();
    for (const n of names.slice(0, Math.max(0, names.length - KEEP))) await fs.rm(join(dir, n), { force: true });
  }
}
