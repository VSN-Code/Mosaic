/** File and folder cards: they point at things on disk and never change them. */
import { memo, useEffect, useMemo, useState } from 'react';
import { assetUrl, thumbUrl, type FolderEntry } from '@shared/api';
import type { BoardElement, CoverRef, FileContent, FolderContent } from '@shared/model';
import { cardPath } from '@shared/pathRoots';
import { CATEGORY_LABEL, fileCategory, formatBytes } from '@shared/fileTypes';
import { useSettings } from '../store/settingsStore';
import { ui, useUi } from '../store/uiStore';
import { useFileInfo, useFolderListing, useFolderPeek, useFolderSummary, useFolderWatch, useThumb } from '../files/fileData';
import { makeThumb } from '../files/makeThumbs';
import { TypeCover, TypeIcon } from '../files/TypeCover';
import { openFolder, openPath } from '../files/fileActions';
import { useCoverFor } from '../files/covers';
import { HoverPreview } from '../files/HoverPreview';
import { isExportMode } from '../canvas/CanvasItem';
import { command } from '../store/boardStore';
import { updateElement } from '@shared/boardOps';

const dateFmt = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
export const shortDate = (iso: string | null) => (iso ? dateFmt.format(new Date(iso)) : '');

/** A real thumbnail if there is one (made on demand), else null. */
function useRealThumb(path: string | null, ext: string, size: number | null, allowed: boolean): string | null {
  const t = useThumb(allowed ? path : null);
  const done = !!t && !t.loading && t.at > 0;
  const name = t?.value ?? null;
  useEffect(() => {
    if (allowed && path && done && !name) makeThumb(path, ext, size);
  }, [allowed, path, done, name, ext, size]);
  return name;
}

/**
 * Thumbnails are only asked for once the card is big enough on screen to show one (zoomed far out, a
 * board of hundreds of files shows type covers and stays quick). Once loaded, a thumbnail stays.
 */
function useBigEnough(width: number): boolean {
  const big = useUi((s) => isExportMode() || s.viewport.zoom * width >= 70);
  const [seen, setSeen] = useState(big);
  useEffect(() => {
    if (big) setSeen(true);
  }, [big]);
  return big || seen;
}

function Cover({ path, ext, size, cloud, custom, width }: { path: string | null; ext: string; size: number | null; cloud: boolean; custom: CoverRef | null; width: number }) {
  const visible = useBigEnough(width);
  const thumb = useRealThumb(path, ext, size, !custom && !cloud && visible);
  if (custom) return <img className="file-cover-img" src={assetUrl(custom.asset)} alt="" draggable={false} decoding="async" style={{ objectFit: custom.fit }} />;
  if (thumb) return <img className="file-cover-img" src={thumbUrl(thumb)} alt="" draggable={false} decoding="async" />;
  return <TypeCover ext={ext} />;
}

function RootMissing({ root }: { root: string }) {
  return (
    <button className="file-problem no-drag" onClick={() => ui().set({ rootPrompt: root })}>
      Where is {root} on this PC?
    </button>
  );
}

export const FileBody = memo(function FileBody({ el }: { el: BoardElement }) {
  const c = el.content as unknown as FileContent;
  const roots = useSettings((s) => s.pathRoots);
  const hoverOn = useSettings((s) => s.hoverPreviews);
  const { path, unknownRoot } = cardPath(c, roots);
  const info = useFileInfo(unknownRoot ? null : path)?.value;
  const missing = info?.kind === 'missing';
  const cloud = info?.cloud ?? false;
  const customCover = useCoverFor(c.cover, path);
  const size = info && !missing ? info.size : c.size;
  const mtime = info && !missing ? info.mtime : c.mtime;
  const cat = fileCategory(c.ext);
  return (
    <div className={`file-card ${missing ? 'missing' : ''} ${cloud ? 'cloud' : ''}`} title={path ?? c.alias}>
      <div className="file-cover" style={customCover?.fit === 'contain' ? { background: 'var(--surface-2)' } : undefined}>
        <Cover path={missing ? null : path} ext={c.ext} size={size} cloud={cloud || missing} custom={customCover} width={el.size.w} />
        {hoverOn && path && !missing && !cloud && <HoverPreview path={path} ext={c.ext} />}
        <span className="file-badge">{c.ext ? c.ext.toUpperCase() : CATEGORY_LABEL[cat]}</span>
        {cloud && (
          <span className="file-cloud" title="Only in the cloud (OneDrive). Mosaic won’t download it.">
            <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden><path d="M7 18h10a4 4 0 0 0 .5-8 6 6 0 0 0-11.5 1.5A3.3 3.3 0 0 0 7 18z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" /></svg>
          </span>
        )}
      </div>
      <div className="file-meta">
        <div className="file-name">{c.name || c.alias}</div>
        {unknownRoot ? (
          <RootMissing root={unknownRoot} />
        ) : missing ? (
          <button className="file-problem no-drag" onClick={() => ui().set({ relinkId: el.id })}>
            Can’t find it · Relink…
          </button>
        ) : (
          <div className="file-sub">
            {[formatBytes(size), shortDate(mtime), c.shortcut ? 'via shortcut' : ''].filter(Boolean).join(' · ')}
          </div>
        )}
      </div>
    </div>
  );
});

