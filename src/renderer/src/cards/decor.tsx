import type { CSSProperties, MouseEvent } from 'react';
import { CARD_COLORS, type BoardElement } from '@shared/model';
import { screenToWorld } from '../canvas/viewport';
import { ui, useUi } from '../store/uiStore';

/** Card colour: a palette key (themed via CSS) or, for old/imported data, a raw CSS colour. */
export function colorProps(el: BoardElement): { 'data-color'?: string; style?: CSSProperties } {
  const c = el.style.color;
  if (typeof c !== 'string' || !c) return {};
  if ((CARD_COLORS as readonly string[]).includes(c)) return { 'data-color': c };
  return { style: { background: c } };
}

const LABEL_HUES = [8, 32, 50, 140, 175, 205, 250, 290, 330];
export function labelHue(label: string): number {
  let h = 0;
  for (const ch of label) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return LABEL_HUES[h % LABEL_HUES.length]!;
}

export function LabelChips({ labels }: { labels: string[] }) {
  if (!labels.length) return null;
  return (
    <div className="label-chips">
      {labels.map((l) => (
        <span key={l} className="label-chip" style={{ ['--h' as string]: labelHue(l) }}>
          {l}
        </span>
      ))}
    </div>
  );
}

/** True if a label filter is active and this card doesn't match it. */
export function useDimmed(el: BoardElement | undefined): boolean {
  return useUi((s) => !!s.labelFilter && !!el && !el.labels.includes(s.labelFilter));
}

export function openCardMenu(e: MouseEvent, id: string): void {
  e.preventDefault();
  e.stopPropagation();
  const st = ui();
  if (!st.selection.includes(id)) st.select([id]);
  st.set({ contextMenu: { x: e.clientX, y: e.clientY, world: screenToWorld(e.clientX, e.clientY), targetId: id } });
}

export function LockBadge({ locked }: { locked: boolean }) {
  if (!locked) return null;
  return (
    <span className="lock-badge" title="Locked — right-click to unlock" aria-label="Locked">
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <rect x="5" y="11" width="14" height="10" rx="2" />
        <path d="M8 11V7a4 4 0 0 1 8 0v4" />
      </svg>
    </span>
  );
}
