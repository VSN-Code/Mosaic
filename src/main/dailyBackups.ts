/**
 * One full backup of the workspace a day, as a zip.
 *
 * - Made in the background a little after Mosaic starts, then checked every hour; at most one a day.
 * - The newest `keepDailyBackups` are kept; older daily zips are removed (they are Mosaic's own copies).
 * - Restoring never deletes anything: the boards that are there now are moved into
 *   `<workspace>/replaced-by-restore/<time>/` first, and pictures already there are left alone.
 */
import { promises as fs, mkdirSync, existsSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import type { DailyBackupInfo } from '@shared/api';
import type { Settings } from '@shared/settings';
import type { WorkspaceStore } from './workspaceStore';
import { readZip, writeZip, type ZipEntry, type ZipRoute } from './zipio';
import { createLogger } from './logger';

const log = createLogger('daily-backup');

/** Folder inside the workspace where restore puts what it replaced (never zipped again). */
export const REPLACED_DIR = 'replaced-by-restore';
const NAME_RE = /^mosaic-(\d{4}-\d{2}-\d{2})(?:-(\d{6}))?\.zip$/;
/** Already-compressed files are stored as they are. */
const STORED = /\.(png|jpe?g|webp|gif|avif|mp4|mov|webm|mp3|m4a|ogg|zip|pdf)$/i;
/** Names a backup may contain (anything else in a zip is ignored when restoring). */
const ENTRY_RE = /^(workspace\.json|covers\.json|boards\/[A-Za-z0-9_-]{1,64}\.json|(assets|trash)\/[A-Za-z0-9 ._()/-]{1,200})$/;

const pad = (n: number, w = 2) => String(n).padStart(w, '0');
export const dayStamp = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const timeStamp = (d: Date) => `${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;

/** Every file under `dir` (relative, forward slashes), skipping temp files, .bak copies and earlier restores. */
async function walk(dir: string, root = dir, out: string[] = []): Promise<string[]> {
  for (const d of await fs.readdir(dir, { withFileTypes: true })) {
    const full = join(dir, d.name);
    const rel = relative(root, full).split(sep).join('/');
    if (rel === REPLACED_DIR) continue;
    if (d.isDirectory()) await walk(full, root, out);
    else if (d.isFile() && !/\.(tmp|bak)$/i.test(d.name)) out.push(rel);
  }
  return out;
}

export class DailyBackups {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running: Promise<string | null> | null = null;

  constructor(
    readonly dir: string,
    private readonly workspace: () => WorkspaceStore,
    private readonly settings: () => Settings
  ) {}

  /** First check after `delayMs` (so starting up stays quick), then every hour. */
  start(delayMs = 60_000): void {
    const tick = () => {
      void this.runIfDue().catch((err: unknown) => log.error('daily backup failed', err));
      this.timer = setTimeout(tick, 3_600_000);
    };
    this.timer = setTimeout(tick, delayMs);
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  /** Makes today's backup if backups are on and there isn't one yet. Returns its name, or null. */
  runIfDue(now = new Date()): Promise<string | null> {
    this.running ??= (async () => {
      try {
        const s = this.settings();
        if (!s.dailyBackups) return null;
        const today = dayStamp(now);
        if ((await this.list()).some((b) => b.date === today)) return null;
        const name = `mosaic-${today}.zip`;
        await this.create(name);
        await this.prune(s.keepDailyBackups);
        return name;
      } finally {
        this.running = null;
      }
    })();
    return this.running;
  }

  /** Makes a backup now (Settings → "Back up now"). */
  async backupNow(now = new Date()): Promise<string> {
    if (this.running) await this.running;
    const name = `mosaic-${dayStamp(now)}-${timeStamp(now)}.zip`;
    await this.create(name);
    await this.prune(this.settings().keepDailyBackups);
    return name;
  }

  private async create(name: string): Promise<void> {
    const t0 = Date.now();
    const ws = this.workspace();
    const files = await walk(ws.dir);
    const entries: ZipEntry[] = files.map((rel) => ({ name: rel, file: join(ws.dir, ...rel.split('/')), store: STORED.test(rel) }));
    await fs.mkdir(this.dir, { recursive: true });
    await writeZip(join(this.dir, name), entries);
    log.info(`backed up ${entries.length} files to ${name} in ${Date.now() - t0} ms`);
  }

  async list(): Promise<DailyBackupInfo[]> {
    let names: string[];
    try {
      names = await fs.readdir(this.dir);
    } catch {
      return [];
    }
    const out: DailyBackupInfo[] = [];
    for (const name of names) {
      const m = NAME_RE.exec(name);
      if (!m) continue;
      const st = await fs.stat(join(this.dir, name)).catch(() => null);
      if (!st) continue;
      out.push({ name, date: m[1]!, size: st.size, createdAt: st.mtime.toISOString() });
    }
    return out.sort((a, b) => b.name.localeCompare(a.name));
  }

  /** Keeps the newest `keep` backups. */
  async prune(keep: number): Promise<number> {
    const all = await this.list();
    let removed = 0;
    for (const b of all.slice(Math.max(1, keep))) {
      await fs.rm(join(this.dir, b.name), { force: true });
      removed++;
    }
    if (removed) log.info(`removed ${removed} old daily backup(s)`);
    return removed;
  }

  /**
   * Puts the workspace back as it was in a backup. What is there now is moved aside first.
   * Returns the folder the replaced boards were moved to.
   */
  async restore(name: string, now = new Date()): Promise<string> {
    if (!NAME_RE.test(name)) throw new Error('That is not one of Mosaic’s backups.');
    const zip = join(this.dir, name);
    if (!existsSync(zip)) throw new Error('That backup is no longer there.');
    if (this.running) await this.running;
    const ws = this.workspace();

    // 1. read the backup: boards go to a fresh folder, pictures/trash only where nothing is there yet
    const stamp = `${dayStamp(now)} ${timeStamp(now)}`;
    const incoming = join(ws.dir, REPLACED_DIR, `.incoming-${stamp.replace(' ', '-')}`);
    await fs.rm(incoming, { recursive: true, force: true });
    await fs.mkdir(join(incoming, 'boards'), { recursive: true });
    const route = (entry: string): ZipRoute => {
      if (!ENTRY_RE.test(entry) || entry.split('/').some((p) => p === '..' || p === '.' || p === '')) return null;
      if (entry === 'workspace.json' || entry === 'covers.json') return 'memory';
      if (entry.startsWith('boards/')) return { file: join(incoming, ...entry.split('/')) };
      const dest = join(ws.dir, ...entry.split('/'));
      if (existsSync(dest)) return null;
      mkdirSync(join(dest, '..'), { recursive: true });
      return { file: dest };
    };
    const mem = await readZip(zip, { route, maxMemory: 20 * 1024 * 1024, maxEntries: 200_000 });
    const wsJson = mem.get('workspace.json');
    if (!wsJson) {
      await fs.rm(incoming, { recursive: true, force: true });
      throw new Error('The backup is incomplete (no workspace.json).');
    }

    // 2. move what is there now aside (never deleted)
    const aside = join(ws.dir, REPLACED_DIR, stamp);
    await fs.mkdir(aside, { recursive: true });
    await fs.rename(ws.boardsDir, join(aside, 'boards'));
    for (const f of ['workspace.json', 'covers.json']) {
      await fs.rename(join(ws.dir, f), join(aside, f)).catch(() => undefined);
    }

    // 3. put the backup in place
    await fs.rename(join(incoming, 'boards'), ws.boardsDir);
    await fs.rm(incoming, { recursive: true, force: true });
    await fs.writeFile(join(ws.dir, 'workspace.json'), wsJson);
    const covers = mem.get('covers.json');
    if (covers) await fs.writeFile(join(ws.dir, 'covers.json'), covers);
    await ws.reload();
    log.info(`restored ${name}; previous boards kept in ${aside}`);
    return aside;
  }
}
