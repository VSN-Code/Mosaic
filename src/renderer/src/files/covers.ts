/** Custom covers: a card's own cover wins, then a cover set "everywhere" for its path. */
import { create } from 'zustand';
import { updateElement } from '@shared/boardOps';
import type { CoverRef } from '@shared/model';
import { toAlias } from '@shared/pathRoots';
import { command, getBoard } from '../store/boardStore';
import { ui } from '../store/uiStore';
import { settings, useSettings } from '../store/settingsStore';

const useCoverMap = create<{ map: Record<string, CoverRef>; loaded: boolean }>(() => ({ map: {}, loaded: false }));

export async function loadCoverMap(): Promise<void> {
  const map = await window.mosaic.covers.all();
  useCoverMap.setState({ map, loaded: true });
}

export const coverKey = (path: string) => toAlias(path, settings().pathRoots).toLowerCase();

export async function setCoverEverywhere(path: string, cover: CoverRef | null): Promise<void> {
  const map = await window.mosaic.covers.set(coverKey(path), cover);
  useCoverMap.setState({ map });
}

export function coverEverywhere(path: string | null): CoverRef | null {
  if (!path) return null;
  return useCoverMap.getState().map[coverKey(path)] ?? null;
}

export function useCoverFor(own: CoverRef | null | undefined, path: string | null): CoverRef | null {
  const roots = useSettings((s) => s.pathRoots);
  const shared = useCoverMap((s) => (path ? s.map[toAlias(path, roots).toLowerCase()] : undefined));
  return own ?? shared ?? null;
}

/** Sets (or clears) the cover of a file, folder or board card. */
export function setCardCover(id: string, cover: CoverRef | null): void {
  command(cover ? 'Set cover' : 'Reset cover', (b) => updateElement(b, id, { content: { cover } }));
}

export async function coverFromPicker(id: string): Promise<void> {
  const res = await window.mosaic.assets.pickImages();
  const asset = res.find((r) => r.asset)?.asset;
  if (asset) setCardCover(id, { asset, fit: 'cover' });
  else if (res.length) ui().showToast('That picture couldn’t be used');
}

export async function coverFromClipboard(id: string): Promise<void> {
  try {
    for (const item of await navigator.clipboard.read()) {
      const type = item.types.find((t) => t.startsWith('image/'));
      if (!type) continue;
      const blob = await item.getType(type);
      const ext = type === 'image/jpeg' ? 'jpg' : type.split('/')[1]!.replace('svg+xml', 'svg');
      const asset = await window.mosaic.assets.saveImage(new Uint8Array(await blob.arrayBuffer()), ext);
      setCardCover(id, { asset, fit: 'cover' });
      return;
    }
  } catch {
    // fall through
  }
  ui().showToast('There’s no picture on the clipboard');
}

/** Pictures already on this board, for "use a picture from this board". */
export function boardPictures(): string[] {
  const board = getBoard();
  if (!board) return [];
  const seen = new Set<string>();
  for (const el of Object.values(board.elements)) {
    const a = el.type === 'image' ? el.content.asset : el.type === 'link' ? el.content.image : null;
    if (typeof a === 'string' && a) seen.add(a);
  }
  return [...seen];
}
