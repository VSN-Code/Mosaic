import { useEffect, useRef } from 'react';
import { removeElements } from '@shared/boardOps';
import type { BoardElement } from '@shared/model';
import { command, getBoard } from '../store/boardStore';

/** When editing ends and the card is still empty, remove it (like Milanote does with empty notes). */
export function useRemoveIfEmptyOnExit(id: string, editing: boolean, isEmpty: (el: BoardElement) => boolean): void {
  const was = useRef(editing);
  const check = useRef(isEmpty);
  check.current = isEmpty;
  useEffect(() => {
    if (was.current && !editing) {
      const current = getBoard()?.elements[id];
      if (current && check.current(current)) command('Remove empty card', (b) => void removeElements(b, [id]));
    }
    was.current = editing;
  }, [editing, id]);
}
