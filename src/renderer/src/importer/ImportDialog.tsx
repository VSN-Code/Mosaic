/** "Import from Milanote": pick an export file or paste a connector's JSON, see what's in it, import. */
import { useState } from 'react';
import type { ImportBoard } from '@shared/milanote';
import { ui, useUi } from '../store/uiStore';
import { Modal } from '../panels/Overlays';
import { openBoard } from '../actions';
import { countImport, outlineFrom, runImport } from './milanoteImport';

const message = (err: unknown) => String((err as Error)?.message ?? err);

export function ImportDialog() {
  const open = useUi((s) => s.importOpen);
  const [pasted, setPasted] = useState('');
  const [outline, setOutline] = useState<ImportBoard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!open) return null;

  const close = () => {
    ui().set({ importOpen: false });
    setOutline(null);
    setError(null);
    setPasted('');
  };
  const pick = async () => {
    setError(null);
    setBusy(true);
    try {
      const src = await window.mosaic.importer.pickMilanote();
      if (src) setOutline(outlineFrom(src));
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  };
  const readPasted = () => {
    setError(null);
    try {
      setOutline(outlineFrom({ name: '', json: pasted, markdown: [], images: {} }));
    } catch (err) {
      setError(err instanceof SyntaxError ? 'That isn’t complete JSON. Copy the whole reply and try again.' : message(err));
    }
  };
  const go = async () => {
    if (!outline) return;
    setBusy(true);
    try {
      const r = await runImport(outline);
      close();
      ui().showToast(`Imported “${outline.title}”: ${r.boards} board${r.boards === 1 ? '' : 's'}, ${r.cards} card${r.cards === 1 ? '' : 's'}.`, {
        label: 'Open',
        run: () => void openBoard(r.boardId)
      });
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  };
  const stats = outline ? countImport(outline) : null;

  return (
    <Modal title="Import from Milanote" onClose={close}>
      <div className="import-dialog" data-testid="import-dialog">
        {outline && stats ? (
          <>
            <p data-testid="import-summary">
              Found <b>{outline.title}</b> with {stats.boards} board{stats.boards === 1 ? '' : 's'} and {stats.cards} card{stats.cards === 1 ? '' : 's'}.
            </p>
            <p className="muted small">
              It becomes a new board inside the one you have open. Arrows aren’t brought over, and pictures stored on Milanote’s
              website become links to them (Mosaic doesn’t download anything).
            </p>
            {error && <p className="error-text">{error}</p>}
            <div className="dialog-buttons">
              <button type="button" className="btn" onClick={() => setOutline(null)} disabled={busy}>Back</button>
              <span className="spacer" />
              <button type="button" className="btn primary" onClick={() => void go()} disabled={busy} data-testid="import-go">
                {busy ? 'Importing…' : 'Import'}
              </button>
            </div>
          </>
        ) : (
          <>
            <section className="import-way">
              <h3>From a Milanote export</h3>
              <p className="muted small">In Milanote, open the board and choose <b>Export → Markdown</b>. Then pick the file it made (.zip, .md or .txt).</p>
              <button type="button" className="btn" onClick={() => void pick()} disabled={busy} data-testid="import-pick">
                {busy ? 'Reading…' : 'Choose file…'}
              </button>
            </section>
            <section className="import-way">
              <h3>From Claude’s Milanote connector</h3>
              <p className="muted small">Ask Claude to get the board with the Milanote connector, copy the JSON it returns, and paste it here.</p>
              <textarea
                className="text-input import-paste"
                rows={6}
                placeholder="Paste the board’s JSON here"
                value={pasted}
                onChange={(e) => setPasted(e.target.value)}
                onKeyDown={(e) => e.stopPropagation()}
                data-testid="import-paste"
                aria-label="Milanote board JSON"
              />
              <div className="dialog-buttons">
                <button type="button" className="btn" disabled={!pasted.trim()} onClick={readPasted} data-testid="import-read">Read pasted JSON</button>
              </div>
            </section>
            {error && <p className="error-text" role="alert">{error}</p>}
          </>
        )}
      </div>
    </Modal>
  );
}
