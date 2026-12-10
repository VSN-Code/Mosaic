/** Dialogs for file and folder cards: relink, unknown root, details, smart folder, folder view, cover picker, file history. */
import { useEffect, useMemo, useState } from 'react';
import { assetUrl, type FileOp, type FolderEntry, type MovedCandidate } from '@shared/api';
import { updateElement } from '@shared/boardOps';
import type { FileContent, FolderContent, SmartFilter } from '@shared/model';
import { CATEGORY_LABEL, fileCategory, formatBytes } from '@shared/fileTypes';
import { baseName, dirName, normPath } from '@shared/pathRoots';
import { command } from '../store/boardStore';
import { ui, useUi } from '../store/uiStore';
import { settings, updateSettings } from '../store/settingsStore';
import { useElement } from '../cards/hooks';
import { EntryThumb, SORT_LABEL, shortDate } from '../cards/FileCards';
import { useFileInfo, useFolderListing, useFolderSummary } from '../files/fileData';
import { elementPath, openPath, relinkCard, undoFileOp } from '../files/fileActions';
import { addPaths } from '../files/addFiles';
import { boardPictures, setCardCover } from '../files/covers';
import { worldCenter } from '../canvas/viewport';
import { Modal } from './Overlays';

const fullDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const when = (iso: string | null | undefined) => (iso ? fullDate.format(new Date(iso)) : '—');

// ---------------- relink ----------------
export function RelinkDialog() {
  const id = useUi((s) => s.relinkId);
  const el = useElement(id ?? '');
  const [found, setFound] = useState<MovedCandidate[] | null>(null);
  const c = el ? (el.content as unknown as FileContent) : null;
  useEffect(() => {
    setFound(null);
    if (!el || !c) return;
    let gone = false;
    const name = c.name || baseName(c.path);
    void window.mosaic.files
      .findMoved(name, el.type === 'file' ? c.size : null, el.type === 'file' ? c.mtime : null, c.path ? dirName(c.path) : null)
      .then((r) => !gone && setFound(r))
      .catch(() => !gone && setFound([]));
    return () => {
      gone = true;
    };
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!id || !el || !c) return null;
  const close = () => ui().set({ relinkId: null });
  const pick = async (path: string) => {
    close();
    await relinkCard(id, path);
  };
  return (
    <Modal title={`Find “${c.name}”`} onClose={close}>
      <p className="muted small">
        It used to be at <code className="path">{c.path || c.alias}</code>. Mosaic looked in your path roots and near its old place for
        something with the same name{el.type === 'file' ? ', size and date' : ''}.
      </p>
      {found === null ? (
        <p className="muted">Looking…</p>
      ) : found.length ? (
        <div className="relink-list">
          {found.map((f) => (
            <button key={f.path} type="button" className="relink-item" onClick={() => void pick(f.path)}>
              <span className="relink-path">{f.path}</span>
              <span className="muted small">
                {formatBytes(f.size)} · {shortDate(f.mtime)} {f.score >= 3 ? '· exact match' : f.score === 2 ? '· close match' : '· same name only'}
              </span>
            </button>
          ))}
        </div>
      ) : (
        <p className="muted">Nothing with that name turned up.</p>
      )}
      <div className="dialog-buttons">
        <button type="button" className="btn" onClick={close}>Cancel</button>
        <button
          type="button"
          className="btn primary"
          onClick={async () => {
            const picked = el.type === 'folder' ? await window.mosaic.files.pickFolder() : (await window.mosaic.files.pickFiles())[0];
            if (picked) await pick(picked);
          }}
        >
          Choose it myself…
        </button>
      </div>
    </Modal>
  );
}

// ---------------- unknown path root ----------------
export function RootPrompt() {
  const root = useUi((s) => s.rootPrompt);
  if (!root) return null;
  const close = () => ui().set({ rootPrompt: null });
  return (
    <Modal title={`Where is ${root}?`} onClose={close}>
      <p>
        This board points to files inside a folder called <b>{root}</b> on another PC. Show Mosaic where that folder is on this PC, and every
        card that uses it will work again.
      </p>
      <div className="dialog-buttons">
        <button type="button" className="btn" onClick={close}>Not now</button>
        <button
          type="button"
          className="btn primary"
          onClick={async () => {
            const path = await window.mosaic.files.pickFolder();
            if (!path) return;
            const roots = settings().pathRoots.filter((r) => r.name !== root);
            await updateSettings({ pathRoots: [...roots, { name: root, path }] });
            close();
            ui().showToast(`${root} is now ${path}`);
          }}
        >
          Choose the folder…
        </button>
      </div>
    </Modal>
  );
}

// ---------------- properties ----------------
function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <>
      <dt>{k}</dt>
      <dd>{v}</dd>
    </>
  );
}

