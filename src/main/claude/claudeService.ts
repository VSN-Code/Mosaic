/**
 * The Claude connector inside Mosaic: runs the local API, checks every call
 * against Settings → Claude, answers reading tools here and hands changes to the window (which owns
 * the open board and its undo history), and keeps the activity log with "Undo Claude's last action".
 */
import { BrowserWindow, ipcMain, Notification } from 'electron';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { IPC } from '@shared/api';
import { toolByName, type BoardStructure, type CardSpec, type ClaudeActivity, type ClaudeStatus, type ToolDef, type WindowToolResult } from '@shared/claudeTools';
import { planScaffold, type ScaffoldEntry } from '@shared/presets';
import type { Settings } from '@shared/settings';
import { safeId } from '@shared/validation';
import type { AppContext } from '../context';
import { readJsonWithRecovery, writeJsonAtomic } from '../fsutil';
import { createLogger } from '../logger';
import { LocalApi, type ToolAnswer } from './localApi';
import { allowedPath, checkNeed, Refused } from './permissions';
import { ReadTools } from './readTools';

const log = createLogger('claude');
const MAX_ACTIVITY = 300;
const WINDOW_TIMEOUT = 120_000;

/** Card specs in a call that point at files or folders. */
function specsWithPaths(tool: string, a: Record<string, unknown>): CardSpec[] {
  const all: CardSpec[] = [];
  if (tool === 'add_cards') all.push(...(a.cards as CardSpec[]));
  if (tool === 'create_board' && a.structure) {
    const st = a.structure as BoardStructure;
    all.push(...st.cards, ...st.columns.flatMap((c) => c.cards));
  }
  return all.filter((c) => c.type === 'file' || c.type === 'folder' || !!c.path);
}

type WindowAnswer ={ ok: true; result: WindowToolResult } | { ok: false; error: string };

export class ClaudeService {
  readonly api: LocalApi;
  private readonly read: ReadTools;
  private activity: ClaudeActivity[] = [];
  private loaded = false;
  private queue: Promise<unknown> = Promise.resolve();
  private trustSession = false;
  private lastCallAt: string | null = null;
  private error: string | null = null;
  private windowReady = false;
  private readyWaiters: (() => void)[] = [];
  private nextRequest = 1;
  private pending = new Map<number, (a: WindowAnswer) => void>();

  constructor(
    private readonly ctx: AppContext,
    private readonly mainWindow: () => BrowserWindow | null,
    appVersion: string
  ) {
    this.read = new ReadTools(ctx);
    this.api = new LocalApi(ctx.paths.runtime, appVersion, (tool, args) => this.call(tool, args));
    this.registerIpc();
  }

  private get activityFile(): string {
    return join(this.ctx.paths.data, 'claude-activity.json');
  }

  /** Starts or stops the local API to match the settings. */
  async apply(s: Settings): Promise<void> {
    try {
      if (s.claudeEnabled && !this.api.running) await this.api.start();
      if (!s.claudeEnabled && this.api.running) await this.api.stop();
      this.error = null;
    } catch (err) {
      this.error = String((err as Error)?.message ?? err);
      log.error('local API failed', err);
    }
    this.broadcast(IPC.claudeStatusChanged, this.status());
  }

  stopSync(): void {
    this.api.stopSync();
  }

  status(): ClaudeStatus {
    return {
      running: this.api.running,
      port: this.api.address,
      home: this.ctx.paths.root,
      trustSession: this.trustSession,
      lastCallAt: this.lastCallAt,
      error: this.error
    };
  }

  // ------------------------------------------------------------------ calls

