import { useMemo, useState } from 'react';
import { useBoardStore } from '../store/boardStore';
import { useUi } from '../store/uiStore';
import { goBack, goForward, openBoard, renameBoard } from '../actions';
import { zoomBy, zoomTo100, zoomToFit } from '../canvas/viewport';
import { Icon } from './Icon';
import { boardLabels } from '@shared/arrange';
import { labelHue } from '../cards/decor';
import { useDueCount } from './DuePanels';
import { ClaudeButton } from '../claude/ClaudePanels';
import { onPhone } from '../platform';

export function TopBar() {
  return onPhone() ? <PhoneTopBar /> : <DesktopTopBar />;
}

/**
 * A phone screen is too narrow for every button: the top bar keeps Back, the board's name, Search, Undo and
 * Share, and everything else is in the "More" menu.
 */
function PhoneTopBar() {
  const board = useBoardStore((s) => s.board);
  const canUndo = useBoardStore((s) => s.history.undo.length > 0);
  const canRedo = useBoardStore((s) => s.history.redo.length > 0);
  const undo = useBoardStore((s) => s.undo);
  const redo = useBoardStore((s) => s.redo);
  const back = useUi((s) => s.back.length > 0);
  const set = useUi((s) => s.set);
  const shareOpen = useUi((s) => s.shareOpen);
  const unsortedOpen = useUi((s) => s.unsortedOpen);
  const due = useDueCount();
  const [more, setMore] = useState(false);
  const pick = (fn: () => void) => () => {
    setMore(false);
    fn();
  };
  const items: { label: string; icon: Parameters<typeof Icon>[0]['name']; run: () => void; testid?: string; off?: boolean; badge?: number }[] = [
    { label: 'Fit everything on screen', icon: 'fit', run: zoomToFit, testid: 'more-fit' },
    { label: 'Redo', icon: 'redo', run: redo, off: !canRedo },
    { label: 'Presets', icon: 'preset', run: () => set({ presetsOpen: true, presetAt: null }), testid: 'open-presets' },
    { label: 'Themes', icon: 'palette', run: () => set({ themesOpen: true }), testid: 'open-themes' },
    { label: unsortedOpen ? 'Hide Unsorted' : 'Unsorted', icon: 'tray', run: () => set({ unsortedOpen: !unsortedOpen }) },
    { label: 'Due soon', icon: 'bell', run: () => set({ dueOpen: true }), testid: 'open-due', badge: due },
    { label: 'Board history', icon: 'history', run: () => set({ historyOpen: true }), testid: 'open-history' },
    { label: 'Trash', icon: 'trash', run: () => set({ trashOpen: true }), testid: 'open-trash' },
    { label: 'Settings', icon: 'settings', run: () => set({ settingsOpen: true }), testid: 'open-settings' }
  ];
  return (
    <header className="topbar">
      <button type="button" className="icon-btn" disabled={!back} onClick={() => void goBack()} title="Back" aria-label="Back">
        <Icon name="back" />
      </button>
      <h1 className="board-name" data-testid="board-title">{board?.title ?? ''}</h1>
      <span className="spacer phone-spacer" />
      <button type="button" className="icon-btn" onClick={() => set({ searchOpen: true, searchTab: 'all' })} data-testid="open-search" title="Search" aria-label="Search">
        <Icon name="search" />
      </button>
      <button type="button" className="icon-btn" disabled={!canUndo} onClick={undo} title="Undo" aria-label="Undo">
        <Icon name="undo" />
      </button>
      <button
        type="button"
        className={`icon-btn ${shareOpen ? 'active' : ''}`}
        onClick={() => set({ shareOpen: !shareOpen })}
        title="Share and export"
        aria-label="Share and export"
        data-testid="open-share"
      >
        <Icon name="share" />
      </button>
      <button
        type="button"
        className={`icon-btn bell-btn ${more ? 'active' : ''}`}
        onClick={() => setMore(!more)}
        title="More"
        aria-label="More"
        aria-haspopup="menu"
        aria-expanded={more}
        data-testid="phone-more"
      >
        <Icon name="more" />
        {due > 0 && <span className="bell-count" aria-hidden>{due > 99 ? '99+' : due}</span>}
      </button>
      {more && (
        <>
          <div className="menu-backdrop" onPointerDown={() => setMore(false)} />
          <div
            className="context-menu phone-more-menu"
            role="menu"
            aria-label="More"
            onKeyDown={(e) => e.key === 'Escape' && setMore(false)}
            ref={(el) => el?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true })}
          >
            {items.map((it) => (
              <button key={it.label} type="button" role="menuitem" className="menu-item" disabled={it.off} onClick={pick(it.run)} data-testid={it.testid}>
                <span className="menu-item-label">
                  <Icon name={it.icon} size={18} /> {it.label}
                </span>
                {!!it.badge && <span className="bell-count inline">{it.badge > 99 ? '99+' : it.badge}</span>}
              </button>
            ))}
          </div>
        </>
      )}
    </header>
  );
}