export function PropertiesDialog() {
  const id = useUi((s) => s.propertiesId);
  const el = useElement(id ?? '');
  const path = el ? elementPath(el) : null;
  const info = useFileInfo(path)?.value;
  const summary = useFolderSummary(el?.type === 'folder' && info?.kind === 'folder' ? path : null)?.value;
  if (!id || !el || (el.type !== 'file' && el.type !== 'folder')) return null;
  const c = el.content as unknown as FileContent & FolderContent;
  const close = () => ui().set({ propertiesId: null });
  const cat = fileCategory(c.ext ?? '');
  return (
    <Modal title={c.name || 'Details'} onClose={close}>
      <dl className="props">
        <Row k="Kind" v={el.type === 'folder' ? 'Folder' : `${CATEGORY_LABEL[cat]}${c.ext ? ` (.${c.ext})` : ''}`} />
        <Row k="Where" v={<code className="path">{path ?? '—'}</code>} />
        {c.alias !== path && <Row k="Saved as" v={<code className="path">{c.alias}</code>} />}
        {c.shortcut && <Row k="Added from shortcut" v={<code className="path">{c.shortcut}</code>} />}
        {info?.kind === 'missing' && <Row k="Status" v={<span className="danger-text">Can’t be found</span>} />}
        {info?.cloud && <Row k="Status" v="Only in the cloud — Mosaic won’t download it" />}
        {el.type === 'file' && <Row k="Size" v={info?.size != null ? `${formatBytes(info.size)} (${info.size.toLocaleString()} bytes)` : '—'} />}
        {el.type === 'folder' && (
          <Row
            k="Contains"
            v={summary ? `${summary.files.toLocaleString()} files, ${summary.folders.toLocaleString()} folders · ${formatBytes(summary.bytes)}${summary.partial ? ' (too big to count fully)' : ''}` : 'Counting…'}
          />
        )}
        <Row k="Modified" v={when(info?.mtime)} />
        <Row k="Created" v={when(info?.created)} />
      </dl>
      <div className="dialog-buttons">
        {path && <button type="button" className="btn" onClick={() => window.mosaic.files.showInFolder(path)}>Show in Explorer</button>}
        <button type="button" className="btn primary" onClick={close}>Done</button>
      </div>
    </Modal>
  );
}

// ---------------- smart folder ----------------
const DEFAULT_FILTER: SmartFilter = { pattern: '', recursive: true, sort: 'newest', limit: 100 };

