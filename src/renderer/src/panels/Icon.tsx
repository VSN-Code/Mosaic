/** Small inline SVG icon set (no external icon font needed). */
export type IconName =
  | 'note' | 'column' | 'board' | 'back' | 'forward' | 'undo' | 'redo' | 'trash' | 'tray' | 'help' | 'fit' | 'plus' | 'minus' | 'check' | 'close'
  | 'todo' | 'heading' | 'swatch' | 'image' | 'link' | 'line' | 'table' | 'sketch' | 'document' | 'comment' | 'frame' | 'history' | 'lock' | 'file' | 'folder' | 'settings' | 'search' | 'chevron'
  | 'preset' | 'share' | 'more' | 'palette' | 'camera' | 'bell' | 'focus' | 'backlink' | 'capture' | 'progress' | 'spark';

const PATHS: Record<IconName, string> = {
  note: 'M5 4h14v12l-4 4H5z M15 20v-4h4',
  column: 'M4 4h7v16H4z M13 4h7v10h-7z',
  board: 'M4 5h16v14H4z M4 9h16 M9 9v10',
  back: 'M15 5l-7 7 7 7',
  forward: 'M9 5l7 7-7 7',
  undo: 'M9 7L4 12l5 5 M4 12h11a5 5 0 0 1 0 10h-3',
  redo: 'M15 7l5 5-5 5 M20 12H9a5 5 0 0 0 0 10h3',
  trash: 'M4 7h16 M9 7V4h6v3 M6 7l1 13h10l1-13',
  tray: 'M4 13l2-8h12l2 8v6H4z M4 13h5l1 2h4l1-2h5',
  help: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14 M12 17h.01',
  fit: 'M4 9V4h5 M20 9V4h-5 M4 15v5h5 M20 15v5h-5',
  plus: 'M12 5v14 M5 12h14',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14z M20 20l-4.2-4.2',
  chevron: 'M9 6l6 6-6 6',
  preset: 'M4 4h7v7H4z M13 4h7v4h-7z M13 10h7v10h-7z M4 13h7v7H4z',
  share: 'M12 15V3 M7 8l5-5 5 5 M5 13v7h14v-7',
  more: 'M6 12h.01 M12 12h.01 M18 12h.01',
  palette: 'M12 3a9 9 0 1 0 0 18c1.1 0 1.7-.9 1.4-1.9l-.3-.9c-.4-1.1.4-2.2 1.6-2.2H17a4 4 0 0 0 4-4c0-5-4-9-9-9z M7.5 11h.01 M10 7h.01 M14.5 7h.01 M17 11h.01',
  minus: 'M5 12h14',
  camera: 'M4 8h3l2-3h6l2 3h3v11H4z M12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z',
  bell: 'M6 16V11a6 6 0 0 1 12 0v5l2 2H4z M10 20a2 2 0 0 0 4 0',
  focus: 'M4 9V4h5 M20 9V4h-5 M4 15v5h5 M20 15v5h-5 M10 12h4',
  backlink: 'M9 15l-4-4 4-4 M5 11h9a5 5 0 0 1 0 10h-2',
  capture: 'M12 5v10 M8 11l4 4 4-4 M4 15v4h16v-4',
  progress: 'M4 18V6 M4 18h16 M8 14v-3 M12 14V8 M16 14v-5',
  spark: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z M19 15.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z',
  check: 'M5 12l5 5 9-10',
  close: 'M6 6l12 12 M18 6L6 18',
  todo: 'M4 6l2 2 3-3 M12 7h8 M4 13l2 2 3-3 M12 14h8 M12 20h8 M5 20h3',
  heading: 'M6 4v16 M18 4v16 M6 12h12',
  swatch: 'M12 3a9 9 0 1 0 0 18c1.2 0 2-.8 2-2 0-.6-.3-1-.6-1.4-.3-.4-.5-.8-.5-1.3 0-1.1.9-1.8 2-1.8H17a4 4 0 0 0 4-4c0-4.2-4-7.5-9-7.5z M7.5 11.5h.01 M10 7.5h.01 M14.5 7.5h.01',
  image: 'M4 5h16v14H4z M4 16l5-5 4 4 2-2 5 5 M15 9.5h.01',
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1 M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  line: 'M5 19L19 5 M12 5h7v7',
  table: 'M4 5h16v14H4z M4 10h16 M4 15h16 M10 5v14',
  sketch: 'M4 18c3-6 5 2 8-4s5-6 8-2 M15 4l5 5-9 9H6v-5z',
  document: 'M6 3h8l4 4v14H6z M14 3v4h4 M9 12h6 M9 16h6',
  comment: 'M4 5h16v11H9l-5 4z',
  frame: 'M7 3v18 M17 3v18 M3 7h18 M3 17h18',
  history: 'M3 12a9 9 0 1 0 3-6.7 M3 4v5h5 M12 7v5l3 3',
  lock: 'M6 11h12v9H6z M8 11V8a4 4 0 0 1 8 0v3',
  file: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z M14 3v5h5',
  folder: 'M3.5 7.5a2 2 0 0 1 2-2h4l2 2.2h7a2 2 0 0 1 2 2v7.8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z',
  settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z'
};

export function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={PATHS[name]} />
    </svg>
  );
}
