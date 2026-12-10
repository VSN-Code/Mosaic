import { memo, useRef, useState, type PointerEvent as RPE } from 'react';
import type { BoardElement, SketchContent, SketchStroke } from '@shared/model';
import { command } from '../store/boardStore';
import { ui } from '../store/uiStore';

export const SKETCH_COLORS = ['#f2f2f4', '#ff6b6b', '#ffb36b', '#f5d76e', '#6fd48f', '#6ea8ff', '#b190ff', '#16171b'];
const MAX_POINTS = 4000;

/** Smooth path through the points (quadratic curves between midpoints). */
export function strokePath(points: number[]): string {
  if (points.length < 2) return '';
  if (points.length === 2) return `M${points[0]},${points[1]} l0.01,0`;
  let d = `M${points[0]},${points[1]}`;
  for (let i = 2; i < points.length - 2; i += 2) {
    const mx = (points[i]! + points[i + 2]!) / 2;
    const my = (points[i + 1]! + points[i + 3]!) / 2;
    d += ` Q${points[i]},${points[i + 1]} ${mx.toFixed(1)},${my.toFixed(1)}`;
  }
  d += ` L${points[points.length - 2]},${points[points.length - 1]}`;
  return d;
}

function StrokeView({ s }: { s: SketchStroke }) {
  return (
    <path
      d={strokePath(s.points)}
      fill="none"
      stroke={s.color}
      strokeWidth={s.width}
      strokeLinecap="round"
      strokeLinejoin="round"
      opacity={s.tool === 'highlighter' ? 0.35 : 1}
    />
  );
}

type Tool = 'pen' | 'highlighter' | 'eraser';

export const SketchBody = memo(function SketchBody({ el, editing }: { el: BoardElement; editing: boolean }) {
  const c = el.content as unknown as SketchContent;
  const strokes = c.strokes ?? [];
  const vw = c.viewW || 360;
  const vh = c.viewH || 260;
  const svg = useRef<SVGSVGElement>(null);
  const [tool, setTool] = useState<Tool>('pen');
  const [color, setColor] = useState(SKETCH_COLORS[0]!);
  const [size, setSize] = useState(3);
  const [live, setLive] = useState<SketchStroke | null>(null);

  const toView = (e: { clientX: number; clientY: number }) => {
    const m = svg.current!.getScreenCTM();
    if (!m) return { x: 0, y: 0 };
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    return { x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 };
  };

  const eraseAt = (p: { x: number; y: number }, key: string) => {
    const r = 8;
    command('Erase', (b) => {
      const e = b.elements[el.id];
      if (!e) return;
      const sc = e.content as unknown as SketchContent;
      const keep = sc.strokes.filter((s) => {
        for (let i = 0; i < s.points.length; i += 2) {
          if (Math.hypot(s.points[i]! - p.x, s.points[i + 1]! - p.y) <= r + s.width / 2) return false;
        }
        return true;
      });
      if (keep.length !== sc.strokes.length) sc.strokes = keep;
    }, { coalesceKey: key });
  };

  const down = (e: RPE<SVGSVGElement>) => {
    if (!editing || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    (e.target as Element).setPointerCapture?.(e.pointerId);
    const p0 = toView(e);
    if (tool === 'eraser') {
      const key = `erase:${el.id}:${Date.now()}`;
      eraseAt(p0, key);
      const move = (ev: PointerEvent) => eraseAt(toView(ev), key);
      const up = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      return;
    }
    const stroke: SketchStroke = {
      tool,
      color,
      width: tool === 'highlighter' ? size * 4 : size,
      points: [p0.x, p0.y]
    };
    setLive(stroke);
    const move = (ev: PointerEvent) => {
      const p = toView(ev);
      const pts = stroke.points;
      const lx = pts[pts.length - 2]!;
      const ly = pts[pts.length - 1]!;
      if (Math.hypot(p.x - lx, p.y - ly) < 1.5 || pts.length >= MAX_POINTS) return;
      stroke.points = [...pts, p.x, p.y];
      setLive({ ...stroke });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setLive(null);
      command('Draw', (b) => {
        const e2 = b.elements[el.id];
        if (!e2) return;
        (e2.content as unknown as SketchContent).strokes.push(stroke);
      });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  return (
    <div className={`sketch ${editing ? 'editing' : ''}`}>
      <svg
        ref={svg}
        className="sketch-svg"
        viewBox={`0 0 ${vw} ${vh}`}
        preserveAspectRatio="xMidYMid meet"
        onPointerDown={down}
        data-testid="sketch-surface"
      >
        {strokes.map((s, i) => <StrokeView key={i} s={s} />)}
        {live && <StrokeView s={live} />}
      </svg>
      {!editing && strokes.length === 0 && <div className="empty-hint sketch-hint">Double-click to draw</div>}
      {editing && (
        <div className="sketch-tools" role="toolbar" aria-label="Drawing tools" onPointerDown={(e) => e.stopPropagation()}>
          <button type="button" className={tool === 'pen' ? 'on' : ''} onClick={() => setTool('pen')} title="Pen">✎</button>
          <button type="button" className={tool === 'highlighter' ? 'on' : ''} onClick={() => setTool('highlighter')} title="Highlighter">▮</button>
          <button type="button" className={tool === 'eraser' ? 'on' : ''} onClick={() => setTool('eraser')} title="Eraser">⌫</button>
          <span className="sep" />
          {SKETCH_COLORS.map((col) => (
            <button
              key={col}
              type="button"
              className={`sketch-color ${color === col ? 'on' : ''}`}
              style={{ background: col }}
              aria-label={`Colour ${col}`}
              onClick={() => {
                setColor(col);
                if (tool === 'eraser') setTool('pen');
              }}
            />
          ))}
          <span className="sep" />
          {[2, 3, 6].map((w) => (
            <button key={w} type="button" className={size === w ? 'on' : ''} onClick={() => setSize(w)} title={`Size ${w}`}>
              <span className="dot" style={{ width: w + 2, height: w + 2 }} />
            </button>
          ))}
          <span className="sep" />
          <button type="button" onClick={() => ui().setEditing(null)} title="Done (Esc)">Done</button>
        </div>
      )}
    </div>
  );
});
