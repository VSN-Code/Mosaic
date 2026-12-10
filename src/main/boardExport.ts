/**
 * Board pictures: PNG, PDF and printing.
 *
 * A hidden window draws the board with the normal card components (so the export looks exactly like the
 * app) and moves its view across the board piece by piece; each piece is captured here and stitched
 * into one picture. PDF and printing then use that picture.
 */
import { BrowserWindow, ipcMain, nativeImage, type NativeImage } from 'electron';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { IPC, type ExportJob } from '@shared/api';
import { fileSafeName } from '@shared/presets';
import { pickSavePath } from './dialogs';
import { writeFileAtomic } from './fsutil';
import { createLogger } from './logger';

const log = createLogger('export');

/** Size of the hidden window = size of each captured piece. */
export const TILE_W = 1600;
export const TILE_H = 1200;
/** Largest picture made (pixels). */
export const MAX_PIXELS = 40_000_000;
const TIMEOUT_MS = 180_000;

interface Piece {
  x: number;
  y: number;
  img: NativeImage;
}

interface Job {
  boardId: string;
  pieces: Piece[];
  done: (r: { ok: boolean; width: number; height: number; message?: string }) => void;
}

export class BoardExporter {
  private jobs = new Map<number, Job>();

  constructor(
    private readonly tempDir: string,
    private readonly openWindow: (opts: Electron.BrowserWindowConstructorOptions, hash: string) => BrowserWindow
  ) {
    ipcMain.handle(IPC.exportViewJob, (e): ExportJob | null => {
      const job = this.jobs.get(e.sender.id);
      return job ? { boardId: job.boardId, tileW: TILE_W, tileH: TILE_H, maxPixels: MAX_PIXELS } : null;
    });
    ipcMain.handle(IPC.exportViewCapture, async (e, place: unknown) => {
      const job = this.jobs.get(e.sender.id);
      const p = place as { x: number; y: number; w: number; h: number } | null;
      if (!job || !p || ![p.x, p.y, p.w, p.h].every((n) => Number.isFinite(n) && n >= 0)) throw new Error('No export running');
      const w = Math.min(TILE_W, Math.round(p.w));
      const h = Math.min(TILE_H, Math.round(p.h));
      if (w < 1 || h < 1) return;
      let img = await e.sender.capturePage({ x: 0, y: 0, width: w, height: h });
      const size = img.getSize();
      if (size.width !== w || size.height !== h) img = img.resize({ width: w, height: h, quality: 'best' });
      job.pieces.push({ x: Math.round(p.x), y: Math.round(p.y), img });
    });
    ipcMain.on(IPC.exportViewFinish, (e, ok: unknown, size: unknown, message: unknown) => {
      const job = this.jobs.get(e.sender.id);
      const s = size as { w: number; h: number } | null;
      job?.done({
        ok: ok === true && !!s,
        width: Math.round(s?.w ?? 0),
        height: Math.round(s?.h ?? 0),
        message: typeof message === 'string' ? message.slice(0, 500) : undefined
      });
    });
  }

