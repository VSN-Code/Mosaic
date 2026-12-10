import { useShallow } from 'zustand/react/shallow';
import type { BoardElement } from '@shared/model';
import { useBoardStore } from '../store/boardStore';

export const useElement = (id: string): BoardElement | undefined => useBoardStore((s) => s.board?.elements[id]);

export function useColumnChildIds(columnId: string): string[] {
  return useBoardStore(
    useShallow((s) => {
      const els = s.board?.elements;
      if (!els) return [];
      return Object.values(els)
        .filter((e) => e.location.section === 'column' && e.location.parentId === columnId)
        .sort((a, b) => a.location.index - b.location.index)
        .map((e) => e.id);
    })
  );
}

export function useUnsortedIds(): string[] {
  return useBoardStore(
    useShallow((s) => {
      const els = s.board?.elements;
      if (!els) return [];
      return Object.values(els)
        .filter((e) => e.location.section === 'unsorted')
        .sort((a, b) => a.location.index - b.location.index)
        .map((e) => e.id);
    })
  );
}
