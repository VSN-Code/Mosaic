/**
 * In the main window: puts what quick capture sends onto its board's Unsorted panel, and screenshots
 * onto the open board. The open board changes through `command` (so Undo works); a board that isn't
 * open is loaded, changed and saved directly.
 */
import type { CapturePayload, CaptureResult } from '@shared/api';
import { addElements, addToUnsorted, makeElement, snap } from '@shared/boardOps';
import type { Board, BoardElement, ImageContent, LinkContent } from '@shared/model';
import { command, getBoard, useBoardStore } from '../store/boardStore';
import { ui } from '../store/uiStore';
import { worldCenter } from '../canvas/viewport';
import { imageSize, isLinkText, normalizeUrl, refreshLinkPreview } from '../media';
import { fileContent, folderContent } from '../files/addFiles';
import { textToHtml } from '../lib/markdown';

const IMAGE_W = 320;

/** Cards for the captured items (built against `board` only for their stacking order). */
export async function captureElements(board: Board, p: CapturePayload): Promise<BoardElement[]> {
  const els: BoardElement[] = [];
  const text = p.text.trim();
  if (text) {
    const url = isLinkText(text) || /^www\.\S+\.\S+$/i.test(text) ? normalizeUrl(text) : null;
    if (url) {
      const content: LinkContent = { url, title: '', description: '', siteName: '', image: null, fetchedAt: null };
      els.push(makeElement(board, { type: 'link', content: content as unknown as Record<string, unknown> }));
    } else {
      els.push(makeElement(board, { type: 'note', content: { html: textToHtml(text) } }));
    }
  }
  for (const asset of p.images) {
    const s = await imageSize(asset).catch(() => ({ w: 0, h: 0 }));
    const content: ImageContent = { asset, caption: '', naturalW: s.w, naturalH: s.h, crop: null };
    const el = makeElement(board, { type: 'image', content: content as unknown as Record<string, unknown> });
    el.size = { w: Math.round(Math.min(IMAGE_W, Math.max(80, s.w || IMAGE_W))), h: null };
    els.push(el);
  }
  if (p.paths.length) {
    const infos = await window.mosaic.files.info(p.paths);
    for (const info of infos) {
      if (info.kind === 'missing') continue;
      els.push(
        info.kind === 'folder'
          ? makeElement(board, { type: 'folder', content: folderContent(info) as unknown as Record<string, unknown> })
          : makeElement(board, { type: 'file', content: fileContent(info, null) as unknown as Record<string, unknown> })
      );
    }
  }
  return els;
}

export async function receiveCapture(p: CapturePayload): Promise<CaptureResult> {
  const st = useBoardStore.getState();
  const homeId = (await window.mosaic.workspace.current()).workspace.homeBoardId;
  const boardId = p.boardId && st.summaries[p.boardId] ? p.boardId : homeId;
  const open = getBoard();
  if (open?.id === boardId) {
    const els = await captureElements(open, p);
    if (!els.length) return { ok: false, boardTitle: open.title, count: 0, message: 'Nothing could be added.' };
    command('Quick capture', (b) => addToUnsorted(b, els));
    ui().set({ unsortedOpen: true });
    for (const e of els) if (e.type === 'link') void refreshLinkPreview(e.id);
    ui().showToast(`Added ${els.length === 1 ? 'one card' : `${els.length} cards`} to Unsorted`);
    return { ok: true, boardTitle: open.title, count: els.length };
  }
  const board = await window.mosaic.workspace.loadBoard(boardId);
  const els = await captureElements(board, p);
  if (!els.length) return { ok: false, boardTitle: board.title, count: 0, message: 'Nothing could be added.' };
  addToUnsorted(board, els);
  board.updatedAt = new Date().toISOString();
  const summary = await window.mosaic.workspace.saveBoard(board);
  st.setSummary(summary);
  return { ok: true, boardTitle: board.title, count: els.length };
}

/** A screenshot taken with the shortcut lands in the middle of the open board, selected. */
export async function receiveScreenshot(asset: string): Promise<void> {
  const board = getBoard();
  if (!board) return;
  const s = await imageSize(asset).catch(() => ({ w: IMAGE_W, h: IMAGE_W }));
  const w = Math.round(Math.min(560, Math.max(80, s.w)));
  const h = s.w ? Math.round((w * s.h) / s.w) : w;
  const c = worldCenter();
  const g = ui().gridSize;
  const content: ImageContent = { asset, caption: '', naturalW: s.w, naturalH: s.h, crop: null };
  const el = makeElement(board, { type: 'image', content: content as unknown as Record<string, unknown> });
  el.size = { w, h: null };
  el.location.x = snap(c.x - w / 2, g, true);
  el.location.y = snap(c.y - h / 2, g, true);
  command('Add screenshot', (b) => addElements(b, [el]));
  ui().select([el.id]);
}
