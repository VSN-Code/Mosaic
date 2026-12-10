/**
 * Quick capture (a small window to drop a note, link, picture or file into a board's Unsorted panel)
 * and "screenshot to board" (drag a box over the screen; that part becomes a picture card).
 */
import { app, BrowserWindow, desktopCapturer, ipcMain, nativeImage, screen, type NativeImage } from 'electron';
import { encodePng } from './appIcon';
import { IPC, type SnipJob } from '@shared/api';
import { createLogger } from './logger';

const log = createLogger('capture');

type OpenWindow = (opts: Electron.BrowserWindowConstructorOptions, hash: string) => BrowserWindow;

export interface SnipRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface SnipSession {
  png: Uint8Array;
  done: (rect: SnipRect | null) => void;
}

export class CaptureWindows {
  private captureWin: BrowserWindow | null = null;
  private snips = new Map<number, SnipSession>();
  private snipping = false;

  constructor(private readonly openWindow: OpenWindow) {
    ipcMain.handle(IPC.snipJob, (e): SnipJob | null => {
      const s = this.snips.get(e.sender.id);
      return s ? { png: s.png } : null;
    });
    ipcMain.on(IPC.snipDone, (e, rect: unknown) => {
      const s = this.snips.get(e.sender.id);
      if (!s) return;
      const r = rect as SnipRect | null;
      const ok = !!r && [r.x, r.y, r.w, r.h].every((n) => Number.isFinite(n)) && r.w >= 4 && r.h >= 4;
      s.done(ok ? r : null);
    });
  }

  /** Opens (or brings back) the quick capture window on the screen where the mouse is. */
  openCapture(): void {
    if (this.captureWin && !this.captureWin.isDestroyed()) {
      this.captureWin.show();
      this.captureWin.focus();
      this.captureWin.webContents.send(IPC.captureShown);
      return;
    }
    const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
    const w = 480;
    const h = 380;
    const win = this.openWindow(
      {
        width: w, height: h,
        x: Math.round(area.x + (area.width - w) / 2), y: Math.round(area.y + area.height * 0.22),
        frame: false, resizable: false, minimizable: false, maximizable: false, fullscreenable: false,
        skipTaskbar: true, alwaysOnTop: true, show: false, title: 'Mosaic quick capture'
      },
      '#capture'
    );
    win.once('ready-to-show', () => {
      win.show();
      win.focus();
    });
    win.on('closed', () => (this.captureWin = null));
    this.captureWin = win;
  }

  closeCapture(): void {
    if (this.captureWin && !this.captureWin.isDestroyed()) this.captureWin.close();
  }

  isCaptureWindow(sender: Electron.WebContents): boolean {
    return !!this.captureWin && !this.captureWin.isDestroyed() && this.captureWin.webContents.id === sender.id;
  }

  /**
   * Lets the user drag a box over the screen the mouse is on and returns that part as PNG bytes
   * (null when they press Esc). The quick capture window hides itself meanwhile.
   */
  async snip(): Promise<Buffer | null> {
    if (this.snipping) return null;
    this.snipping = true;
    const capture = this.captureWin && !this.captureWin.isDestroyed() && this.captureWin.isVisible() ? this.captureWin : null;
    try {
      if (capture) {
        capture.hide();
        await new Promise((r) => setTimeout(r, 200));
      }
      const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
      const shot = await this.grab(display);
      if (!shot) return null;
      const rect = await this.askForBox(display, shot);
      if (!rect) return null;
      const k = shot.getSize().width / display.bounds.width;
      const sw = shot.getSize().width;
      const sh = shot.getSize().height;
      const x = Math.max(0, Math.min(sw - 1, Math.round(rect.x * k)));
      const y = Math.max(0, Math.min(sh - 1, Math.round(rect.y * k)));
      const width = Math.max(1, Math.min(sw - x, Math.round(rect.w * k)));
      const height = Math.max(1, Math.min(sh - y, Math.round(rect.h * k)));
      return shot.crop({ x, y, width, height }).toPNG();
    } catch (err) {
      log.error('screenshot failed', err);
      throw new Error('The screenshot didn’t work.', { cause: err });
    } finally {
      this.snipping = false;
      if (capture && !capture.isDestroyed()) {
        capture.show();
        capture.focus();
      }
    }
  }

  private async grab(display: Electron.Display): Promise<NativeImage | null> {
    const k = display.scaleFactor;
    const size = { width: Math.round(display.bounds.width * k), height: Math.round(display.bounds.height * k) };
    // test runs use a made-up screen so they never take a picture of the real desktop
    if (!app.isPackaged && process.env.MOSAIC_E2E_FAKE_SCREEN === '1') return fakeScreen(size.width, size.height);
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: size });
    const src = sources.find((s) => s.display_id === String(display.id)) ?? (sources.length === 1 ? sources[0] : undefined);
    if (!src || src.thumbnail.isEmpty()) {
      log.warn(`no screen picture for display ${display.id} (${sources.length} sources)`);
      return null;
    }
    return src.thumbnail;
  }

  private askForBox(display: Electron.Display, shot: NativeImage): Promise<SnipRect | null> {
    return new Promise((resolve) => {
      const b = display.bounds;
      const win = this.openWindow(
        {
          x: b.x, y: b.y, width: b.width, height: b.height,
          frame: false, resizable: false, movable: false, minimizable: false, maximizable: false,
          skipTaskbar: true, alwaysOnTop: true, enableLargerThanScreen: true, hasShadow: false,
          show: false, backgroundColor: '#000000', title: 'Mosaic screenshot'
        },
        '#snip'
      );
      win.setAlwaysOnTop(true, 'screen-saver');
      const id = win.webContents.id;
      let finished = false;
      const finish = (rect: SnipRect | null) => {
        if (finished) return;
        finished = true;
        this.snips.delete(id);
        if (!win.isDestroyed()) win.close();
        resolve(rect);
      };
      this.snips.set(id, { png: shot.toPNG(), done: finish });
      win.once('ready-to-show', () => {
        win.setBounds(b);
        win.show();
        win.focus();
      });
      win.on('closed', () => finish(null));
      win.on('blur', () => setTimeout(() => !win.isDestroyed() && !win.isFocused() && finish(null), 300));
    });
  }
}

/** A colourful test picture the size of the screen (stripes and a grid), used instead of the desktop in tests. */
function fakeScreen(w: number, h: number): NativeImage {
  const px = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const line = x % 80 === 0 || y % 80 === 0;
      px[i] = line ? 255 : Math.round((x / w) * 200);
      px[i + 1] = line ? 255 : Math.round((y / h) * 200);
      px[i + 2] = line ? 255 : 140;
      px[i + 3] = 255;
    }
  }
  return nativeImage.createFromBuffer(encodePng(w, h, px));
}
