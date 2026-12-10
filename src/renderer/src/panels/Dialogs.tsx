import { useEffect, useRef, useState, type PointerEvent as RPE } from 'react';
import { assetUrl, type VersionInfo } from '@shared/api';
import { updateElement } from '@shared/boardOps';
import type { Crop, ImageContent } from '@shared/model';
import { command, getBoard, useBoardStore } from '../store/boardStore';
import { ui, useUi } from '../store/uiStore';
import { useElement } from '../cards/hooks';
import { Modal } from './Overlays';

/** Small "type a value" dialog (used for adding links). */
export function PromptDialog() {
  const prompt = useUi((s) => s.prompt);
  const [value, setValue] = useState('');
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    setValue(prompt?.initial ?? '');
    if (prompt)
      setTimeout(() => {
        const input = ref.current;
        if (!input) return;
        input.focus();
        // like Explorer: select the name but not the extension
        const dot = (prompt.initial ?? '').lastIndexOf('.');
        input.setSelectionRange(0, dot > 0 ? dot : input.value.length);
      }, 0);
  }, [prompt]);
  if (!prompt) return null;
  const close = () => ui().set({ prompt: null });
  return (
    <Modal title={prompt.title} onClose={close}>
      <form
        className="prompt-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (!value.trim()) return;
          close();
          prompt.onSubmit(value.trim());
        }}
      >
        <input
          ref={ref}
          className="text-input"
          placeholder={prompt.placeholder}
          value={value}
          aria-label={prompt.title}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => e.stopPropagation()}
        />
        <div className="dialog-buttons">
          <button type="button" className="btn" onClick={close}>Cancel</button>
          <button type="submit" className="btn primary" disabled={!value.trim()}>{prompt.submitLabel ?? 'Add'}</button>
        </div>
      </form>
    </Modal>
  );
}

type Handle = 'move' | 'nw' | 'ne' | 'sw' | 'se';
const MIN = 0.04;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Crop a picture by dragging a box over it. The original picture is kept, so a crop can always be undone. */
export function CropModal() {
  const id = useUi((s) => s.cropId);
  const el = useElement(id ?? '');
  const c = el?.type === 'image' ? (el.content as unknown as ImageContent) : null;
  const [crop, setCrop] = useState<Crop>({ x: 0, y: 0, w: 1, h: 1 });
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (c) setCrop(c.crop ?? { x: 0, y: 0, w: 1, h: 1 });
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!id || !c || !el) return null;
  const close = () => ui().set({ cropId: null });
  const save = (value: Crop | null) => {
    command(value ? 'Crop image' : 'Remove crop', (b) => updateElement(b, el.id, { content: { crop: value } }));
    close();
  };

  const start = (e: RPE, handle: Handle) => {
    e.preventDefault();
    e.stopPropagation();
    const r = box.current!.getBoundingClientRect();
    const s0 = { ...crop };
    const px = e.clientX;
    const py = e.clientY;
    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - px) / r.width;
      const dy = (ev.clientY - py) / r.height;
      let { x, y, w, h } = s0;
      if (handle === 'move') {
        x = clamp(s0.x + dx, 0, 1 - s0.w);
        y = clamp(s0.y + dy, 0, 1 - s0.h);
      } else {
        if (handle.includes('w')) {
          x = clamp(s0.x + dx, 0, s0.x + s0.w - MIN);
          w = s0.x + s0.w - x;
        }
        if (handle.includes('e')) w = clamp(s0.w + dx, MIN, 1 - s0.x);
        if (handle.includes('n')) {
          y = clamp(s0.y + dy, 0, s0.y + s0.h - MIN);
          h = s0.y + s0.h - y;
        }
        if (handle.includes('s')) h = clamp(s0.h + dy, MIN, 1 - s0.y);
      }
      setCrop({ x, y, w, h });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const pct = (v: number) => `${v * 100}%`;
  // fit the picture to the dialog (small pictures are scaled up so they can be cropped)
  const nw = c.naturalW || 4;
  const nh = c.naturalH || 3;
  const scale = Math.min(Math.min(900, window.innerWidth * 0.86) / nw, (window.innerHeight * 0.62) / nh);
  return (
    <Modal title="Crop image" onClose={close} wide>
      <div className="crop-stage">
        <div className="crop-box" ref={box} style={{ width: nw * scale, height: nh * scale }}>
          <img src={assetUrl(c.asset)} alt="" draggable={false} />
          <div className="crop-shade" style={{ left: pct(crop.x), top: pct(crop.y), width: pct(crop.w), height: pct(crop.h) }} onPointerDown={(e) => start(e, 'move')}>
            {(['nw', 'ne', 'sw', 'se'] as const).map((h) => (
              <span key={h} className={`crop-handle ${h}`} onPointerDown={(e) => start(e, h)} />
            ))}
          </div>
        </div>
      </div>
      <div className="dialog-buttons">
        <button type="button" className="btn" onClick={() => save(null)} disabled={!c.crop}>Show whole picture</button>
        <span style={{ flex: 1 }} />
        <button type="button" className="btn" onClick={close}>Cancel</button>
        <button type="button" className="btn primary" onClick={() => save(crop.w > 0.995 && crop.h > 0.995 ? null : crop)}>Crop</button>
      </div>
    </Modal>
  );
}

