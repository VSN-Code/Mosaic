import type { DragEvent } from 'react';
import type { ElementType } from '@shared/model';
import { placeAtCenter } from '../actions';
import { NEW_ITEM_MIME } from '../canvas/Canvas';
import { Icon, type IconName } from './Icon';
import { onPhone } from '../platform';

const TOOLS: { type: ElementType; label: string; icon: IconName; key: string }[] = [
  { type: 'note', label: 'Note', icon: 'note', key: 'N' },
  { type: 'column', label: 'Column', icon: 'column', key: 'C' },
  { type: 'board', label: 'Board', icon: 'board', key: 'B' },
  { type: 'todo', label: 'To-do', icon: 'todo', key: 'T' },
  { type: 'heading', label: 'Heading', icon: 'heading', key: 'H' },
  { type: 'image', label: 'Image', icon: 'image', key: 'I' },
  { type: 'link', label: 'Link', icon: 'link', key: 'K' },
  { type: 'file', label: 'File', icon: 'file', key: '' },
  { type: 'folder', label: 'Folder', icon: 'folder', key: '' },
  { type: 'line', label: 'Line', icon: 'line', key: 'L' },
  { type: 'table', label: 'Table', icon: 'table', key: '' },
  { type: 'sketch', label: 'Sketch', icon: 'sketch', key: 'D' },
  { type: 'document', label: 'Document', icon: 'document', key: '' },
  { type: 'swatch', label: 'Colour', icon: 'swatch', key: '' },
  { type: 'comment', label: 'Comment', icon: 'comment', key: '' },
  { type: 'frame', label: 'Frame', icon: 'frame', key: 'F' }
];

/** Left toolbar: click to place in the middle of the screen, or drag onto the canvas. */
export function Toolbar() {
  return (
    <nav className="toolbar" aria-label="Add to board">
      {TOOLS.filter((t) => !onPhone() || (t.type !== 'file' && t.type !== 'folder')).map((t) => (
        <button
          key={t.type}
          type="button"
          className="tool"
          draggable
          data-testid={`tool-${t.type}`}
          title={`${t.label} — click or drag onto the board${t.key ? ` (${t.key})` : ''}`}
          aria-label={`Add ${t.label}`}
          onClick={() => void placeAtCenter(t.type)}
          onDragStart={(e: DragEvent) => {
            e.dataTransfer.setData(NEW_ITEM_MIME, t.type);
            e.dataTransfer.effectAllowed = 'copy';
          }}
        >
          <Icon name={t.icon} />
          <span>{t.label}</span>
        </button>
      ))}
    </nav>
  );
}
