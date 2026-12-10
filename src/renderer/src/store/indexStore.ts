/** Due dates, backlinks and progress across all boards, kept current from the main process. */
import { create } from 'zustand';
import type { IndexSnapshot } from '@shared/boardIndex';

export const useIndex = create<IndexSnapshot>(() => ({ progress: {}, backlinks: {}, dues: [] }));

let pending: Promise<void> | null = null;
export function refreshIndex(): Promise<void> {
  pending ??= window.mosaic.index
    .get()
    .then((snap) => useIndex.setState(snap, true))
    .catch((err: unknown) => window.mosaic.app.log('warn', `index: ${String(err)}`))
    .finally(() => (pending = null));
  return pending;
}

export function installIndex(): () => void {
  void refreshIndex();
  return window.mosaic.index.onChanged(() => void refreshIndex());
}