  /** Draws the board in a hidden window and returns it as one picture. */
  async render(boardId: string): Promise<NativeImage> {
    const win = this.openWindow({
      show: false,
      width: TILE_W,
      height: TILE_H,
      useContentSize: true,
      frame: false,
      paintWhenInitiallyHidden: true,
      skipTaskbar: true
    }, '#export');
    const id = win.webContents.id;
    try {
      const result = await new Promise<{ ok: boolean; width: number; height: number; message?: string }>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Drawing the board took too long.')), TIMEOUT_MS);
        this.jobs.set(id, {
          boardId,
          pieces: [],
          done: (r) => {
            clearTimeout(timer);
            resolve(r);
          }
        });
        win.webContents.once('render-process-gone', () => reject(new Error('The export window stopped unexpectedly.')));
      });
      if (!result.ok) throw new Error(result.message || 'The board couldn’t be drawn.');
      const job = this.jobs.get(id)!;
      return stitch(job.pieces, result.width, result.height);
    } finally {
      this.jobs.delete(id);
      if (!win.isDestroyed()) win.destroy();
    }
  }

  async image(parent: BrowserWindow | null, boardId: string, title: string, format: 'png' | 'pdf' | 'print'): Promise<string | null> {
    const name = fileSafeName(title, 'Board');
    let dest: string | null = null;
    if (format === 'png') dest = await pickSavePath(parent, `${name}.png`, [{ name: 'PNG picture', extensions: ['png'] }]);
    if (format === 'pdf') dest = await pickSavePath(parent, `${name}.pdf`, [{ name: 'PDF document', extensions: ['pdf'] }]);
    if (format !== 'print' && !dest) return null;
    const img = await this.render(boardId);
    const png = img.toPNG();
    log.info(`drew board ${boardId} as ${img.getSize().width}×${img.getSize().height}`);
    if (format === 'png') {
      await writeFileAtomic(dest!, png);
      return dest;
    }
    // PDF and printing show the picture in a small page of its own
    await fs.mkdir(this.tempDir, { recursive: true });
    const stamp = `${Date.now()}`;
    const pngFile = join(this.tempDir, `export-${stamp}.png`);
    const htmlFile = join(this.tempDir, `export-${stamp}.html`);
    const { width, height } = img.getSize();
    // PDF pages can be at most 200 inches on a side
    const scale = Math.min(1, 200 / (Math.max(width, height) / 96));
    const pageW = (width / 96) * scale;
    const pageH = (height / 96) * scale;
    const css = format === 'pdf'
      ? `@page { size: ${pageW}in ${pageH}in; margin: 0 } html, body { margin: 0 } img { display: block; width: ${pageW}in; height: ${pageH}in }`
      : '@page { margin: 10mm } html, body { margin: 0 } img { display: block; max-width: 100%; max-height: 100vh; margin: 0 auto; object-fit: contain }';
    await fs.writeFile(pngFile, png);
    await fs.writeFile(htmlFile, `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>${css}</style></head><body><img src="export-${stamp}.png"></body></html>`);
    const page = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, javascript: false } });
    try {
      await page.loadFile(htmlFile);
      if (format === 'pdf') {
        const pdf = await page.webContents.printToPDF({
          printBackground: true,
          pageSize: { width: pageW, height: pageH },
          margins: { top: 0, bottom: 0, left: 0, right: 0 },
          preferCSSPageSize: true
        });
        await writeFileAtomic(dest!, pdf);
        return dest;
      }
      await new Promise<void>((resolve, reject) => {
        page.webContents.print({ silent: false, printBackground: true }, (ok, reason) => {
          if (ok || reason === 'cancelled') resolve();
          else reject(new Error(`Printing didn’t work: ${reason}`));
        });
      });
      return null;
    } finally {
      if (!page.isDestroyed()) page.destroy();
      await fs.rm(pngFile, { force: true });
      await fs.rm(htmlFile, { force: true });
    }
  }
}

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Puts the captured pieces together into one picture. */
export function stitch(pieces: Piece[], width: number, height: number): NativeImage {
  if (width < 1 || height < 1) throw new Error('The board is empty.');
  if (width * height > MAX_PIXELS * 1.05) throw new Error('The picture would be too big.');
  const out = Buffer.alloc(width * height * 4);
  for (const p of pieces) {
    const { width: pw, height: ph } = p.img.getSize();
    const bmp = p.img.toBitmap();
    const w = Math.min(pw, width - p.x);
    const h = Math.min(ph, height - p.y);
    for (let row = 0; row < h; row++) {
      const src = row * pw * 4;
      bmp.copy(out, ((p.y + row) * width + p.x) * 4, src, src + w * 4);
    }
  }
  return nativeImage.createFromBitmap(out, { width, height });
}
