import { memo, useEffect, useRef, useState } from 'react';
import { updateElement } from '@shared/boardOps';
import type { BoardElement, HeadingContent, SwatchContent } from '@shared/model';
import { command } from '../store/boardStore';
import { ui } from '../store/uiStore';
import { takeTypeahead } from '../editor/typeahead';
import { useRemoveIfEmptyOnExit } from './lifecycle';

// ---------------- heading ----------------
export const HeadingBody = memo(function HeadingBody({ el, editing }: { el: BoardElement; editing: boolean }) {
  const text = (el.content as unknown as HeadingContent).text ?? '';
  useRemoveIfEmptyOnExit(el.id, editing, (cur) => !String(cur.content.text ?? '').trim());
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!editing || !ref.current) return;
    const keys = takeTypeahead().filter((k) => k.length === 1).join('');
    if (keys) command('Edit heading', (b) => updateElement(b, el.id, { content: { text: text + keys } }), { coalesceKey: `h:${el.id}` });
    ref.current.focus();
    ref.current.setSelectionRange(9999, 9999);
  }, [editing]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const t = ref.current;
    if (t) {
      t.style.height = '0px';
      t.style.height = `${t.scrollHeight}px`;
    }
  }, [text, editing]);
  if (editing) {
    return (
      <textarea
        ref={ref}
        className="heading-text heading-input"
        value={text}
        rows={1}
        placeholder="Heading"
        aria-label="Heading"
        onPointerDown={(e) => e.stopPropagation()}
        onChange={(e) => command('Edit heading', (b) => updateElement(b, el.id, { content: { text: e.target.value } }), { coalesceKey: `h:${el.id}` })}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape' || (e.key === 'Enter' && !e.shiftKey)) {
            e.preventDefault();
            ui().setEditing(null);
          }
        }}
        onBlur={() => ui().editingId === el.id && ui().setEditing(null)}
      />
    );
  }
  return <div className={`heading-text ${text ? '' : 'placeholder'}`}>{text || 'Heading'}</div>;
});

// ---------------- colour swatch ----------------
export function hexToRgb(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  let h = m[1]!;
  if (h.length === 3) h = [...h].map((c) => c + c).join('');
  const n = parseInt(h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function normalizeHex(v: string): string | null {
  const rgb = hexToRgb(v);
  return rgb ? `#${rgb.map((x) => x.toString(16).padStart(2, '0')).join('')}` : null;
}

function readableOn(hex: string): string {
  const rgb = hexToRgb(hex) ?? [0, 0, 0];
  const lum = (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255;
  return lum > 0.55 ? '#111' : '#fff';
}

async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    ui().showToast(`Copied ${text}`);
  } catch {
    ui().showToast('Couldn’t copy to the clipboard');
  }
}

export const SwatchBody = memo(function SwatchBody({ el, editing }: { el: BoardElement; editing: boolean }) {
  const c = el.content as unknown as SwatchContent;
  const color = normalizeHex(c.color) ?? '#000000';
  const rgb = hexToRgb(color)!;
  const [hexDraft, setHexDraft] = useState(color);
  useEffect(() => setHexDraft(color), [color]);
  const set = (patch: Partial<SwatchContent>, key?: string) =>
    command('Edit swatch', (b) => updateElement(b, el.id, { content: patch }), { coalesceKey: key });

  return (
    <div className="swatch">
      <div className="swatch-color" style={{ background: color, color: readableOn(color) }}>
        {editing && (
          <input
            type="color"
            className="swatch-picker"
            value={color}
            aria-label="Pick colour"
            onPointerDown={(e) => e.stopPropagation()}
            onChange={(e) => set({ color: e.target.value }, `sw:${el.id}`)}
          />
        )}
      </div>
      {editing ? (
        <div className="swatch-edit" onPointerDown={(e) => e.stopPropagation()}>
          <input
            className="swatch-name-input"
            placeholder="Name"
            value={c.name ?? ''}
            aria-label="Colour name"
            autoFocus
            onChange={(e) => set({ name: e.target.value }, `swn:${el.id}`)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter' || e.key === 'Escape') ui().setEditing(null);
            }}
          />
          <input
            className="swatch-hex-input"
            value={hexDraft}
            aria-label="Hex colour"
            onChange={(e) => {
              setHexDraft(e.target.value);
              const n = normalizeHex(e.target.value);
              if (n) set({ color: n }, `sw:${el.id}`);
            }}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter' || e.key === 'Escape') ui().setEditing(null);
            }}
          />
        </div>
      ) : (
        <div className="swatch-info">
          {c.name && <div className="swatch-name">{c.name}</div>}
          <button type="button" className="swatch-code no-drag" title="Click to copy" onClick={() => void copy(color.toUpperCase())}>
            {color.toUpperCase()}
          </button>
          <button type="button" className="swatch-code no-drag muted" title="Click to copy" onClick={() => void copy(`rgb(${rgb.join(', ')})`)}>
            rgb({rgb.join(', ')})
          </button>
        </div>
      )}
    </div>
  );
});

// ---------------- frame ----------------
export const FrameBody = memo(function FrameBody({ el, editing }: { el: BoardElement; editing: boolean }) {
  const title = String(el.content.title ?? '');
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!editing || !ref.current) return;
    const keys = takeTypeahead().filter((k) => k.length === 1).join('');
    if (keys) command('Rename frame', (b) => updateElement(b, el.id, { content: { title: title + keys } }), { coalesceKey: `fr:${el.id}` });
    ref.current.focus();
    ref.current.select();
  }, [editing]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="frame">
      <div className="frame-title">
        {editing ? (
          <input
            ref={ref}
            value={title}
            placeholder="Frame name"
            aria-label="Frame name"
            onPointerDown={(e) => e.stopPropagation()}
            onChange={(e) => command('Rename frame', (b) => updateElement(b, el.id, { content: { title: e.target.value } }), { coalesceKey: `fr:${el.id}` })}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter' || e.key === 'Escape') ui().setEditing(null);
            }}
            onBlur={() => ui().editingId === el.id && ui().setEditing(null)}
          />
        ) : (
          <span className={title ? '' : 'placeholder'}>{title || 'Frame'}</span>
        )}
      </div>
      <div className="frame-edge top" />
      <div className="frame-edge right" />
      <div className="frame-edge bottom" />
      <div className="frame-edge left" />
    </div>
  );
});
