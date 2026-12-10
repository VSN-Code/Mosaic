/**
 * Everything that lets Mosaic live on the Windows desktop beyond its window:
 * the tray icon, system-wide shortcuts, quick capture, screenshot to board, the interface size,
 * and "Copy diagnostic info".
 */
import { app, BrowserWindow, clipboard, ipcMain, Notification, shell } from 'electron';
import { join } from 'node:path';
import { z } from 'zod';
import { ASSET_NAME, IPC, type AppCommand, type CapturePayload, type CaptureResult } from '@shared/api';
import type { Settings } from '@shared/settings';
import { safeId } from '@shared/validation';
import type { AppContext } from './context';
import { saveAssetBuffer } from './assets';
import { CaptureWindows } from './capture';
import { diagnosticText } from './diagnostics';
import { isAbsolutePath } from './files';
import { applyHotkeys, hotkeyStatus } from './hotkeys';
import { createLogger } from './logger';
import { AppTray } from './tray';

const log = createLogger('desktop');

const capturePayload = z.object({
  boardId: safeId.nullable(),
  text: z.string().max(100_000),
  images: z.array(z.string().regex(ASSET_NAME)).max(50),
  paths: z.array(z.string().min(1).max(4000).refine(isAbsolutePath, 'Expected a full path')).max(200)
});

type OpenWindow = (opts: Electron.BrowserWindowConstructorOptions, hash: string) => BrowserWindow;

export class Desktop {
  readonly capture: CaptureWindows;
  private readonly tray: AppTray;
  private main: BrowserWindow | null = null;
  private quitting = false;
  private toldAboutTray = false;
  private nextRequest = 1;
  private pending = new Map<number, (r: CaptureResult) => void>();
  private keys = { quickCapture: '', screenshot: '' };
  /** Show the tray icon whatever the settings say (Mosaic was started in the background). */
  forceTray = false;

  constructor(private readonly ctx: AppContext, openWindow: OpenWindow) {
    this.capture = new CaptureWindows(openWindow);
    this.tray = new AppTray({
      open: () => this.showMain(),
      quickCapture: () => this.capture.openCapture(),
      screenshot: () => void this.screenshotToBoard(),
      dueSoon: () => this.command({ kind: 'dueSoon' }),
      quit: () => this.quit()
    });
    app.on('before-quit', () => (this.quitting = true));
    app.on('will-quit', () => this.tray.hide());
    this.registerIpc();
  }

  /** The main window closes into the tray (when that's switched on) instead of quitting. */
  attachMain(win: BrowserWindow): void {
    this.main = win;
    win.on('close', (e) => {
      if (this.quitting || !(this.ctx.settings.get().runInTray || this.forceTray)) return;
      e.preventDefault();
      win.hide();
      if (!this.toldAboutTray && Notification.isSupported()) {
        this.toldAboutTray = true;
        new Notification({
          title: 'Mosaic is still running',
          body: 'Find it in the notification area (bottom right). Right-click it to quit.',
          silent: true
        }).show();
      }
    });
    win.on('closed', () => {
      if (this.main === win) this.main = null;
    });
    win.webContents.on('did-finish-load', () => this.applyZoom());
  }

  /** Brings settings that live outside the window into effect (tray, shortcuts, interface size). */
  apply(s: Settings): void {
    const keys = { quickCapture: s.quickCaptureHotkey, screenshot: s.screenshotHotkey };
    if (keys.quickCapture !== this.keys.quickCapture || keys.screenshot !== this.keys.screenshot) {
      this.keys = keys;
      applyHotkeys(keys, { quickCapture: () => this.capture.openCapture(), screenshot: () => void this.screenshotToBoard() });
    }
    if (s.runInTray || this.forceTray) this.tray.show(keys);
    else this.tray.hide();
    this.applyZoom();
  }

  private applyZoom(): void {
    const z = this.ctx.settings.get().uiZoom;
    if (this.main && !this.main.isDestroyed()) this.main.webContents.setZoomFactor(Number.isFinite(z) ? z : 1);
  }

  showMain(): void {
    const w = this.main;
    if (!w || w.isDestroyed()) return;
    if (w.isMinimized()) w.restore();
    w.show();
    w.focus();
  }

  /** Tells the main window to do something, showing it first. */
  command(cmd: AppCommand): void {
    this.showMain();
    this.main?.webContents.send(IPC.appCommand, cmd);
  }

  quit(): void {
    this.quitting = true;
    app.quit();
  }

  /** Snip part of the screen and put it on the board open in the main window. */
  async screenshotToBoard(): Promise<void> {
    try {
      const png = await this.capture.snip();
      if (!png) return;
      const asset = await saveAssetBuffer(join(this.ctx.workspace().dir, 'assets'), png, 'png');
      this.showMain();
      this.main?.webContents.send(IPC.captureScreenshotTaken, asset);
    } catch (err) {
      log.error('screenshot to board failed', err);
    }
  }

  /** Hands captured items to the main window, which owns the open board (and its undo history). */
  private deliver(payload: CapturePayload): Promise<CaptureResult> {
    const w = this.main;
    if (!w || w.isDestroyed()) return Promise.resolve({ ok: false, boardTitle: '', count: 0, message: 'Mosaic’s window isn’t open.' });
    const id = this.nextRequest++;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve({ ok: false, boardTitle: '', count: 0, message: 'Mosaic didn’t answer in time.' });
      }, 20_000);
      this.pending.set(id, (r) => {
        clearTimeout(timer);
        resolve(r);
      });
      w.webContents.send(IPC.captureIncoming, id, payload);
    });
  }

  private registerIpc(): void {
    ipcMain.on(IPC.captureOpen, () => this.capture.openCapture());
    ipcMain.on(IPC.captureClose, () => this.capture.closeCapture());
    ipcMain.handle(IPC.captureSubmit, async (_e, payload: unknown) => {
      const p = capturePayload.parse(payload);
      if (!p.text.trim() && !p.images.length && !p.paths.length) return { ok: false, boardTitle: '', count: 0, message: 'Nothing to add.' };
      return this.deliver(p);
    });
    ipcMain.on(IPC.captureHandled, (e, id: unknown, result: unknown) => {
      if (!this.main || e.sender.id !== this.main.webContents.id || typeof id !== 'number') return;
      const r = result as CaptureResult | null;
      this.pending.get(id)?.(r && typeof r === 'object' ? r : { ok: false, boardTitle: '', count: 0 });
      this.pending.delete(id);
    });
    ipcMain.handle(IPC.captureSnip, async () => {
      const png = await this.capture.snip();
      return png ? saveAssetBuffer(join(this.ctx.workspace().dir, 'assets'), png, 'png') : null;
    });
    ipcMain.on(IPC.captureScreenshot, () => void this.screenshotToBoard());
    ipcMain.handle(IPC.systemHotkeys, () => hotkeyStatus());
    ipcMain.handle(IPC.appDiagnostics, async () => {
      const text = await diagnosticText(this.ctx);
      clipboard.writeText(text);
      return text;
    });
    ipcMain.on(IPC.appOpenLogs, () => void shell.openPath(this.ctx.paths.logs));
  }
}