function DesktopTopBar() {
  const board = useBoardStore((s) => s.board);
  const summaries = useBoardStore((s) => s.summaries);
  const homeId = useBoardStore((s) => s.workspace?.workspace.homeBoardId);
  const saveState = useBoardStore((s) => s.saveState);
  const canUndo = useBoardStore((s) => s.history.undo.length > 0);
  const canRedo = useBoardStore((s) => s.history.redo.length > 0);
  const undo = useBoardStore((s) => s.undo);
  const redo = useBoardStore((s) => s.redo);
  const back = useUi((s) => s.back.length > 0);
  const forward = useUi((s) => s.forward.length > 0);
  const zoom = useUi((s) => s.viewport.zoom);
  const set = useUi((s) => s.set);
  const unsortedOpen = useUi((s) => s.unsortedOpen);
  const shareOpen = useUi((s) => s.shareOpen);
  const [editing, setEditing] = useState(false);
  const labelFilter = useUi((s) => s.labelFilter);
  const labels = useMemo(() => (board ? boardLabels(board) : []), [board]);

  const crumbs = useMemo(() => {
    if (!board) return [];
    const chain: { id: string; title: string }[] = [];
    const seen = new Set<string>();
    let cur = board.parentId;
    while (cur && !seen.has(cur) && summaries[cur]) {
      seen.add(cur);
      chain.unshift({ id: cur, title: summaries[cur]!.title });
      cur = summaries[cur]!.parentId;
    }
    if (homeId && board.id !== homeId && chain[0]?.id !== homeId && summaries[homeId]) {
      chain.unshift({ id: homeId, title: summaries[homeId]!.title });
    }
    return chain;
  }, [board, summaries, homeId]);

  const saveLabel = { saved: 'Saved', dirty: 'Saving…', saving: 'Saving…', error: 'Couldn’t save — retrying on next change' }[saveState];

  return (
    <header className="topbar">
      <div className="group">
        <button type="button" className="icon-btn" disabled={!back} onClick={() => void goBack()} title="Back (Alt+←)" aria-label="Back">
          <Icon name="back" />
        </button>
        <button type="button" className="icon-btn" disabled={!forward} onClick={() => void goForward()} title="Forward (Alt+→)" aria-label="Forward">
          <Icon name="forward" />
        </button>
      </div>
      <nav className="crumbs" aria-label="Breadcrumbs">
        {crumbs.map((c) => (
          <span key={c.id} className="crumb-wrap">
            <button type="button" className="crumb" onClick={() => void openBoard(c.id)}>{c.title}</button>
            <span className="crumb-sep" aria-hidden>/</span>
          </span>
        ))}
        {board &&
          (editing ? (
            <input
              className="title-input"
              autoFocus
              defaultValue={board.title}
              aria-label="Board name"
              onKeyDown={(e) => {
                if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                if (e.key === 'Escape') setEditing(false);
              }}
              onBlur={(e) => {
                setEditing(false);
                if (e.target.value.trim() && e.target.value !== board.title) void renameBoard(board.id, e.target.value);
              }}
            />
          ) : (
            <h1 className="board-name" data-testid="board-title" title="Double-click to rename" onDoubleClick={() => setEditing(true)}>
              {board.title}
            </h1>
          ))}
      </nav>
      <span className={`save-state ${saveState}`} data-testid="save-state" role="status" aria-live="polite">
        {saveState === 'saved' && <Icon name="check" size={14} />}
        {saveLabel}
      </span>
      <span className="spacer" />
      <button type="button" className="search-pill" onClick={() => set({ searchOpen: true, searchTab: 'all' })} data-testid="open-search" title="Search (Ctrl+K)">
        <Icon name="search" size={15} />
        <span>Search</span>
        {!onPhone() && <kbd>Ctrl K</kbd>}
      </button>
      <div className="group">
        <button type="button" className="icon-btn" onClick={() => set({ presetsOpen: true, presetAt: null })} title="Presets" aria-label="Presets" data-testid="open-presets">
          <Icon name="preset" />
        </button>
        <button
          type="button"
          className={`icon-btn ${shareOpen ? 'active' : ''}`}
          onClick={() => set({ shareOpen: !shareOpen })}
          title="Share and export"
          aria-label="Share and export"
          data-testid="open-share"
        >
          <Icon name="share" />
        </button>
        <button type="button" className="icon-btn" onClick={() => set({ themesOpen: true })} title="Themes" aria-label="Themes" data-testid="open-themes">
          <Icon name="palette" />
        </button>
      </div>
      {(labels.length > 0 || labelFilter) && (
        <label className="label-filter" title="Show only cards with this label">
          <span className="muted small">Label</span>
          <select
            value={labelFilter ?? ''}
            aria-label="Filter by label"
            style={labelFilter ? { ['--h' as string]: labelHue(labelFilter) } : undefined}
            className={labelFilter ? 'active' : ''}
            onChange={(e) => set({ labelFilter: e.target.value || null })}
          >
            <option value="">All cards</option>
            {labels.map((l) => (
              <option key={l} value={l}>{l}</option>
            ))}
          </select>
        </label>
      )}
      <div className="group">
        <button type="button" className="icon-btn" disabled={!canUndo} onClick={undo} title="Undo (Ctrl+Z)" aria-label="Undo">
          <Icon name="undo" />
        </button>
        <button type="button" className="icon-btn" disabled={!canRedo} onClick={redo} title="Redo (Ctrl+Y)" aria-label="Redo">
          <Icon name="redo" />
        </button>
      </div>
      <div className="group zoom">
        <button type="button" className="icon-btn" onClick={() => zoomBy(1 / 1.2)} title="Zoom out (Ctrl+−)" aria-label="Zoom out">
          <Icon name="minus" />
        </button>
        <button type="button" className="zoom-label" onClick={zoomTo100} title="Zoom to 100% (Ctrl+0)">
          {Math.round(zoom * 100)}%
        </button>
        <button type="button" className="icon-btn" onClick={() => zoomBy(1.2)} title="Zoom in (Ctrl+=)" aria-label="Zoom in">
          <Icon name="plus" />
        </button>
        <button type="button" className="icon-btn" onClick={zoomToFit} title="Fit everything (Ctrl+1)" aria-label="Zoom to fit">
          <Icon name="fit" />
        </button>
      </div>
      <div className="group">
        <button
          type="button"
          className={`icon-btn ${unsortedOpen ? 'active' : ''}`}
          onClick={() => set({ unsortedOpen: !unsortedOpen })}
          title="Unsorted tray (U)"
          aria-label="Toggle Unsorted tray"
          aria-pressed={unsortedOpen}
        >
          <Icon name="tray" />
        </button>
        {!onPhone() && <ClaudeButton />}
        <DueBell />
        <button type="button" className="icon-btn" onClick={() => set({ historyOpen: true })} title="Board history" aria-label="Board history" data-testid="open-history">
          <Icon name="history" />
        </button>
        <button type="button" className="icon-btn" onClick={() => set({ trashOpen: true })} title="Trash" aria-label="Open trash" data-testid="open-trash">
          <Icon name="trash" />
        </button>
        <button type="button" className="icon-btn" onClick={() => set({ settingsOpen: true })} title="Settings (Ctrl+,)" aria-label="Settings" data-testid="open-settings">
          <Icon name="settings" />
        </button>
        {!onPhone() && (
          <button type="button" className="icon-btn" onClick={() => set({ shortcutsOpen: true })} title="Keyboard shortcuts (?)" aria-label="Keyboard shortcuts">
            <Icon name="help" />
          </button>
        )}
      </div>
    </header>
  );
}

/** Opens "Due soon"; the badge counts what is due today or overdue. */
function DueBell() {
  const count = useDueCount();
  const set = useUi((s) => s.set);
  const label = count ? `Due soon — ${count} due today or overdue` : 'Due soon';
  return (
    <button type="button" className="icon-btn bell-btn" onClick={() => set({ dueOpen: true })} title={label} aria-label={label} data-testid="open-due">
      <Icon name="bell" />
      {count > 0 && <span className="bell-count" aria-hidden>{count > 99 ? '99+' : count}</span>}
    </button>
  );
}
