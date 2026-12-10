/**
 * The full-screen screenshot window: shows a still picture of the screen; drag a box to keep that part.
 * Esc or a right-click cancels.
 */
import { useEffect, useRef, useState } from 'react';

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

const norm = (a: { x: number; y: number }, b: { x: number; y: number }): Box => ({
  x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y)
});

export function SnipView() {
  const [url, setUrl] = useState<string | null>(null);
  const [box, setBox] = useState<Box | null>(null);
  const start = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    document.title = 'Mosaic screenshot';
    document.documentElement.classList.add('snip-mode');
    let made: string | null = null;
    void window.mosaic.snip.job().then((job) => {
      if (!job) {
        window.mosaic.snip.done(null);
        return;
      }
      made = URL.createObjectURL(new Blob([job.png as Uint8Array<ArrayBuffer>], { type: 'image/png' }));
      setUrl(made);
    });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') window.mosaic.snip.done(null);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      if (made) URL.revokeObjectURL(made);
    };
  }, []);

  return (
    <div
      className="snip-window"
      data-testid="snip-window"
      onContextMenu={(e) => {
        e.preventDefault();
        window.mosaic.snip.done(null);
      }}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        (e.target as HTMLElement).setPointerCapture(e.pointerId);
        start.current = { x: e.clientX, y: e.clientY };
        setBox({ x: e.clientX, y: e.clientY, w: 0, h: 0 });
      }}
      onPointerMove={(e) => {
        if (start.current) setBox(norm(start.current, { x: e.clientX, y: e.clientY }));
      }}
      onPointerUp={(e) => {
        if (!start.current) return;
        const b = norm(start.current, { x: e.clientX, y: e.clientY });
        start.current = null;
        if (b.w < 4 || b.h < 4) {
          setBox(null);
          return;
        }
        window.mosaic.snip.done(b);
      }}
    >
      {url && <img className="snip-shot" src={url} alt="" draggable={false} />}
      {box ? (
        <div className="snip-box" style={{ left: box.x, top: box.y, width: box.w, height: box.h }}>
          {box.w > 40 && <span className="snip-size">{Math.round(box.w)} × {Math.round(box.h)}</span>}
        </div>
      ) : (
        <div className="snip-dim" />
      )}
      {!box && <div className="snip-hint">Drag a box around what you want on the board · Esc to cancel</div>}
    </div>
  );
}
