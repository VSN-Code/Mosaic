/**
 * Changing any board from anywhere (the "Due soon" list, quick capture…): the open board changes
 * through `command` so Undo works; another board is loaded, changed and saved straight away.
 */
import type { Board } from '@shared/model';
import { command, getBoard, useBoardStore } from './store/boardStore';

export async function editBoard(boardId: string, label: string, fn: (b: Board) => void): Promise<void> {
  if (getBoard()?.id === boardId) {
    command(label, fn);
    // save now so lists built from saved boards (Due soon, backlinks) catch up straight away
    await useBoardStore.getState().flush();
    return;
  }
  const b = await window.mosaic.workspace.loadBoard(boardId);
  fn(b);
  b.updatedAt = new Date().toISOString();
  useBoardStore.getState().setSummary(await window.mosaic.workspace.saveBoard(b));
}