// ---------------- folders ----------------
/** Kinds worth peeking at, best-looking first. */
const PEEK_ORDER = ['image', 'video', 'blend', 'pdf', 'project', 'model3d', 'audio'];

export function EntryThumb({ entry, big }: { entry: FolderEntry; big?: boolean }) {
  const thumb = useRealThumb(entry.kind === 'file' && !entry.cloud ? entry.path : null, entry.ext, entry.size, entry.kind === 'file' && !entry.cloud);
  if (entry.kind === 'folder') {
    return (
      <div className="entry-thumb folder">
        <TypeIcon cat="folder" size={big ? 30 : 16} />
      </div>
    );
  }
  if (thumb) return <img className="entry-thumb" src={thumbUrl(thumb)} alt="" draggable={false} loading="lazy" decoding="async" />;
  return <TypeCover ext={entry.ext} compact />;
}

const MAX_SHOWN = 300;

function EntryList({ entries, view, total }: { entries: FolderEntry[]; view: 'list' | 'grid'; total: number }) {
  const shown = entries.slice(0, MAX_SHOWN);
  return (
    <div
      className={`folder-entries ${view} no-drag`}
      onWheel={(e) => e.stopPropagation()}
      data-testid="folder-entries"
    >
      {shown.map((en) => (
        <div
          key={en.path}
          className={`folder-entry ${en.cloud ? 'cloud' : ''}`}
          title={`${en.name}${en.kind === 'file' ? ` · ${formatBytes(en.size)}` : ''}\nDouble-click to open · drag onto the board to add it`}
          draggable
          onDragStart={(e) => {
            e.dataTransfer.setData(PATHS_MIME, JSON.stringify([en.path]));
            e.dataTransfer.effectAllowed = 'copy';
          }}
          onDoubleClick={(e) => {
            e.stopPropagation();
            if (en.kind === 'folder') openFolder(en.path);
            else void openPath(en.path);
          }}
        >
          <EntryThumb entry={en} big={view === 'grid'} />
          <span className="entry-name">{en.name}</span>
          {view === 'list' && <span className="entry-size">{en.kind === 'file' ? formatBytes(en.size) : ''}</span>}
        </div>
      ))}
      {!entries.length && <div className="folder-empty">{total ? '' : 'Nothing here'}</div>}
      {total > shown.length && <div className="folder-more">and {total - shown.length} more…</div>}
    </div>
  );
}

/** Data type used when dragging an item out of a folder card onto the board. */
export const PATHS_MIME = 'application/x-mosaic-paths';

function Peek({ path, entries, filtered }: { path: string | null; entries: FolderEntry[]; filtered: boolean }) {
  // a smart folder shows its own matches; a plain folder shows the best pictures from inside (even a few folders down)
  const deep = useFolderPeek(filtered ? null : path)?.value;
  const picks = useMemo(
    () =>
      filtered
        ? entries
            .filter((e) => e.kind === 'file' && !e.cloud && PEEK_ORDER.includes(fileCategory(e.ext)))
            .sort((a, b) => PEEK_ORDER.indexOf(fileCategory(a.ext)) - PEEK_ORDER.indexOf(fileCategory(b.ext)))
            .slice(0, 4)
        : (deep ?? []),
    [entries, deep, filtered]
  );
  return (
    <div className="folder-peek">
      <svg className="folder-shape" viewBox="0 0 240 150" preserveAspectRatio="none" aria-hidden>
        <path d="M0 14a10 10 0 0 1 10-10h62l14 14h144a10 10 0 0 1 10 10v112a10 10 0 0 1-10 10H10a10 10 0 0 1-10-10z" />
      </svg>
      {picks.length ? (
        <div className={`peek-grid n${picks.length}`}>
          {picks.map((p) => (
            <EntryThumb key={p.path} entry={p} />
          ))}
        </div>
      ) : (
        <div className="peek-empty">
          <TypeIcon cat="folder" size={40} />
        </div>
      )}
    </div>
  );
}

