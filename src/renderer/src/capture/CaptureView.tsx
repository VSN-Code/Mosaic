/**
 * The quick capture window (Ctrl+Alt+Space from anywhere): type a note or paste a link, add pictures
 * (paste, drop or screenshot) and files (drop or pick), choose a board, and it all lands in that board's
 * Unsorted panel.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { assetUrl, type CaptureResult } from '@shared/api';
import type { BoardSummary } from '@shared/model';
import { loadSettings, updateSettings } from '../store/settingsStore';
import { initThemes } from '../themes/themeState';
import { Icon } from '../panels/Icon';

const nameOf = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? p;

export function CaptureView() {
  const [boards, setBoards] = useState<BoardSummary[]>([]);
  const [homeId, setHomeId] = useState<string | null>(null);
  const [boardId, setBoardId] = useState<string>('');
  const [text, setText] = useState('');
  const [images, setImages] = useState<string[]>([]);
  const [paths, setPaths] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [over, setOver] = useState(false);
  const textRef = useRef<HTMLTextAreaElement>(null);

  const load = useCallback(async () => {
    const s = await loadSettings();
    const [list, ws] = await Promise.all([window.mosaic.workspace.listBoards(), window.mosaic.workspace.current()]);
    const home = ws.workspace.homeBoardId;
    setHomeId(home);
    setBoards([...list].sort((a, b) => (a.id === home ? -1 : b.id === home ? 1 : a.title.localeCompare(b.title))));
    setBoardId(s.captureBoardId && list.some((b) => b.id === s.captureBoardId) ? s.captureBoardId : home);
  }, []);

  const reset = useCallback(() => {
    setText('');
    setImages([]);
    setPaths([]);
    setNote(null);
    setBusy(false);
    void load();
    requestAnimationFrame(() => textRef.current?.focus());
  }, [load]);

  useEffect(() => {
    document.title = 'Mosaic quick capture';
    document.documentElement.classList.add('capture-mode');
    void loadSettings().then(() => initThemes());
    reset();
    const off = window.mosaic.capture.onShown(reset);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') window.mosaic.capture.close();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      off();
      window.removeEventListener('keydown', onKey);
    };
  }, [reset]);

  const addPicturesFrom = async (files: File[]): Promise<boolean> => {
    const pics = files.filter((f) => f.type.startsWith('image/'));
    if (!pics.length) return false;
    const names = await Promise.all(
      pics.map(async (f) => window.mosaic.assets.saveImage(new Uint8Array(await f.arrayBuffer()), f.type.split('/')[1] ?? 'png'))
    );
    setImages((cur) => [...cur, ...names.filter((n) => !cur.includes(n))]);
    return true;
  };

  const onPaste = async (e: React.ClipboardEvent) => {
    const files = [...e.clipboardData.files];
    if (files.length) {
      e.preventDefault();
      const fromDisk = files.map((f) => window.mosaic.files.pathFor(f)).filter(Boolean);
      if (fromDisk.length) setPaths((cur) => [...new Set([...cur, ...fromDisk])]);
      else await addPicturesFrom(files);
      return;
    }
    if (!e.clipboardData.getData('text')) {
      const copied = await window.mosaic.files.clipboardPaths();
      if (copied.length) setPaths((cur) => [...new Set([...cur, ...copied])]);
    }
  };

  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setOver(false);
    const files = [...e.dataTransfer.files];
    const fromDisk = files.map((f) => window.mosaic.files.pathFor(f)).filter(Boolean);
    if (fromDisk.length) setPaths((cur) => [...new Set([...cur, ...fromDisk])]);
    else if (files.length) await addPicturesFrom(files);
    else {
      const t = e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain');
      if (t) setText((cur) => (cur ? `${cur}\n${t}` : t));
    }
  };

  const snip = async () => {
    setNote(null);
    try {
      const asset = await window.mosaic.capture.snip();
      if (asset) setImages((cur) => (cur.includes(asset) ? cur : [...cur, asset]));
    } catch (err) {
      setNote({ ok: false, text: String((err as Error)?.message ?? err).replace(/^Error invoking remote method '[^']+': (Error: )?/, '') });
    }
    textRef.current?.focus();
  };

  const pickFiles = async () => {
    const picked = await window.mosaic.files.pickFiles();
    if (picked.length) setPaths((cur) => [...new Set([...cur, ...picked])]);
  };

  const empty = !text.trim() && !images.length && !paths.length;
  const submit = async () => {
    if (empty || busy) return;
    setBusy(true);
    setNote(null);
    let res: CaptureResult;
    try {
      res = await window.mosaic.capture.submit({ boardId: boardId || null, text, images, paths });
    } catch (err) {
      res = { ok: false, boardTitle: '', count: 0, message: String((err as Error)?.message ?? err) };
    }
    if (res.ok) {
      void updateSettings({ captureBoardId: boardId === homeId ? null : boardId });
      setNote({ ok: true, text: `Added to “${res.boardTitle}”` });
      setTimeout(() => window.mosaic.capture.close(), 700);
    } else {
      setNote({ ok: false, text: res.message ?? 'That didn’t work.' });
      setBusy(false);
    }
  };

  return (
    <div
      className={`capture-window ${over ? 'drop-over' : ''}`}
      data-testid="capture-window"
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => void onDrop(e)}
    >
      <div className="capture-head">
        <Icon name="capture" size={16} />
        <span className="capture-title">Quick capture</span>
        <span className="spacer" />
        <button type="button" className="icon-btn" aria-label="Close" onClick={() => window.mosaic.capture.close()}>
          <Icon name="close" size={16} />
        </button>
      </div>
      <label className="capture-board">
        <span>Add to</span>
        <select className="text-input" value={boardId} onChange={(e) => setBoardId(e.target.value)} data-testid="capture-board">
          {boards.map((b) => (
            <option key={b.id} value={b.id}>{b.id === homeId ? `${b.title} (home)` : b.title}</option>
          ))}
        </select>
      </label>
      <textarea
        ref={textRef}
        className="capture-text"
        placeholder="Type a note, or paste a link, a picture or files…"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onPaste={(e) => void onPaste(e)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            void submit();
          }
        }}
        data-testid="capture-text"
        aria-label="Note or link"
      />
      {(images.length > 0 || paths.length > 0) && (
        <div className="capture-items" aria-label="Added items">
          {images.map((a) => (
            <span key={a} className="capture-chip picture">
              <img src={assetUrl(a)} alt="" />
              <button type="button" aria-label="Remove picture" onClick={() => setImages((cur) => cur.filter((x) => x !== a))}>
                <Icon name="close" size={12} />
              </button>
            </span>
          ))}
          {paths.map((p) => (
            <span key={p} className="capture-chip" title={p}>
              <Icon name="file" size={14} />
              <span className="capture-chip-name">{nameOf(p)}</span>
              <button type="button" aria-label={`Remove ${nameOf(p)}`} onClick={() => setPaths((cur) => cur.filter((x) => x !== p))}>
                <Icon name="close" size={12} />
              </button>
            </span>
          ))}
        </div>
      )}
      <div className="capture-foot">
        <button type="button" className="btn" onClick={() => void snip()} disabled={busy} data-testid="capture-snip">
          <Icon name="camera" size={16} /> Screenshot
        </button>
        <button type="button" className="btn" onClick={() => void pickFiles()} disabled={busy}>
          <Icon name="file" size={16} /> Files…
        </button>
        <span className="spacer" />
        {note && <span className={`capture-note ${note.ok ? 'ok' : 'bad'}`} role="status">{note.text}</span>}
        <button type="button" className="btn primary" disabled={empty || busy} onClick={() => void submit()} data-testid="capture-add" title="Ctrl+Enter">
          Add
        </button>
      </div>
    </div>
  );
}
