import { useSyncExternalStore } from 'react';
import { measuredHeights } from '../store/uiStore';

let version = 0;
let scheduled = false;
const listeners = new Set<() => void>();

function bump() {
  if (scheduled) return;
  scheduled = true;
  requestAnimationFrame(() => {
    scheduled = false;
    version++;
    listeners.forEach((l) => l());
  });
}

/** One shared ResizeObserver records each canvas card's real height (in world units). */
const observer = new ResizeObserver((entries) => {
  let changed = false;
  for (const entry of entries) {
    const node = entry.target as HTMLElement;
    const id = node.dataset.eid;
    if (!id) continue;
    const h = node.offsetHeight;
    if (measuredHeights.get(id) !== h) {
      measuredHeights.set(id, h);
      changed = true;
    }
  }
  if (changed) bump();
});

export function observeHeight(node: HTMLElement | null, prev: HTMLElement | null): void {
  if (prev) observer.unobserve(prev);
  if (node) observer.observe(node);
}

/** Re-renders the caller when any card's measured height changes (lines and comments need this). */
export function useHeightsVersion(): number {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => version
  );
}
