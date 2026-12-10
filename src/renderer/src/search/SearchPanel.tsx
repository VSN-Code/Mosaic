/**
 * The search panel (Ctrl+K): Everything / Boards / Files / Commands.
 * Cards jump to their board, files open (or drag onto the board), commands run.
 */
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { CATEGORY_LABEL, fileCategory, formatBytes, type FileCategory } from '@shared/fileTypes';
import {
  HIT_END, HIT_START, queryWords, scoreLabel,
  type BoardHit, type CardHit, type DateRange, type FileHit, type FileQuery, type FileResults, type FileSort, type IndexStatus, type SizeRange
} from '@shared/search';
import { dirName } from '@shared/pathRoots';
import { openBoard } from '../actions';
import { worldCenter } from '../canvas/viewport';
import { PATHS_MIME } from '../cards/FileCards';
import { addPaths } from '../files/addFiles';
import { onPhone } from '../platform';
import { openFolder, openPath } from '../files/fileActions';
import { TypeIcon } from '../files/TypeCover';
import { Icon } from '../panels/Icon';
import { useSettings } from '../store/settingsStore';
import { ui, useUi, type SearchTab } from '../store/uiStore';
import { appCommands, type AppCommand } from './commands';
import { jumpToCard } from './jump';

type Item =
  | { kind: 'command'; key: string; cmd: AppCommand }
  | { kind: 'board'; key: string; hit: BoardHit }
  | { kind: 'card'; key: string; hit: CardHit }
  | { kind: 'file'; key: string; hit: FileHit };

interface Results {
  commands: AppCommand[];
  boards: BoardHit[];
  cards: CardHit[];
  files: FileResults | null;
}

const EMPTY: Results = { commands: [], boards: [], cards: [], files: null };

const TABS: { id: SearchTab; label: string; keys: string }[] = [
  { id: 'all', label: 'Everything', keys: 'Ctrl+K' },
  { id: 'boards', label: 'Boards', keys: 'Ctrl+F' },
  { id: 'files', label: 'Files', keys: 'Ctrl+P' },
  { id: 'commands', label: 'Commands', keys: 'Ctrl+Shift+P' }
];

const CATEGORY_CHOICES: (FileCategory | 'folder')[] = [
  'folder', 'image', 'video', 'audio', 'blend', 'model3d', 'project', 'pdf', 'doc', 'sheet', 'slides', 'text', 'code', 'archive', 'font', 'exe', 'mod'
];
const SIZE_LABEL: Record<SizeRange, string> = {
  any: 'Any size', tiny: 'Under 16 KB', small: '16 KB – 1 MB', medium: '1 – 128 MB', large: '128 MB – 1 GB', huge: 'Over 1 GB'
};
const DATE_LABEL: Record<DateRange, string> = {
  any: 'Any time', day: 'Last 24 hours', week: 'Last 7 days', month: 'Last 31 days', year: 'Last year'
};
const SORT_LABEL: Record<FileSort, string> = { relevance: 'Best match', name: 'Name', date: 'Newest', size: 'Largest' };

// remembered while the app is open, so reopening the panel continues where you were
let lastQuery = '';
let lastFilters: Omit<FileQuery, 'text'> = { category: 'any', size: 'any', modified: 'any', sort: 'relevance' };

export function closeSearch(): void {
  ui().set({ searchOpen: false });
}

function Highlight({ text, words }: { text: string; words: string[] }) {
  if (!words.length) return <>{text}</>;
  const lower = text.toLowerCase();
  const marks: [number, number][] = [];
  for (const w of words) {
    let i = lower.indexOf(w);
    while (i >= 0) {
      marks.push([i, i + w.length]);
      i = lower.indexOf(w, i + w.length);
    }
  }
  if (!marks.length) return <>{text}</>;
  marks.sort((a, b) => a[0] - b[0]);
  const out: React.ReactNode[] = [];
  let at = 0;
  for (const [s, e] of marks) {
    if (e <= at) continue;
    const from = Math.max(s, at);
    if (from > at) out.push(text.slice(at, from));
    out.push(<mark key={from}>{text.slice(from, e)}</mark>);
    at = e;
  }
  out.push(text.slice(at));
  return <>{out}</>;
}

