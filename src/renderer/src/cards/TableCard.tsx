import { memo, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { flushSync } from 'react-dom';
import type { BoardElement, TableCell, TableContent } from '@shared/model';
import { command } from '../store/boardStore';
import { ui } from '../store/uiStore';
import { takeTypeahead } from '../editor/typeahead';

const MAX_ROWS = 200;
const MAX_COLS = 30;

function setTable(id: string, label: string, fn: (t: TableContent) => void, coalesceKey?: string) {
  command(label, (b) => {
    const e = b.elements[id];
    if (!e) return;
    fn(e.content as unknown as TableContent);
    e.updatedAt = new Date().toISOString();
  }, { coalesceKey });
}

const emptyRow = (n: number): TableCell[] => Array.from({ length: n }, () => ({ t: '' }));

export const TableBody = memo(function TableBody({ el, editing }: { el: BoardElement; editing: boolean }) {
  const t = el.content as unknown as TableContent;
  const rows = t.rows?.length ? t.rows : [emptyRow(3)];
  const cols = Math.max(1, ...rows.map((r) => r.length));
  const weights = Array.from({ length: cols }, (_, i) => Math.max(0.2, t.colWidths?.[i] ?? 1));
  const total = weights.reduce((a, b) => a + b, 0);
  const [cell, setCell] = useState<[number, number]>([0, 0]);
  const tableRef = useRef<HTMLTableElement>(null);

  useEffect(() => {
    if (!editing) return;
    const typed = takeTypeahead().filter((k) => k.length === 1).join('');
    if (typed) setTable(el.id, 'Edit cell', (tt) => { tt.rows[0]![0]!.t += typed; }, `cell:${el.id}:0:0`);
    setCell([0, 0]);
  }, [editing]); // eslint-disable-line react-hooks/exhaustive-deps

  const focusCell = (r: number, c: number) => {
    setCell([r, c]);
    const find = () => tableRef.current?.querySelector<HTMLTextAreaElement>(`[data-cell="${r}:${c}"]`);
    const now = find();
    if (now) now.focus();
    else requestAnimationFrame(() => find()?.focus()); // a row that is being added
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>, r: number, c: number) => {
    e.stopPropagation();
    if (e.key === 'Escape') return ui().setEditing(null);
    if (e.key === 'Tab') {
      e.preventDefault();
      let nr = r;
      let nc = c + (e.shiftKey ? -1 : 1);
      if (nc >= cols) { nc = 0; nr++; }
      if (nc < 0) { nc = cols - 1; nr--; }
      if (nr >= rows.length) {
        // render the new row right away so typing continues in it
        flushSync(() => setTable(el.id, 'Add row', (tt) => { tt.rows.push(emptyRow(cols)); }));
      }
      if (nr >= 0) focusCell(nr, nc);
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (r + 1 < rows.length) focusCell(r + 1, c);
      else {
        flushSync(() => setTable(el.id, 'Add row', (tt) => { if (tt.rows.length < MAX_ROWS) tt.rows.push(emptyRow(cols)); }));
        focusCell(r + 1, c);
      }
    }
    if (e.key === 'ArrowUp' && r > 0 && (e.currentTarget.selectionStart ?? 0) === 0) focusCell(r - 1, c);
    if (e.key === 'ArrowDown' && r + 1 < rows.length && e.currentTarget.selectionEnd === e.currentTarget.value.length) focusCell(r + 1, c);
  };

  const [r0, c0] = cell;
  const cur = rows[r0]?.[c0];
  const ops = {
    addRow: () => setTable(el.id, 'Add row', (tt) => { if (tt.rows.length < MAX_ROWS) tt.rows.splice(r0 + 1, 0, emptyRow(cols)); }),
    addCol: () => setTable(el.id, 'Add column', (tt) => {
      if (cols >= MAX_COLS) return;
      for (const row of tt.rows) row.splice(c0 + 1, 0, { t: '' });
      tt.colWidths = [...weights.slice(0, c0 + 1), 1, ...weights.slice(c0 + 1)];
    }),
    delRow: () => rows.length > 1 && setTable(el.id, 'Remove row', (tt) => { tt.rows.splice(r0, 1); }),
    delCol: () => cols > 1 && setTable(el.id, 'Remove column', (tt) => {
      for (const row of tt.rows) row.splice(c0, 1);
      tt.colWidths = weights.filter((_, i) => i !== c0);
    }),
    bold: () => setTable(el.id, 'Bold', (tt) => { const x = tt.rows[r0]?.[c0]; if (x) x.b = !x.b; }),
    align: (a: 'left' | 'center' | 'right') => setTable(el.id, 'Align cell', (tt) => {
      for (const row of tt.rows) { const x = row[c0]; if (x) x.a = a; }
    }),
    header: () => setTable(el.id, 'Header row', (tt) => { tt.header = !tt.header; })
  };

  const startColResize = (e: React.PointerEvent, i: number) => {
    e.preventDefault();
    e.stopPropagation();
    const table = tableRef.current!;
    const width = table.getBoundingClientRect().width;
    const startX = e.clientX;
    const start = [...weights];
    const move = (ev: PointerEvent) => {
      const delta = ((ev.clientX - startX) / width) * total;
      const a = Math.max(0.2, start[i]! + delta);
      const b = Math.max(0.2, start[i + 1]! - (a - start[i]!));
      const next = [...start];
      next[i] = a;
      next[i + 1] = b;
      setTable(el.id, 'Resize column', (tt) => { tt.colWidths = next.map((w) => Math.round(w * 100) / 100); }, `colw:${el.id}`);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  return (
    <div className={`table-card ${editing ? 'editing' : ''}`} onPointerDown={editing ? (e) => e.stopPropagation() : undefined} onDoubleClick={editing ? (e) => e.stopPropagation() : undefined}>
      {editing && (
        <div className="table-tools" role="toolbar" aria-label="Table tools">
          <button type="button" onClick={ops.addRow} title="Add row below">+ Row</button>
          <button type="button" onClick={ops.addCol} title="Add column to the right">+ Col</button>
          <button type="button" onClick={ops.delRow} disabled={rows.length < 2} title="Remove this row">− Row</button>
          <button type="button" onClick={ops.delCol} disabled={cols < 2} title="Remove this column">− Col</button>
          <span className="sep" />
          <button type="button" className={cur?.b ? 'on' : ''} onClick={ops.bold} title="Bold cell"><b>B</b></button>
          <button type="button" onClick={() => ops.align('left')} title="Align column left">⯇</button>
          <button type="button" onClick={() => ops.align('center')} title="Centre column">≡</button>
          <button type="button" onClick={() => ops.align('right')} title="Align column right">⯈</button>
          <button type="button" className={t.header ? 'on' : ''} onClick={ops.header} title="First row is a header">Header</button>
        </div>
      )}
      <table ref={tableRef} className={t.header ? 'has-header' : ''}>
        <colgroup>
          {weights.map((w, i) => <col key={i} style={{ width: `${(w / total) * 100}%` }} />)}
        </colgroup>
        <tbody>
          {rows.map((row, r) => (
            <tr key={r}>
              {Array.from({ length: cols }, (_, c) => {
                const x = row[c] ?? { t: '' };
                const Tag = t.header && r === 0 ? 'th' : 'td';
                return (
                  <Tag key={c} style={{ textAlign: x.a ?? 'left', fontWeight: x.b ? 700 : undefined }} className={editing && r === r0 && c === c0 ? 'current' : ''}>
                    {editing ? (
                      <CellInput
                        value={x.t}
                        r={r}
                        c={c}
                        autoFocus={r === 0 && c === 0}
                        onFocus={() => setCell([r, c])}
                        onChange={(v) => setTable(el.id, 'Edit cell', (tt) => {
                          while (tt.rows[r]!.length <= c) tt.rows[r]!.push({ t: '' });
                          tt.rows[r]![c]!.t = v.slice(0, 5000);
                        }, `cell:${el.id}:${r}:${c}`)}
                        onKeyDown={(e) => onKey(e, r, c)}
                      />
                    ) : (
                      x.t
                    )}
                    {editing && r === 0 && c < cols - 1 && <span className="col-resizer" onPointerDown={(e) => startColResize(e, c)} />}
                  </Tag>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
});

function CellInput({ value, r, c, autoFocus, onChange, onKeyDown, onFocus }: {
  value: string; r: number; c: number; autoFocus: boolean;
  onChange(v: string): void; onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>): void; onFocus(): void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const t = ref.current;
    if (!t) return;
    t.style.height = '0px';
    t.style.height = `${t.scrollHeight}px`;
  }, [value]);
  useEffect(() => {
    if (autoFocus) ref.current?.focus();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <textarea
      ref={ref}
      className="cell-input"
      rows={1}
      value={value}
      data-cell={`${r}:${c}`}
      aria-label={`Row ${r + 1}, column ${c + 1}`}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={onKeyDown}
      onFocus={() => {
        // keys typed while the table was opening
        const typed = takeTypeahead().filter((k) => k.length === 1).join('');
        if (typed) onChange(value + typed);
        onFocus();
      }}
    />
  );
}
