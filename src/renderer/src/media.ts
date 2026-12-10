/** Adding pictures and web links to a board. */
import { assetUrl, type ImportedImage } from '@shared/api';
import { addElements, findFreeSpot, makeElement, snap } from '@shared/boardOps';
import type { BoardElement, ImageContent, LinkContent } from '@shared/model';
import { command, getBoard } from './store/boardStore';
import { ui, useUi } from './store/uiStore';
import { elementHeight } from './canvas/viewport';
import { addPaths } from './files/addFiles';

const IMAGE_W = 320;

export function imageSize(asset: string): Promise<{ w: number; h: number }> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ w: img.naturalWidth || 400, h: img.naturalHeight || 300 });
    img.onerror = () => resolve({ w: 400, h: 300 });
    img.src = assetUrl(asset);
  });
}

function grid() {
  const s = useUi.getState();
  return { size: s.gridSize, on: s.snapToGrid };
}

/** One undo step that adds a row of image cards starting at `at`. */
export async function addImageCards(assets: string[], at: { x: number; y: number }): Promise<string[]> {
  const board = getBoard();
  if (!board || !assets.length) return [];
  const sizes = await Promise.all(assets.map(imageSize));
  const g = grid();
  let x = at.x;
  const els: BoardElement[] = assets.map((asset, i) => {
    const s = sizes[i]!;
    const w = Math.round(Math.min(IMAGE_W, Math.max(80, s.w)));
    const content: ImageContent = { asset, caption: '', naturalW: s.w, naturalH: s.h, crop: null };
    const el = makeElement(board, { type: 'image', content: content as unknown as Record<string, unknown>, location: { x: 0, y: 0 } });
    el.size = { w, h: null };
    el.location.x = snap(x, g.size, g.on);
    el.location.y = snap(at.y, g.size, g.on);
    x += w + g.size;
    return el;
  });
  command(els.length > 1 ? `Add ${els.length} images` : 'Add image', (b) => addElements(b, els));
  ui().select(els.map((e) => e.id));
  return els.map((e) => e.id);
}

function reportSkipped(results: ImportedImage[]): void {
  const cloud = results.filter((r) => r.skipped === 'cloud').length;
  const other = results.filter((r) => r.skipped && r.skipped !== 'cloud').length;
  const parts: string[] = [];
  if (cloud) parts.push(`${cloud} online-only file${cloud > 1 ? 's' : ''} skipped (make ${cloud > 1 ? 'them' : 'it'} available offline first)`);
  if (other) parts.push(`${other} file${other > 1 ? 's' : ''} skipped (not a picture Mosaic can show, or too large)`);
  if (parts.length) ui().showToast(parts.join('. '));
}

export async function insertImagesFromPicker(at: { x: number; y: number }): Promise<void> {
  const res = await window.mosaic.assets.pickImages();
  reportSkipped(res);
  await addImageCards(res.flatMap((r) => (r.asset ? [r.asset] : [])), at);
}

const MIME_EXT: Record<string, string> = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/avif': 'avif',
  'image/bmp': 'bmp', 'image/svg+xml': 'svg'
};

/** Images from the clipboard (screenshots, "Copy image" in a browser). */
export async function pasteImageFiles(files: File[], at: { x: number; y: number }): Promise<boolean> {
  const imgs = files.filter((f) => MIME_EXT[f.type]);
  if (!imgs.length) return false;
  const assets: string[] = [];
  for (const f of imgs) {
    try {
      assets.push(await window.mosaic.assets.saveImage(new Uint8Array(await f.arrayBuffer()), MIME_EXT[f.type]!));
    } catch (err) {
      window.mosaic.app.log('warn', `paste image failed: ${String(err)}`);
    }
  }
  await addImageCards(assets, at);
  return assets.length > 0;
}

/**
 * Files dragged in from Explorer (or pasted after Ctrl+C in Explorer): folders and files become cards
 * that point at them; pictures are copied onto the board unless `picturesAsFiles` (Alt held).
 */
export async function dropFiles(files: File[], at: { x: number; y: number }, picturesAsFiles = false): Promise<void> {
  const paths = files.map((f) => window.mosaic.files.pathFor(f)).filter(Boolean);
  if (!paths.length) {
    // no path (e.g. dragged from a browser): fall back to reading the bytes
    await pasteImageFiles(files, at);
    return;
  }
  await addPaths(paths, at, { picturesAsFiles });
}

// ---------------- links ----------------
export function normalizeUrl(input: string): string | null {
  let s = input.trim();
  if (!s || /\s/.test(s)) return null;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) s = `https://${s}`;
  try {
    const u = new URL(s);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (!u.hostname.includes('.') && u.hostname !== 'localhost') return null;
    return u.toString();
  } catch {
    return null;
  }
}

export function isLinkText(text: string): boolean {
  const t = text.trim();
  return /^https?:\/\/\S+$/i.test(t);
}

export function addLinkCard(url: string, at: { x: number; y: number }, center = false): string | null {
  const board = getBoard();
  if (!board) return null;
  const host = new URL(url).hostname.replace(/^www\./, '');
  const content: LinkContent = { url, title: host, description: '', siteName: host, image: null, fetchedAt: null };
  const el = makeElement(board, { type: 'link', content: content as unknown as Record<string, unknown>, location: { x: 0, y: 0 } });
  const g = grid();
  el.location.x = snap(center ? at.x - el.size.w / 2 : at.x, g.size, g.on);
  el.location.y = snap(center ? at.y - 60 : at.y, g.size, g.on);
  command('Add link', (b) => addElements(b, [el]), { coalesceKey: `link:${el.id}` });
  ui().select([el.id]);
  void refreshLinkPreview(el.id);
  return el.id;
}

/** Fetches the preview in the background and folds it into the same undo step as adding the card. */
export async function refreshLinkPreview(id: string): Promise<void> {
  const el = getBoard()?.elements[id];
  if (!el || el.type !== 'link') return;
  const url = String(el.content.url ?? '');
  try {
    const p = await window.mosaic.links.preview(url);
    command('Link preview', (b) => {
      const e = b.elements[id];
      if (!e) return;
      Object.assign(e.content, { title: p.title, description: p.description, siteName: p.siteName, image: p.image, fetchedAt: p.fetchedAt });
    }, { coalesceKey: `link:${id}`, amend: true, origin: 'system' });
  } catch (err) {
    window.mosaic.app.log('info', `no preview for ${url}: ${String(err)}`);
  }
}

export function promptForLink(at: { x: number; y: number }): void {
  ui().set({
    prompt: {
      title: 'Add a link',
      placeholder: 'Paste or type a web address',
      onSubmit: (v) => {
        const url = normalizeUrl(v);
        if (!url) return ui().showToast('That doesn’t look like a web address');
        addLinkCard(url, at);
      }
    }
  });
}

/** Free spot near `at` for a card of the given size. */
export function spotNear(at: { x: number; y: number }, w: number, h: number) {
  const board = getBoard();
  return board ? findFreeSpot(board, w, h, at, elementHeight, grid().size * 2) : at;
}
