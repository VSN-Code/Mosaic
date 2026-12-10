import { memo, useMemo } from 'react';
import type { BoardElement } from '@shared/model';

/** Lightweight stand-in used when zoomed far out: just the card's first line, large. */
export const LodContent = memo(function LodContent({ el }: { el: BoardElement }) {
  const label = useMemo(() => {
    const c = el.content as Record<string, unknown>;
    const todoFirst = Array.isArray(c.items) ? String((c.items[0] as { text?: string } | undefined)?.text ?? '') : '';
    const tableFirst = Array.isArray(c.rows) ? String((c.rows as { t?: string }[][])[0]?.[0]?.t ?? '') : '';
    const raw =
      (typeof c.title === 'string' && c.title) ||
      (typeof c.html === 'string' && c.html) ||
      (typeof c.text === 'string' && c.text) ||
      todoFirst || tableFirst ||
      (typeof c.name === 'string' && c.name) || '';
    const firstBlock = raw.split(/<\/(?:p|h1|h2|h3|li)>/i)[0] ?? '';
    return firstBlock.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim().slice(0, 60);
  }, [el.content]);
  return <div className={`lod-label ${el.type === 'column' ? 'lod-column' : ''}`}>{label}</div>;
});