  /** One tool call from the connector. Calls run one at a time, in order. */
  call(tool: string, args: unknown): Promise<ToolAnswer> {
    const run = this.queue.then(() => this.run(tool, args));
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async run(name: string, raw: unknown): Promise<ToolAnswer> {
    this.lastCallAt = new Date().toISOString();
    const def = toolByName(name);
    if (!def) return { ok: false, error: `Mosaic has no tool called “${name}”.`, code: 'unknown_tool' };
    const parsed = def.input.safeParse(raw);
    if (!parsed.success) return { ok: false, error: `The input isn’t right: ${z.prettifyError(parsed.error)}`, code: 'bad_input' };
    const args = parsed.data as Record<string, unknown>;
    const s = this.ctx.settings.get();
    try {
      checkNeed(def.needs, s);
      if (name === 'apply_preset' && args.scaffoldFolders) checkNeed('disk', s);
      const result = def.runs === 'main' ? await this.runHere(def, args) : await this.runInWindow(def, args);
      return { ok: true, result };
    } catch (err) {
      const refused = err instanceof Refused;
      const error = String((err as Error)?.message ?? err);
      log.warn(`${name} ${refused ? 'refused' : 'failed'}: ${error}`);
      if (def.changes || refused) await this.record({ tool: name, title: def.title, message: error, status: refused ? 'refused' : 'failed' });
      return { ok: false, error, code: refused ? 'refused' : 'failed' };
    }
  }

  private async runHere(def: ToolDef, a: Record<string, unknown>): Promise<unknown> {
    if (def.needs === 'boards' && def.name !== 'list_presets') await this.askWindow('flush', {}, 5000).catch(() => undefined);
    switch (def.name) {
      case 'list_workspaces': return this.read.listWorkspaces();
      case 'list_boards': return this.read.listBoards(a.parent as string | undefined);
      case 'get_board': return this.read.getBoard(a.id as string, a.depth as number);
      case 'board_to_markdown': return this.read.markdown(a.id as string);
      case 'search': return this.read.search(a as never);
      case 'get_file_info': return this.read.fileInfo(a.path as string);
      case 'list_folder': return this.read.listFolder(a.path as string, a.limit as number);
      case 'read_text_file': return this.read.readText(a.path as string, a.offset as number);
      case 'list_presets': return this.read.listPresets();
      default: throw new Error(`${def.name} can’t run here`);
    }
  }

  private async runInWindow(def: ToolDef, a: Record<string, unknown>): Promise<unknown> {
    const s = this.ctx.settings.get();
    if (def.name === 'undo_last_claude_action') return this.undoLast();
    // files: only inside the ticked folders; the window gets the resolved paths
    if (def.name === 'add_file_cards') a.paths = await Promise.all((a.paths as string[]).map((p) => allowedPath(p, s)));
    if (def.name === 'set_cover') a.imagePath = await allowedPath(a.imagePath as string, s);
    // file and folder cards inside add_cards / create_board follow the same rule
    const specs = specsWithPaths(def.name, a);
    if (specs.length) {
      checkNeed('files', s);
      for (const spec of specs) spec.path = await allowedPath(spec.path!, s);
    }
    const tag = def.changes ? randomUUID() : '';
    const answer = await this.askWindow(def.name, a, WINDOW_TIMEOUT, tag);
    if (!answer.ok) throw new Refused(answer.error);
    const r = answer.result;
    if (def.name === 'apply_preset' && a.scaffoldFolders) r.folders = await this.scaffold(a, r);
    if (def.changes) {
      await this.record({
        id: tag, tool: def.name, title: def.title, message: r.message, status: 'done',
        boardId: r.boardId ?? null, boardTitle: r.boardTitle ?? null, undoable: !!r.undoable
      });
    }
    return r;
  }

  /** The folders of a preset Claude used, inside the ticked folders, after the usual confirmation. */
  private async scaffold(a: Record<string, unknown>, r: WindowToolResult): Promise<string> {
    const s = this.ctx.settings.get();
    const presetId = String(r.presetId ?? '');
    const p = await this.ctx.presets.load(presetId, false);
    const values = (r.values ?? a.variables) as Record<string, string>;
    const plan = planScaffold(p.content.scaffold as ScaffoldEntry[], values, s.pathRoots, null);
    if (!plan.items.length) return 'This preset has no folders.';
    if (plan.unknownRoots.length) return `No folders made: the path root {${plan.unknownRoots[0]}} isn’t set up yet (Settings → Path roots).`;
    if (plan.needsBase) return 'No folders made: this preset’s folders need a place to go, which only the user can pick in Mosaic.';
    if (plan.problems.length) return `No folders made: ${plan.problems[0]}`;
    for (const it of plan.items) await allowedPath(it.path, s);
    const res = await this.ctx.fileOps.scaffold(this.mainWindow(), plan.items, { ask: !this.trustSession, who: 'Claude' });
    if (res.cancelled) return 'The user said no; no folders were made.';
    return `Made ${res.folders} folder(s) and ${res.files} file(s)${res.existing ? `; ${res.existing} were already there` : ''}. They can be undone in Mosaic.`;
  }

  private async undoLast(): Promise<WindowToolResult> {
    await this.loadActivity();
    const last = [...this.activity].reverse().find((e) => e.undoable && !e.undone && e.status === 'done');
    if (!last) return { message: 'There is nothing of Claude’s left to undo.' };
    const answer = await this.askWindow('undo', { tag: last.id }, WINDOW_TIMEOUT);
    if (!answer.ok) throw new Refused(answer.error);
    last.undone = true;
    await this.saveActivity();
    await this.record({ tool: 'undo_last_claude_action', title: 'Undo', message: `Undid: ${last.message}`, status: 'done', boardId: last.boardId, boardTitle: last.boardTitle });
    return { message: `Undid “${last.title}”: ${last.message}`, boardId: last.boardId ?? undefined };
  }

  // ------------------------------------------------------------------ the window

  private waitForWindow(ms: number): Promise<void> {
    if (this.windowReady) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Refused('Mosaic’s window isn’t ready yet. Try again in a moment.')), ms);
      this.readyWaiters.push(() => {
        clearTimeout(t);
        resolve();
      });
    });
  }

  private async askWindow(tool: string, args: unknown, ms: number, tag = ''): Promise<WindowAnswer> {
    await this.waitForWindow(Math.min(ms, 30_000));
    const w = this.mainWindow();
    if (!w || w.isDestroyed()) throw new Refused('Mosaic’s window is closed.');
    const id = this.nextRequest++;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve({ ok: false, error: 'Mosaic didn’t finish in time.' });
      }, ms);
      this.pending.set(id, (a) => {
        clearTimeout(timer);
        resolve(a);
      });
      w.webContents.send(IPC.claudeRun, id, tool, args, tag);
    });
  }

  /** The main window (re)loaded: calls wait until it says it's ready again. */
  windowLoading(): void {
    this.windowReady = false;
  }

  // ------------------------------------------------------------------ activity log

  private async loadActivity(): Promise<void> {
    if (this.loaded) return;
    this.loaded = true;
    const r = await readJsonWithRecovery(this.activityFile);
    if (r.ok && Array.isArray(r.value)) {
      // undo history doesn't survive a restart, so older entries can't be undone any more
      this.activity = (r.value as ClaudeActivity[]).slice(-MAX_ACTIVITY).map((e) => ({ ...e, undoable: false }));
    }
  }

  private async saveActivity(): Promise<void> {
    await fs.mkdir(this.ctx.paths.data, { recursive: true });
    await writeJsonAtomic(this.activityFile, this.activity);
    this.broadcast(IPC.claudeActivityChanged, this.activity);
  }

  private async record(e: Partial<ClaudeActivity> & Pick<ClaudeActivity, 'tool' | 'title' | 'message' | 'status'>): Promise<void> {
    await this.loadActivity();
    this.activity.push({
      id: e.id || randomUUID(), at: new Date().toISOString(), tool: e.tool, title: e.title, message: e.message.slice(0, 1000), status: e.status,
      boardId: e.boardId ?? null, boardTitle: e.boardTitle ?? null, undoable: e.undoable ?? false, undone: false
    });
    if (this.activity.length > MAX_ACTIVITY) this.activity = this.activity.slice(-MAX_ACTIVITY);
    await this.saveActivity();
    const w = this.mainWindow();
    if (e.status === 'refused' && w && !w.isVisible() && Notification.isSupported()) {
      new Notification({ title: 'Mosaic said no to Claude', body: e.message.slice(0, 200), silent: true }).show();
    }
  }

  private broadcast(channel: string, payload: unknown): void {
    for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send(channel, payload);
  }

  // ------------------------------------------------------------------ IPC with the window

  private registerIpc(): void {
    const fromMain = (e: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent) => {
      const w = this.mainWindow();
      return !!w && !w.isDestroyed() && e.sender.id === w.webContents.id;
    };
    ipcMain.on(IPC.claudeReady, (e) => {
      if (!fromMain(e)) return;
      this.windowReady = true;
      for (const r of this.readyWaiters.splice(0)) r();
    });
    ipcMain.on(IPC.claudeDone, (e, id: unknown, answer: unknown) => {
      if (!fromMain(e) || typeof id !== 'number') return;
      const a = answer as WindowAnswer | null;
      const ok = !!a && typeof a === 'object' && a.ok === true && !!a.result && typeof a.result.message === 'string';
      this.pending.get(id)?.(ok ? a : { ok: false, error: a && a.ok === false ? String(a.error).slice(0, 2000) : 'Mosaic couldn’t do that.' });
      this.pending.delete(id);
    });
    ipcMain.handle(IPC.claudeStatus, () => this.status());
    ipcMain.handle(IPC.claudeActivity, async () => {
      await this.loadActivity();
      return this.activity;
    });
    ipcMain.handle(IPC.claudeUndoLast, () => this.call('undo_last_claude_action', {}));
    ipcMain.handle(IPC.claudeTrust, (_e, on: unknown) => {
      this.trustSession = z.boolean().parse(on);
      log.info(`trust for this session: ${this.trustSession}`);
      this.broadcast(IPC.claudeStatusChanged, this.status());
      return this.status();
    });
    ipcMain.handle(IPC.claudeClearActivity, async () => {
      await this.loadActivity();
      this.activity = [];
      await this.saveActivity();
    });
    // the window looks for a card that isn't on the open board
    ipcMain.handle(IPC.claudeFindCard, async (_e, cardId: unknown) => {
      const idv = safeId.parse(cardId);
      const ws = this.ctx.workspace();
      for (const b of ws.listBoards()) {
        const board = await ws.loadBoard(b.id).catch(() => null);
        if (board?.elements[idv]) return b.id;
      }
      return null;
    });
  }
}