export const FolderBody = memo(function FolderBody({ el }: { el: BoardElement }) {
  const c = el.content as unknown as FolderContent;
  const roots = useSettings((s) => s.pathRoots);
  const { path, unknownRoot } = cardPath(c, roots);
  const info = useFileInfo(unknownRoot ? null : path)?.value;
  const ok = info?.kind === 'folder';
  const missing = info?.kind === 'missing' || info?.kind === 'file';
  useFolderWatch(ok ? path : null);
  const listing = useFolderListing(ok ? path : null, c.filter);
  const summary = useFolderSummary(ok && !c.filter ? path : null)?.value;
  const customCover = useCoverFor(c.cover, path);
  const entries = listing?.value?.entries ?? [];
  const total = listing?.value?.total ?? 0;
  const set = (patch: Partial<FolderContent>) =>
    command(patch.expanded !== undefined ? (patch.expanded ? 'Expand folder' : 'Collapse folder') : 'Folder view', (b) =>
      updateElement(b, el.id, { content: patch })
    );

  let sub: string;
  if (!ok) sub = '';
  else if (!listing?.value) sub = 'Looking inside…';
  else {
    const items = `${total} ${c.filter ? (total === 1 ? 'match' : 'matches') : total === 1 ? 'item' : 'items'}`;
    sub = summary ? `${items} · ${formatBytes(summary.bytes)}${summary.partial ? '+' : ''}` : `${items} · counting…`;
  }

  return (
    <div className={`folder-card ${missing ? 'missing' : ''} ${c.expanded ? 'expanded' : ''}`} title={path ?? c.alias}>
      {customCover && !c.expanded ? (
        <div className="file-cover">
          <img className="file-cover-img" src={assetUrl(customCover.asset)} alt="" draggable={false} style={{ objectFit: customCover.fit }} />
        </div>
      ) : !c.expanded ? (
        <Peek path={ok ? path : null} entries={entries} filtered={!!c.filter} />
      ) : null}
      <div className="folder-head">
        <span className="folder-icon">
          <TypeIcon cat="folder" size={18} />
        </span>
        <div className="folder-titles">
          <div className="file-name">{c.name || c.alias}</div>
          {unknownRoot ? (
            <RootMissing root={unknownRoot} />
          ) : missing ? (
            <button className="file-problem no-drag" onClick={() => ui().set({ relinkId: el.id })}>
              Can’t find it · Relink…
            </button>
          ) : (
            <div className="file-sub">{sub}</div>
          )}
          {c.filter && (
            <div className="smart-badge" title="Smart folder: only shows matching files">
              ✦ {c.filter.pattern || 'all files'}
              {c.filter.recursive ? ' · subfolders' : ''} · {SORT_LABEL[c.filter.sort]}
            </div>
          )}
        </div>
        {ok && (
          <div className="folder-tools">
            {c.expanded && (
              <button
                className="icon-btn no-drag"
                title={c.view === 'grid' ? 'Show as list' : 'Show as grid'}
                aria-label={c.view === 'grid' ? 'Show as list' : 'Show as grid'}
                onClick={() => set({ view: c.view === 'grid' ? 'list' : 'grid' })}
              >
                {c.view === 'grid' ? '☰' : '▦'}
              </button>
            )}
            <button
              className="icon-btn no-drag"
              title={c.expanded ? 'Collapse' : 'Show what’s inside'}
              aria-label={c.expanded ? 'Collapse' : 'Show what’s inside'}
              data-testid="folder-expand"
              onClick={() => set({ expanded: !c.expanded })}
            >
              {c.expanded ? '▴' : '▾'}
            </button>
          </div>
        )}
      </div>
      {ok && c.expanded && <EntryList entries={entries} view={c.view} total={total} />}
    </div>
  );
});

export const SORT_LABEL: Record<string, string> = { name: 'by name', newest: 'newest first', oldest: 'oldest first', largest: 'largest first' };