/** Card snippets come with their matches marked by the index. */
function Snippet({ text }: { text: string }) {
  const parts = text.split(HIT_START);
  return (
    <>
      {parts.map((p, i) => {
        if (i === 0) return <Fragment key={i}>{p}</Fragment>;
        const [hit, rest] = p.split(HIT_END);
        return (
          <Fragment key={i}>
            <mark>{hit}</mark>
            {rest}
          </Fragment>
        );
      })}
    </>
  );
}

const shortDate = (ms: number | null) =>
  ms === null ? '' : new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

const TYPE_LABEL: Record<string, string> = {
  note: 'Note', column: 'Column', todo: 'To-do', heading: 'Heading', swatch: 'Colour', image: 'Picture', link: 'Link',
  line: 'Line', table: 'Table', document: 'Document', comment: 'Comment', frame: 'Frame', file: 'File', folder: 'Folder', board: 'Board'
};

export function useIndexStatus(): IndexStatus | null {
  const [st, setSt] = useState<IndexStatus | null>(null);
  useEffect(() => {
    let live = true;
    void window.mosaic.search.status().then((s) => live && setSt(s));
    const off = window.mosaic.search.onStatus((s) => setSt(s));
    return () => {
      live = false;
      off();
    };
  }, []);
  return st;
}

export function IndexStatusLine({ status, compact }: { status: IndexStatus | null; compact?: boolean }) {
  if (!status) return null;
  const n = status.files.toLocaleString();
  if (status.state === 'off') return <span className="muted small">{status.everything ? 'Using Everything for file names.' : 'No folders chosen yet.'}</span>;
  const text = {
    starting: 'Starting…',
    scanning: `Reading folders… ${n} files so far`,
    paused: `Paused · ${n} files indexed`,
    watching: `${n} files and ${status.folders.toLocaleString()} folders indexed`,
    error: status.message ?? 'Search index problem'
  }[status.state];
  return (
    <span className="index-status small" data-testid="index-status">
      {status.state === 'scanning' && <span className="spinner" aria-hidden />}
      <span>{text}</span>
      {status.everything && <span className="muted"> · names from Everything</span>}
      {!compact && status.state === 'scanning' && status.current && <span className="muted index-current" title={status.current}> {status.current}</span>}
      {status.message && status.state !== 'error' && <span className="danger-text"> {status.message}</span>}
    </span>
  );
}

function FileFilters({ f, setF, folders }: { f: Omit<FileQuery, 'text'>; setF(v: Omit<FileQuery, 'text'>): void; folders: string[] }) {
  return (
    <div className="search-filters" data-testid="search-filters">
      <select aria-label="Type" value={f.category ?? 'any'} onChange={(e) => setF({ ...f, category: e.target.value as FileQuery['category'] })}>
        <option value="any">Any type</option>
        {CATEGORY_CHOICES.map((c) => (
          <option key={c} value={c}>{c === 'folder' ? 'Folders' : CATEGORY_LABEL[c]}</option>
        ))}
      </select>
      <input
        aria-label="Extension"
        className="ext-input"
        placeholder=".ext"
        value={f.ext ?? ''}
        onChange={(e) => setF({ ...f, ext: e.target.value.trim().replace(/^\./, '').toLowerCase() || undefined })}
      />
      <select aria-label="Size" value={f.size ?? 'any'} onChange={(e) => setF({ ...f, size: e.target.value as SizeRange })}>
        {Object.entries(SIZE_LABEL).map(([k, v]) => (
          <option key={k} value={k}>{v}</option>
        ))}
      </select>
      <select aria-label="Modified" value={f.modified ?? 'any'} onChange={(e) => setF({ ...f, modified: e.target.value as DateRange })}>
        {Object.entries(DATE_LABEL).map(([k, v]) => (
          <option key={k} value={k}>{v}</option>
        ))}
      </select>
      {folders.length > 1 && (
        <select aria-label="Location" value={f.location ?? ''} onChange={(e) => setF({ ...f, location: e.target.value || undefined })}>
          <option value="">Everywhere</option>
          {folders.map((p) => (
            <option key={p} value={p}>{p}</option>
          ))}
        </select>
      )}
      <span className="spacer" />
      <select aria-label="Sort" value={f.sort ?? 'relevance'} onChange={(e) => setF({ ...f, sort: e.target.value as FileSort })}>
        {Object.entries(SORT_LABEL).map(([k, v]) => (
          <option key={k} value={k}>{v}</option>
        ))}
      </select>
    </div>
  );
}