/** Board version history: earlier copies of this board that can be brought back (and undone again). */
export function HistoryPanel() {
  const open = useUi((s) => s.historyOpen);
  const boardId = useBoardStore((s) => s.board?.id);
  const [list, setList] = useState<VersionInfo[] | null>(null);
  const [busy, setBusy] = useState(false);
  const refresh = () => {
    if (boardId) void window.mosaic.versions.list(boardId).then(setList);
  };
  useEffect(() => {
    setList(null);
    if (open) refresh();
  }, [open, boardId]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!open) return null;
  const close = () => ui().set({ historyOpen: false });
  const saveNow = async () => {
    const b = getBoard();
    if (!b) return;
    setBusy(true);
    await window.mosaic.versions.saveNow(b);
    setBusy(false);
    refresh();
    ui().showToast('Saved a version of this board');
  };
  const restore = async (v: VersionInfo) => {
    const b = getBoard();
    if (!b) return;
    setBusy(true);
    try {
      // keep the current state too, so nothing is ever lost
      await window.mosaic.versions.saveNow(b);
      const old = await window.mosaic.versions.load(b.id, v.id);
      command('Restore earlier version', (d) => {
        d.elements = old.elements;
      });
      ui().select([]);
      close();
      ui().showToast(`Restored the version from ${fmt(v.at)}. Ctrl+Z to undo.`);
    } catch (err) {
      ui().showToast(`Couldn’t restore that version: ${String(err)}`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title="Board history" onClose={close}>
      <p className="muted small">
        Mosaic keeps a copy of this board every 10 minutes while you work (the newest 50). Restoring one also keeps a copy of how the board is now.
      </p>
      <div className="dialog-buttons" style={{ justifyContent: 'flex-start', marginTop: 4 }}>
        <button type="button" className="btn" onClick={() => void saveNow()} disabled={busy}>Save a version now</button>
      </div>
      <ul className="version-list" aria-label="Versions">
        {list === null && <li className="muted">Loading…</li>}
        {list?.length === 0 && <li className="muted">No earlier versions yet.</li>}
        {list?.map((v) => (
          <li key={v.id}>
            <div>
              <div className="version-when">{fmt(v.at)}</div>
              <div className="muted small">{v.label}{` · ${v.cards === 1 ? '1 card' : `${v.cards} cards`}`}</div>
            </div>
            <button type="button" className="btn" disabled={busy} onClick={() => void restore(v)}>Restore</button>
          </li>
        ))}
      </ul>
    </Modal>
  );
}

function fmt(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  const sameDay = d.toDateString() === today.toDateString();
  const time = d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  return sameDay ? `Today, ${time}` : `${d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}, ${time}`;
}
