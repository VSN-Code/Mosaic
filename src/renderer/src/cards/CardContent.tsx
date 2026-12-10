import { memo } from 'react';
import type { BoardElement } from '@shared/model';
import { NoteBody } from './NoteCard';
import { BoardBody } from './BoardCard';
import { ColumnBody } from './ColumnCard';
import { TodoBody } from './TodoCard';
import { ImageBody, LinkBody } from './MediaCards';
import { TableBody } from './TableCard';
import { SketchBody } from './SketchCard';
import { CommentBody, DocumentBody } from './DocComment';
import { FrameBody, HeadingBody, SwatchBody } from './SimpleCards';
import { FileBody, FolderBody } from './FileCards';

/** Picks the right body for an element type. New types plug in here. */
export const CardContent = memo(function CardContent({ el, editing, inColumn }: { el: BoardElement; editing: boolean; inColumn?: boolean }) {
  switch (el.type) {
    case 'note':
      return <NoteBody el={el} editing={editing} />;
    case 'board':
      return <BoardBody el={el} />;
    case 'column':
      return inColumn ? null : <ColumnBody el={el} editing={editing} />;
    case 'todo':
      return <TodoBody el={el} editing={editing} />;
    case 'heading':
      return <HeadingBody el={el} editing={editing} />;
    case 'swatch':
      return <SwatchBody el={el} editing={editing} />;
    case 'image':
      return <ImageBody el={el} editing={editing} />;
    case 'link':
      return <LinkBody el={el} />;
    case 'frame':
      return <FrameBody el={el} editing={editing} />;
    case 'table':
      return <TableBody el={el} editing={editing} />;
    case 'sketch':
      return <SketchBody el={el} editing={editing} />;
    case 'document':
      return <DocumentBody el={el} />;
    case 'comment':
      return <CommentBody el={el} editing={editing} />;
    case 'file':
      return <FileBody el={el} />;
    case 'folder':
      return <FolderBody el={el} />;
    default:
      return <div className="rich empty-hint">{el.type} (available in a later version)</div>;
  }
});

/** Types that have an in-place edit mode (double-click / Enter). */
const EDITABLE = new Set(['note', 'column', 'todo', 'heading', 'swatch', 'table', 'sketch', 'comment', 'frame', 'image', 'line']);
export const isEditableType = (t: string) => EDITABLE.has(t);

/** CSS class that gives each card type its frame style. */
export function cardClass(el: BoardElement): string {
  return `card card-${el.type}`;
}