function hasFilters(f: Omit<FileQuery, 'text'>): boolean {
  return (f.category ?? 'any') !== 'any' || !!f.ext || (f.size ?? 'any') !== 'any' || (f.modified ?? 'any') !== 'any' || !!f.location;
}

export function SearchPanel() {
  const open = useUi((s) => s.searchOpen);
  if (!open) return null;
  return <SearchPanelInner />;
}

function SearchPanelInner() {
  const tab = useUi((s) => s.searchTab);
  const folders = useSettings((s) => s.searchFolders);
  const status = useIndexStatus();
  const [query, setQuery] = useState(lastQuery);
  const [filters, setFilters] = useState(lastFilters);
  const [res, setRes] = useState<Results>(EMPTY);
  const [busy, setBusy] = useState(false);
  const [active, setActive] = useState(0);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const req = useRef(0);
  const words = useMemo(() => queryWords(query), [query]);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [tab]);

  // file results refresh by themselves while the index changes (new files, a scan in progress)
  const indexStamp = tab === 'files' || tab === 'all' ? `${status?.files ?? 0}:${status?.folders ?? 0}` : '';
  const lastKey = useRef('');

  useEffect(() => {
    lastQuery = query;
    lastFilters = filters;
    const key = `${query}|${tab}|${JSON.stringify(filters)}`;
    const refreshOnly = key === lastKey.current;
    lastKey.current = key;
    const id = ++req.current;
    const text = query.trim();
    const wantCards = (tab === 'all' || tab === 'boards') && !!text;
    const wantFiles = !onPhone() && ((tab === 'all' && !!text) || (tab === 'files' && (!!text || hasFilters(filters))));
    const commands =
      tab === 'commands' || (tab === 'all' && text)
        ? appCommands()
            .map((c) => ({ c, s: Math.max(scoreLabel(text, c.label), c.aliases ? scoreLabel(text, c.aliases) * 0.8 : 0) }))
            .filter((x) => !text || x.s > 0)
            .sort((a, b) => (text ? b.s - a.s : 0))
            .map((x) => x.c)
            .slice(0, tab === 'all' ? 4 : 200)
        : [];
    if (refreshOnly && !wantFiles) return;
    if (!refreshOnly) setBusy(wantCards || wantFiles);
    const t = setTimeout(async () => {
      const q: FileQuery = { ...filters, text, limit: tab === 'files' ? 200 : 8 };
      const [boards, cards, files] = await Promise.all([
        wantCards ? window.mosaic.search.boards(text).catch(() => []) : [],
        wantCards ? window.mosaic.search.cards(text, tab === 'all' ? 8 : 80).catch(() => []) : [],
        wantFiles ? window.mosaic.search.files(tab === 'all' ? { text, limit: 8 } : q).catch(() => null) : null
      ]);
      if (id !== req.current) return;
      setRes({ commands, boards: boards.slice(0, tab === 'all' ? 4 : 20), cards, files });
      setBusy(false);
      // keep the highlighted row when only the index changed
      if (!refreshOnly) setActive(0);
    }, refreshOnly ? 250 : text ? 90 : 0);
    // commands show straight away
    if (!refreshOnly) setRes((r) => ({ ...r, commands }));
    return () => clearTimeout(t);
  }, [query, tab, filters, indexStamp]);

  // in "Everything", actions lead only when one matches well; otherwise they come last
  const order: Item['kind'][] = useMemo(
    () =>
      tab === 'all' && query.trim() && !res.commands.some((c) => scoreLabel(query, c.label) >= 60)
        ? ['board', 'card', 'file', 'command']
        : ['command', 'board', 'card', 'file'],
    [tab, query, res.commands]
  );

  const items: Item[] = useMemo(() => {
    const out: Item[] = [];
    for (const kind of order) {
      if (kind === 'command' && (tab === 'commands' || tab === 'all')) for (const c of res.commands) out.push({ kind, key: `c:${c.id}`, cmd: c });
      if (kind === 'board' && (tab === 'boards' || tab === 'all')) for (const b of res.boards) out.push({ kind, key: `b:${b.boardId}`, hit: b });
      if (kind === 'card' && (tab === 'boards' || tab === 'all')) for (const c of res.cards) out.push({ kind, key: `e:${c.boardId}:${c.elementId}`, hit: c });
      if (kind === 'file' && (tab === 'files' || tab === 'all') && res.files) for (const f of res.files.hits) out.push({ kind, key: `f:${f.path}`, hit: f });
    }
    return out;
  }, [res, tab, order]);

  useEffect(() => {
    // Escape closes even when the focus isn't in the panel
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeSearch();
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);

  useEffect(() => {
    listRef.current?.querySelector('.search-item.active')?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const run = (item: Item, how: 'open' | 'show' | 'add' = 'open') => {
    if (item.kind === 'command') {
      closeSearch();
      item.cmd.run();
    } else if (item.kind === 'board') {
      closeSearch();
      void openBoard(item.hit.boardId);
    } else if (item.kind === 'card') {
      closeSearch();
      void jumpToCard(item.hit.boardId, item.hit.elementId);
    } else {
      const f = item.hit;
      if (how === 'show') window.mosaic.files.showInFolder(f.path);
      else if (how === 'add') {
        closeSearch();
        void addPaths([f.path], worldCenter(), { picturesAsFiles: true });
      } else {
        closeSearch();
        if (f.kind === 'folder') openFolder(f.path);
        else void openPath(f.path);
      }
    }
  };

  const onKey = (e: React.KeyboardEvent) => {
    const n = items.length;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((a) => (n ? (a + 1) % n : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => (n ? (a - 1 + n) % n : 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const it = items[active];
      if (it) run(it, e.ctrlKey ? 'show' : e.altKey ? 'add' : 'open');
    } else if (e.key === 'Tab') {
      e.preventDefault();
      const i = TABS.findIndex((t) => t.id === tab);
      ui().set({ searchTab: TABS[(i + (e.shiftKey ? TABS.length - 1 : 1)) % TABS.length]!.id });
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closeSearch();
    }
    e.stopPropagation();
  };

  const section = (title: string, kinds: Item['kind'][], extra?: React.ReactNode) => {
    const list = items.filter((i) => kinds.includes(i.kind));
    if (!list.length) return null;
    return (
      <div className="search-section" key={title}>
        <div className="search-section-title">
          <span>{title}</span>
          {extra}
        </div>
        {list.map((it) => renderItem(it))}
      </div>
    );
  };

  const renderItem = (it: Item) => {
    const idx = items.indexOf(it);
    const common = {
      key: it.key,
      className: `search-item ${idx === active ? 'active' : ''}`,
      role: 'option',
      'aria-selected': idx === active,
      onMouseMove: () => idx !== active && setActive(idx),
      onClick: () => run(it)
    };
    if (it.kind === 'command') {
      return (
        <div {...common} data-testid="search-command">
          <span className="search-icon cmd"><Icon name="chevron" size={14} /></span>
          <span className="search-main">
            <span className="search-title"><Highlight text={it.cmd.label} words={words} /></span>
          </span>
          <span className="muted small">{it.cmd.group}</span>
          {it.cmd.keys && <kbd>{it.cmd.keys}</kbd>}
        </div>
      );
    }
    if (it.kind === 'board') {
      return (
        <div {...common} data-testid="search-board">
          <span className="search-icon"><Icon name="board" size={16} /></span>
          <span className="search-main">
            <span className="search-title"><Highlight text={it.hit.title} words={words} /></span>
          </span>
          <span className="muted small">Board</span>
        </div>
      );
    }
    if (it.kind === 'card') {
      const h = it.hit;
      const showSnippet = h.snippet && h.snippet.split(HIT_START).join('').split(HIT_END).join('').trim() !== h.title.trim();
      return (
        <div {...common} data-testid="search-card">
          <span className="search-icon"><Icon name={iconFor(h.type)} size={16} /></span>
          <span className="search-main">
            <span className="search-title">{h.title ? <Highlight text={h.title} words={words} /> : <span className="muted">{TYPE_LABEL[h.type] ?? 'Card'}</span>}</span>
            {showSnippet && <span className="search-sub"><Snippet text={h.snippet} /></span>}
          </span>
          <span className="muted small search-where">
            {TYPE_LABEL[h.type] ?? 'Card'} · <span translate="no">{h.boardTitle || 'Board'}</span>
          </span>
        </div>
      );
    }
    const f = it.hit;
    const cat = f.kind === 'folder' ? 'folder' : fileCategory(f.ext);
    return (
      <div
        {...common}
        data-testid="search-file"
        draggable
        title={`${f.path}\nEnter: open · Ctrl+Enter: show in folder · Alt+Enter: add to board · or drag it onto the board`}
        onDragStart={(e) => {
          e.dataTransfer.setData(PATHS_MIME, JSON.stringify([f.path]));
          e.dataTransfer.setData('text/plain', f.path);
          e.dataTransfer.effectAllowed = 'copy';
          // let the board underneath receive the drop
          setTimeout(() => setDragging(true), 0);
        }}
        onDragEnd={(e) => {
          setDragging(false);
          if (e.dataTransfer.dropEffect !== 'none') closeSearch();
        }}
      >
        <span className="search-icon file"><TypeIcon cat={cat} size={18} /></span>
        <span className="search-main">
          <span className="search-title"><Highlight text={f.name} words={words} /></span>
          <span className="search-sub path">{f.inText ? 'Found inside the file · ' : ''}{dirName(f.path)}</span>
        </span>
        <span className="search-meta small muted">
          {f.kind === 'file' && <span>{formatBytes(f.size)}</span>}
          <span>{shortDate(f.mtime)}</span>
        </span>
        <span className="search-actions">
          <button type="button" className="mini-btn" title="Show in folder" onClick={(e) => (e.stopPropagation(), run(it, 'show'))}>
            Show
          </button>
          <button type="button" className="mini-btn" title="Add to board" data-testid="search-add" onClick={(e) => (e.stopPropagation(), run(it, 'add'))}>
            Add
          </button>
        </span>
      </div>
    );
  };

  const text = query.trim();
  const noFolders = !folders.length && !status?.everything;
  const filesNote =
    res.files?.source === 'everything' ? 'from Everything' : res.files && text ? `${res.files.tookMs < 1000 ? `${res.files.tookMs} ms` : ''}` : '';

  return (
    <div className={`search-backdrop ${dragging ? 'passthrough' : ''}`} onPointerDown={closeSearch}>
      <div className="search-panel" role="dialog" aria-label="Search" onPointerDown={(e) => e.stopPropagation()} onKeyDown={onKey}>
        <div className="search-input-row">
          <Icon name="search" size={18} />
          <input
            ref={inputRef}
            className="search-input"
            data-testid="search-input"
            placeholder={
              tab === 'files' ? 'Search file and folder names…' : tab === 'commands' ? 'Type an action…' : tab === 'boards' ? 'Search boards and cards…' : 'Search boards, cards, files and actions…'
            }
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Search"
            aria-controls="search-results"
            spellCheck={false}
          />
          {busy && <span className="spinner" aria-label="Searching" />}
          <kbd>Esc</kbd>
        </div>
        <div className="search-tabs" role="tablist">
          {TABS.filter((t) => !onPhone() || t.id !== 'files').map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              className={`search-tab ${tab === t.id ? 'active' : ''}`}
              title={t.keys}
              onClick={() => ui().set({ searchTab: t.id })}
            >
              {t.label}
            </button>
          ))}
        </div>
        {tab === 'files' && !noFolders && <FileFilters f={filters} setF={setFilters} folders={folders} />}
        <div className="search-results" id="search-results" role="listbox" ref={listRef}>
          {tab === 'files' && noFolders ? (
            <div className="search-empty">
              <p>Mosaic only looks through the folders you choose. Nothing on your drives is read until you do.</p>
              <button
                type="button"
                className="btn primary"
                onClick={() => ui().set({ searchOpen: false, settingsOpen: true, settingsSection: 'search' })}
              >
                Choose folders to search…
              </button>
            </div>
          ) : (
            <>
              {order.map((kind) =>
                kind === 'command'
                  ? section('Actions', ['command'])
                  : kind === 'board'
                    ? section('Boards', ['board'])
                    : kind === 'card'
                      ? section('Cards', ['card'])
                      : section('Files and folders', ['file'], <span className="muted small">{filesNote}</span>)
              )}
              {!items.length && !busy && (
                <div className="search-empty muted">
                  {text || (tab === 'files' && hasFilters(filters))
                    ? 'Nothing found.'
                    : tab === 'files'
                      ? 'Type part of a name, or pick a type or date above.'
                      : 'Type to search every board, card and file, or an action like “new note”.'}
                </div>
              )}
            </>
          )}
        </div>
        <div className="search-foot">
          {tab === 'files' || tab === 'all' ? <IndexStatusLine status={status} compact /> : <span />}
          <span className="muted small search-hints">↑↓ move · Enter open{tab !== 'commands' ? ' · drag files onto the board' : ''} · Tab next tab</span>
        </div>
      </div>
    </div>
  );
}

function iconFor(type: string): Parameters<typeof Icon>[0]['name'] {
  const map: Record<string, Parameters<typeof Icon>[0]['name']> = {
    note: 'note', column: 'column', todo: 'todo', heading: 'heading', swatch: 'swatch', image: 'image', link: 'link', line: 'line',
    table: 'table', document: 'document', comment: 'comment', frame: 'frame', file: 'file', folder: 'folder', sketch: 'sketch'
  };
  return map[type] ?? 'note';
}

/** Ctrl+K and friends work everywhere, even while typing in a card. */
export function installSearchKeys(): () => void {
  const onKey = (e: KeyboardEvent) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    const k = e.key.toLowerCase();
    let tabTo: SearchTab | null = null;
    if (k === 'k' && !e.shiftKey) tabTo = 'all';
    else if (k === 'f' && !e.shiftKey) tabTo = 'boards';
    else if (k === 'p' && e.shiftKey) tabTo = 'commands';
    else if (k === 'p') tabTo = 'files';
    else if (k === ',' && !e.shiftKey) {
      e.preventDefault();
      ui().set({ settingsOpen: true, settingsSection: null, searchOpen: false });
      return;
    }
    if (!tabTo) return;
    e.preventDefault();
    e.stopPropagation();
    const s = ui();
    if (s.searchOpen && s.searchTab === tabTo) closeSearch();
    else s.set({ searchOpen: true, searchTab: tabTo, contextMenu: null });
  };
  window.addEventListener('keydown', onKey, true);
  return () => window.removeEventListener('keydown', onKey, true);
}