export function SmartFilterDialog() {
  const id = useUi((s) => s.smartFilterId);
  const el = useElement(id ?? '');
  const [f, setF] = useState<SmartFilter>(DEFAULT_FILTER);
  useEffect(() => {
    if (el?.type === 'folder') setF((el.content as unknown as FolderContent).filter ?? DEFAULT_FILTER);
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!id || !el || el.type !== 'folder') return null;
  const close = () => ui().set({ smartFilterId: null });
  const save = (filter: SmartFilter | null) => {
    command(filter ? 'Smart folder' : 'Plain folder', (b) => updateElement(b, id, { content: { filter, expanded: true } }));
    close();
  };
  return (
    <Modal title="Smart folder" onClose={close}>
      <p className="muted small">Show only the files you want from this folder, like every .blend file, newest first.</p>
      <label className="field">
        <span>Show files named like</span>
        <input
          className="text-input"
          placeholder="e.g. *.blend; *.fbx   (empty = all files)"
          value={f.pattern}
          onChange={(e) => setF({ ...f, pattern: e.target.value })}
          onKeyDown={(e) => e.stopPropagation()}
          aria-label="File name pattern"
        />
      </label>
      <label className="check">
        <input type="checkbox" checked={f.recursive} onChange={(e) => setF({ ...f, recursive: e.target.checked })} />
        Look inside subfolders too
      </label>
      <div className="field-row">
        <label className="field">
          <span>Order</span>
          <select className="text-input" value={f.sort} onChange={(e) => setF({ ...f, sort: e.target.value as SmartFilter['sort'] })}>
            {Object.entries(SORT_LABEL).map(([k, v]) => (
              <option key={k} value={k}>{v[0]!.toUpperCase() + v.slice(1)}</option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Show at most</span>
          <select className="text-input" value={f.limit} onChange={(e) => setF({ ...f, limit: Number(e.target.value) })}>
            {[10, 25, 50, 100, 250, 1000].map((n) => (
              <option key={n} value={n}>{n} files</option>
            ))}
          </select>
        </label>
      </div>
      <div className="dialog-buttons">
        {(el.content as unknown as FolderContent).filter && (
          <button type="button" className="btn" onClick={() => save(null)}>Make it a plain folder</button>
        )}
        <span className="spacer" />
        <button type="button" className="btn" onClick={close}>Cancel</button>
        <button type="button" className="btn primary" onClick={() => save({ ...f, pattern: f.pattern.trim() })}>Save</button>
      </div>
    </Modal>
  );
}

// ---------------- in-app folder view ----------------
export function FolderView() {
  const start = useUi((s) => s.folderView);
  const [dir, setDir] = useState<string | null>(start);
  const [picked, setPicked] = useState<string[]>([]);
  useEffect(() => {
    setDir(start);
    setPicked([]);
  }, [start]);
  const listing = useFolderListing(dir, null);
  const entries: FolderEntry[] = listing?.value?.entries ?? [];
  const crumbs = useMemo(() => {
    if (!dir) return [];
    const out: string[] = [];
    let cur = normPath(dir);
    for (let i = 0; i < 30; i++) {
      out.unshift(cur);
      const up = dirName(cur);
      if (up === cur) break;
      cur = up;
    }
    return out;
  }, [dir]);
  if (!start || !dir) return null;
  const close = () => ui().set({ folderView: null });
  const go = (d: string) => {
    setDir(d);
    setPicked([]);
  };
  return (
    <Modal title={baseName(dir)} onClose={close} wide>
      <div className="fv-bar">
        <nav className="fv-crumbs" aria-label="Folder path">
          {crumbs.map((c, i) => (
            <span key={c}>
              {i > 0 && <span className="crumb-sep">›</span>}
              <button type="button" className="crumb" onClick={() => go(c)}>{i === 0 ? c : baseName(c)}</button>
            </span>
          ))}
        </nav>
        <button type="button" className="btn" onClick={() => void openPath(dir)}>Open in Explorer</button>
        <button
          type="button"
          className="btn primary"
          onClick={() => {
            void addPaths(picked.length ? picked : [dir], worldCenter());
            close();
          }}
        >
          {picked.length ? `Add ${picked.length} to board` : 'Add this folder to board'}
        </button>
      </div>
      <div className="fv-grid" data-testid="folder-view">
        {listing?.value === undefined && <p className="muted">Opening…</p>}
        {listing?.value && !entries.length && <p className="muted">This folder is empty.</p>}
        {entries.map((en) => {
          const on = picked.includes(en.path);
          return (
            <button
              key={en.path}
              type="button"
              className={`fv-item ${on ? 'on' : ''}`}
              title={en.path}
              onClick={(e) => setPicked(e.ctrlKey || e.shiftKey ? (on ? picked.filter((p) => p !== en.path) : [...picked, en.path]) : [en.path])}
              onDoubleClick={() => (en.kind === 'folder' ? go(en.path) : void openPath(en.path))}
            >
              <EntryThumb entry={en} big />
              <span className="entry-name">{en.name}</span>
              <span className="entry-size">{en.kind === 'file' ? formatBytes(en.size) : 'Folder'}</span>
            </button>
          );
        })}
      </div>
      {listing?.value?.truncated && <p className="muted small">Showing the first {entries.length} of {listing.value.total}.</p>}
    </Modal>
  );
}

// ---------------- cover from a picture on the board ----------------
export function CoverPicker() {
  const id = useUi((s) => s.coverPickId);
  if (!id) return null;
  const pics = boardPictures();
  const close = () => ui().set({ coverPickId: null });
  return (
    <Modal title="Pick a cover from this board" onClose={close}>
      {pics.length ? (
        <div className="cover-pick">
          {pics.map((a) => (
            <button
              key={a}
              type="button"
              className="cover-pick-item"
              onClick={() => {
                setCardCover(id, { asset: a, fit: 'cover' });
                close();
              }}
            >
              <img src={assetUrl(a)} alt="" />
            </button>
          ))}
        </div>
      ) : (
        <p className="muted">There are no pictures on this board yet.</p>
      )}
    </Modal>
  );
}

// ---------------- file history ----------------
const OP_LABEL: Record<FileOp['kind'], string> = { rename: 'Renamed', move: 'Moved', copy: 'Copied', mkdir: 'New folder', create: 'New file' };

export function FileOpsPanel() {
  const open = useUi((s) => s.opsOpen);
  const [ops, setOps] = useState<FileOp[] | null>(null);
  const load = () => void window.mosaic.fileOps.list().then(setOps);
  useEffect(() => {
    if (open) load();
    else setOps(null);
  }, [open]);
  if (!open) return null;
  const close = () => ui().set({ opsOpen: false });
  return (
    <Modal title="Changes to your files" onClose={close} wide>
      <p className="muted small">Every rename, copy, move and new folder Mosaic made, newest first. Nothing was ever deleted.</p>
      {ops === null ? (
        <p className="muted">Loading…</p>
      ) : ops.length ? (
        <div className="ops-list">
          {ops.map((op) => (
            <div key={op.id} className={`ops-item ${op.undone ? 'undone' : ''}`}>
              <div className="ops-main">
                <b>{OP_LABEL[op.kind]}</b> <span className="muted small">{when(op.at)}{op.undone ? ' · undone' : ''}</span>
                {op.from && <div className="path small">{op.from}</div>}
                <div className="path small">→ {op.to}</div>
              </div>
              {!op.undone && (
                <button type="button" className="btn" onClick={() => void undoFileOp(op).then(load)}>Undo</button>
              )}
            </div>
          ))}
        </div>
      ) : (
        <p className="muted">Mosaic hasn’t changed any of your files.</p>
      )}
      <div className="dialog-buttons">
        <button type="button" className="btn primary" onClick={close}>Done</button>
      </div>
    </Modal>
  );
}
