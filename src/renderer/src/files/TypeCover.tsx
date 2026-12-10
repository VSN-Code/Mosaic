/** Generic covers: a themed icon and gradient per kind of file, with the extension shown large. */
import { memo } from 'react';
import { CATEGORY_LABEL, fileCategory, type FileCategory } from '@shared/fileTypes';

export const CATEGORY_COLORS: Record<FileCategory, [string, string]> = {
  video: ['#ff6a5c', '#b3194f'],
  audio: ['#a774ff', '#4f36c9'],
  image: ['#2ec5a5', '#17708f'],
  blend: ['#ffa04a', '#d4541f'],
  model3d: ['#ffc15a', '#b5661a'],
  pdf: ['#ff6161', '#9c1428'],
  doc: ['#5a95ff', '#2441ad'],
  sheet: ['#3fcb82', '#147245'],
  slides: ['#ff9147', '#c8441a'],
  code: ['#41506a', '#191f2b'],
  archive: ['#cfa970', '#775428'],
  exe: ['#7484ff', '#363b9e'],
  font: ['#9c978c', '#4a4740'],
  project: ['#8a6bff', '#2a1d75'],
  mod: ['#5ad66b', '#1d6a36'],
  text: ['#848e9b', '#434b56'],
  generic: ['#626875', '#33373f']
};

/** The theme's colours for a kind of file (for pictures drawn in code). */
export function coverColors(cat: FileCategory): [string, string] {
  const st = getComputedStyle(document.documentElement);
  const [a, b] = CATEGORY_COLORS[cat];
  return [st.getPropertyValue(`--cover-${cat}-a`).trim() || a, st.getPropertyValue(`--cover-${cat}-b`).trim() || b];
}

const S = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

/** Simple line icons, drawn on a 24×24 grid. */
export function TypeIcon({ cat, size = 24 }: { cat: FileCategory | 'folder'; size?: number }) {
  let body: React.ReactNode;
  switch (cat) {
    case 'video':
      body = (<><rect x="3" y="5" width="18" height="14" rx="2.5" {...S} /><path d="M10 9.2v5.6l4.8-2.8z" {...S} /></>);
      break;
    case 'audio':
      body = (<><path d="M9 18V6l10-2v12" {...S} /><circle cx="6.5" cy="18" r="2.5" {...S} /><circle cx="16.5" cy="16" r="2.5" {...S} /></>);
      break;
    case 'image':
      body = (<><rect x="3" y="4" width="18" height="16" rx="2.5" {...S} /><circle cx="8.5" cy="9" r="1.8" {...S} /><path d="M21 15.5l-5-5L5 20" {...S} /></>);
      break;
    case 'blend':
      body = (<><circle cx="13" cy="13" r="6.5" {...S} /><circle cx="13" cy="13" r="2.4" {...S} /><path d="M7.5 8.6L3 5.5M9 7.2L7.6 3.6M6.8 10.4H2.6" {...S} /></>);
      break;
    case 'model3d':
      body = (<><path d="M12 2.8l8 4.6v9.2l-8 4.6-8-4.6V7.4z" {...S} /><path d="M4 7.4l8 4.6 8-4.6M12 12v9.2" {...S} /></>);
      break;
    case 'pdf':
    case 'doc':
    case 'text':
    case 'generic':
      body = (
        <>
          <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" {...S} />
          <path d="M14 3v5h5" {...S} />
          {cat !== 'generic' && <path d="M8.5 12.5h7M8.5 16h5" {...S} />}
        </>
      );
      break;
    case 'sheet':
      body = (<><rect x="3.5" y="4" width="17" height="16" rx="2" {...S} /><path d="M3.5 9.5h17M3.5 14.8h17M9.5 9.5V20" {...S} /></>);
      break;
    case 'slides':
      body = (<><rect x="3" y="4" width="18" height="12" rx="2" {...S} /><path d="M12 16v4M8.5 20h7M7.5 12.5l3-3 2.5 2 3.5-3.5" {...S} /></>);
      break;
    case 'code':
      body = (<><path d="M8.5 7.5L4 12l4.5 4.5M15.5 7.5L20 12l-4.5 4.5M13.4 5.5l-2.8 13" {...S} /></>);
      break;
    case 'archive':
      body = (<><rect x="4" y="3.5" width="16" height="17" rx="2" {...S} /><path d="M12 3.5v2M12 7.5v2M12 11.5v2" {...S} /><rect x="10.3" y="14" width="3.4" height="3.6" rx="1" {...S} /></>);
      break;
    case 'exe':
      body = (<><rect x="3" y="4.5" width="18" height="15" rx="2.5" {...S} /><path d="M3 9h18M6.5 6.8h.01M9 6.8h.01M8 13l2.5 2L8 17M12.5 17h3.5" {...S} /></>);
      break;
    case 'font':
      body = (<><path d="M3.5 19L8.5 5h1l5 14M5.4 14h7.2M15.5 12.4a3 3 0 1 1 0 4.6M20.5 10.5V19" {...S} /></>);
      break;
    case 'project':
      body = (<><path d="M12 3.5l8.5 4.5L12 12.5 3.5 8z" {...S} /><path d="M3.5 12L12 16.5l8.5-4.5M3.5 16L12 20.5l8.5-4.5" {...S} /></>);
      break;
    case 'mod':
      body = (<><path d="M9.5 4h-4A1.5 1.5 0 0 0 4 5.5v4a2.2 2.2 0 1 1 0 4.4v4.6A1.5 1.5 0 0 0 5.5 20h4.6a2.2 2.2 0 1 1 4.4 0h4A1.5 1.5 0 0 0 20 18.5v-4a2.2 2.2 0 1 0 0-4.4V5.5A1.5 1.5 0 0 0 18.5 4h-4.6a2.2 2.2 0 1 0-4.4 0z" {...S} /></>);
      break;
    case 'folder':
      body = (<path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2.2h7a2 2 0 0 1 2 2v7.8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" {...S} />);
      break;
  }
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className="type-icon">
      {body}
    </svg>
  );
}

export const TypeCover = memo(function TypeCover({ ext, compact }: { ext: string; compact?: boolean }) {
  const cat = fileCategory(ext);
  const [a, b] = CATEGORY_COLORS[cat];
  const ca = `var(--cover-${cat}-a, ${a})`;
  const cb = `var(--cover-${cat}-b, ${b})`;
  const label = ext ? ext.toUpperCase() : CATEGORY_LABEL[cat].toUpperCase();
  return (
    <div
      className={`type-cover ${compact ? 'compact' : ''}`}
      style={{ background: `radial-gradient(120% 90% at 15% 10%, ${ca} 0%, ${cb} 70%, ${cb} 100%)` }}
      data-category={cat}
      aria-label={`${CATEGORY_LABEL[cat]} (${label})`}
    >
      <TypeIcon cat={cat} size={compact ? 18 : 34} />
      {!compact && <span className={`type-ext ${label.length > 5 ? 'long' : ''}`}>{label.slice(0, 8)}</span>}
    </div>
  );
});
