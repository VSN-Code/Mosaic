/**
 * Runs in the hidden export window: shows one board with the normal cards (no toolbars), then steps
 * the view across it so the main process can capture each piece and stitch the picture together.
 */
import { useEffect } from 'react';
import { canvasItems } from '@shared/boardOps';
import type { ExportJob } from '@shared/api';
import { setReadOnly, useBoardStore } from '../store/boardStore';
import { loadSettings } from '../store/settingsStore';
import { initThemes } from '../themes/themeState';
import { loadCoverMap } from '../files/covers';
import { Canvas } from '../canvas/Canvas';
import { setExportMode } from '../canvas/CanvasItem';
import { elementHeight, setViewport, zoomToFit } from '../canvas/viewport';

const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Waits until the cards are drawn and their pictures have loaded (or a few seconds pass). */
async function settle(extra = 60): Promise<void> {
  await frame();
  await frame();
  await document.fonts.ready;
  const imgs = [...document.querySelectorAll('img')].filter((i) => !i.complete);
  await Promise.race([
    Promise.all(imgs.map((i) => new Promise<void>((r) => {
      i.addEventListener('load', () => r(), { once: true });
      i.addEventListener('error', () => r(), { once: true });
    }))),
    sleep(4000)
  ]);
  await sleep(extra);
  await frame();
}

/** The area covered by the board's cards (world units). */
function boardBounds(): { x: number; y: number; w: number; h: number } | null {
  const board = useBoardStore.getState().board;
  if (!board) return null;
  const items = canvasItems(board);
  if (!items.length) return null;
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const e of items) {
    x1 = Math.min(x1, e.location.x);
    y1 = Math.min(y1, e.location.y);
    x2 = Math.max(x2, e.location.x + e.size.w);
    y2 = Math.max(y2, e.location.y + (e.size.h ?? elementHeight(e.id)));
  }
  const pad = 48;
  return { x: x1 - pad, y: y1 - pad, w: x2 - x1 + pad * 2, h: y2 - y1 + pad * 2 };
}

async function run(job: ExportJob): Promise<void> {
  await useBoardStore.getState().open(job.boardId);
  // first everything at once, so every card is measured
  await frame();
  zoomToFit();
  await settle(700);
  const b = boardBounds();
  if (!b) throw new Error('The board is empty.');
  const zoom = Math.min(1, Math.sqrt(job.maxPixels / (b.w * b.h)));
  const W = Math.max(1, Math.ceil(b.w * zoom));
  const H = Math.max(1, Math.ceil(b.h * zoom));
  for (let ty = 0; ty * job.tileH < H; ty++) {
    for (let tx = 0; tx * job.tileW < W; tx++) {
      setViewport({ zoom, x: -b.x * zoom - tx * job.tileW, y: -b.y * zoom - ty * job.tileH });
      await settle();
      await window.mosaic.exportView.capture({
        x: tx * job.tileW,
        y: ty * job.tileH,
        w: Math.min(job.tileW, W - tx * job.tileW),
        h: Math.min(job.tileH, H - ty * job.tileH)
      });
    }
  }
  window.mosaic.exportView.finish(true, { w: W, h: H });
}

let started = false;

export function ExportView() {
  const board = useBoardStore((s) => s.board);
  useEffect(() => {
    // (React's development mode runs effects twice; the export must run once)
    if (started) return;
    started = true;
    setReadOnly(true);
    setExportMode(true);
    (async () => {
      await loadSettings();
      await initThemes();
      await loadCoverMap();
      const job = await window.mosaic.exportView.job();
      if (job) await run(job);
    })().catch((err: unknown) => window.mosaic.exportView.finish(false, null, String((err as Error)?.message ?? err)));
  }, []);
  return (
    <div className="app export-mode">
      <main className="stage">{board ? <Canvas key={board.id} /> : null}</main>
    </div>
  );
}
