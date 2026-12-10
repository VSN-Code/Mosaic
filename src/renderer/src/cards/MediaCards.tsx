import { memo, useEffect, useRef } from 'react';
import { assetUrl } from '@shared/api';
import { updateElement } from '@shared/boardOps';
import type { BoardElement, Crop, ImageContent, LinkContent } from '@shared/model';
import { command } from '../store/boardStore';
import { ui } from '../store/uiStore';
import { takeTypeahead } from '../editor/typeahead';
import { openLink } from './cardActions';

/** CSS that shows just the cropped part of a picture inside a box of the right shape. */
export function cropStyle(c: ImageContent): { frame: React.CSSProperties; img: React.CSSProperties } {
  const nw = c.naturalW || 4;
  const nh = c.naturalH || 3;
  const crop: Crop = c.crop ?? { x: 0, y: 0, w: 1, h: 1 };
  if (!c.crop) return { frame: { aspectRatio: `${nw} / ${nh}` }, img: { width: '100%', height: '100%' } };
  return {
    frame: { aspectRatio: `${nw * crop.w} / ${nh * crop.h}` },
    img: {
      position: 'absolute',
      width: `${100 / crop.w}%`,
      height: `${100 / crop.h}%`,
      left: `${(-crop.x / crop.w) * 100}%`,
      top: `${(-crop.y / crop.h) * 100}%`,
      maxWidth: 'none'
    }
  };
}

export const ImageBody = memo(function ImageBody({ el, editing }: { el: BoardElement; editing: boolean }) {
  const c = el.content as unknown as ImageContent;
  const st = cropStyle(c);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!editing || !ref.current) return;
    const keys = takeTypeahead().filter((k) => k.length === 1).join('');
    if (keys) setCaption(c.caption + keys);
    ref.current.focus();
  }, [editing]); // eslint-disable-line react-hooks/exhaustive-deps
  const setCaption = (caption: string) =>
    command('Edit caption', (b) => updateElement(b, el.id, { content: { caption } }), { coalesceKey: `cap:${el.id}` });
  return (
    <figure className="image-card">
      <div className="image-frame" style={st.frame}>
        {c.asset ? (
          <img src={assetUrl(c.asset)} alt={c.caption || 'Image'} draggable={false} style={st.img} loading="lazy" decoding="async" />
        ) : (
          <div className="image-missing">No picture</div>
        )}
      </div>
      {editing ? (
        <input
          ref={ref}
          className="caption-input"
          placeholder="Add a caption"
          value={c.caption}
          aria-label="Caption"
          onPointerDown={(e) => e.stopPropagation()}
          onChange={(e) => setCaption(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter' || e.key === 'Escape') ui().setEditing(null);
          }}
          onBlur={() => ui().editingId === el.id && ui().setEditing(null)}
        />
      ) : (
        c.caption && <figcaption>{c.caption}</figcaption>
      )}
    </figure>
  );
});

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

export const LinkBody = memo(function LinkBody({ el }: { el: BoardElement }) {
  const c = el.content as unknown as LinkContent;
  const host = hostOf(c.url);
  return (
    <div className="link-card">
      {c.image && (
        <div className="link-image">
          <img src={assetUrl(c.image)} alt="" draggable={false} loading="lazy" decoding="async" />
        </div>
      )}
      <div className="link-body">
        <a
          className="link-title no-drag"
          href={c.url}
          onClick={(e) => {
            e.preventDefault();
            openLink(el);
          }}
          title={c.url}
        >
          {c.title || host}
        </a>
        {c.description && <div className="link-desc">{c.description}</div>}
        <div className="link-site">
          <span className="link-dot" aria-hidden />
          {c.siteName && c.siteName !== host ? `${c.siteName} · ${host}` : host}
          {!c.fetchedAt && <span className="muted"> · no preview</span>}
        </div>
      </div>
    </div>
  );
});
