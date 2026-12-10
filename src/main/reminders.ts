/**
 * Windows notifications when a card or task is due.
 * Checked every minute while Mosaic runs (also from the tray). Each reminder is shown once; which
 * ones were shown is kept in data/reminders.json so a restart doesn't repeat them.
 */
import { Notification } from 'electron';
import { promises as fs } from 'node:fs';
import { dueMoment, dueNow, reminderKey, type DueEntry } from '@shared/boardIndex';
import type { Settings } from '@shared/settings';
import type { BoardIndexService } from './boardIndexService';
import { writeJsonAtomic } from './fsutil';
import { createLogger } from './logger';

const log = createLogger('reminders');

/** More than this many at once become one summary notification. */
const MAX_SINGLE = 3;
/** Things overdue by more than this when Mosaic starts aren't announced one by one (they're in "Due soon"). */
const STALE_MS = 3 * 86_400_000;

export interface ReminderActions {
  openCard(boardId: string, cardId: string): void;
  openDueSoon(): void;
}

export class Reminders {
  private shown = new Set<string>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private loaded = false;

  constructor(
    private readonly file: string,
    private readonly index: BoardIndexService,
    private readonly settings: () => Settings,
    private readonly actions: ReminderActions
  ) {}

  async start(): Promise<void> {
    try {
      const raw = JSON.parse(await fs.readFile(this.file, 'utf8')) as { shown?: unknown };
      if (Array.isArray(raw.shown)) for (const k of raw.shown) if (typeof k === 'string') this.shown.add(k);
    } catch {
      // first run or unreadable: start fresh
    }
    this.loaded = true;
    await this.index.whenReady();
    // very old overdue things are listed in "Due soon" instead of popping up after a long break
    const now = Date.now();
    for (const d of this.index.snapshot().dues) {
      if (!d.done && dueMoment(d.due, this.settings().reminderTime).getTime() < now - STALE_MS) this.shown.add(reminderKey(d));
    }
    await this.check();
    this.timer = setInterval(() => void this.check(), 60_000);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async check(now = new Date()): Promise<DueEntry[]> {
    if (!this.loaded) return [];
    const s = this.settings();
    const dues = this.index.snapshot().dues;
    const ready = dueNow(dues, this.shown, s.reminderTime, now);
    if (!ready.length) return [];
    for (const d of ready) this.shown.add(reminderKey(d));
    // forget reminders whose card is gone or whose date changed
    const live = new Set(dues.map(reminderKey));
    for (const k of this.shown) if (!live.has(k)) this.shown.delete(k);
    await writeJsonAtomic(this.file, { shown: [...this.shown] }).catch((err: unknown) => log.warn('couldn’t save reminders', err));
    if (s.reminders && Notification.isSupported()) this.notify(ready);
    return ready;
  }

  private notify(ready: DueEntry[]): void {
    if (ready.length > MAX_SINGLE) {
      const n = new Notification({ title: `${ready.length} things are due`, body: ready.slice(0, 3).map((d) => `• ${d.text}`).join('\n') + '\n…' });
      n.on('click', () => this.actions.openDueSoon());
      n.show();
      return;
    }
    for (const d of ready) {
      const time = d.due.includes('T') ? ` at ${d.due.slice(11, 16)}` : '';
      const n = new Notification({ title: `Due: ${d.text}`, body: `On “${d.boardTitle}”${time}. Click to open it.` });
      n.on('click', () => this.actions.openCard(d.boardId, d.cardId));
      n.show();
    }
  }
}
