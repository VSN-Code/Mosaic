/**
 * Claude in Mosaic's window: Settings → Claude (permissions and setup), the activity log with
 * "Undo Claude's last change", and the button in the top bar that opens it.
 */
import { useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import type { ClaudeActivity, ClaudeStatus, ConnectorSetup } from '@shared/claudeTools';
import { ui, useUi } from '../store/uiStore';
import { updateSettings, useSettings } from '../store/settingsStore';
import { Modal } from '../panels/Overlays';
import { Icon } from '../panels/Icon';
import { Toggle } from '../panels/SettingsPanel';
import { openBoard } from '../actions';

interface ClaudeState {
  status: ClaudeStatus | null;
  activity: ClaudeActivity[];
  /** Newest entry the user has seen (the top-bar dot shows anything newer). */
  seenAt: string;
}

export const useClaude = create<ClaudeState>(() => ({ status: null, activity: [], seenAt: new Date().toISOString() }));

/** Keeps the status and activity log up to date. */
export function installClaudeState(): () => void {
  void window.mosaic.claude.status().then((status) => useClaude.setState({ status }));
  void window.mosaic.claude.activity().then((activity) => useClaude.setState({ activity }));
  const a = window.mosaic.claude.onStatus((status) => useClaude.setState({ status }));
  const b = window.mosaic.claude.onActivity((activity) => useClaude.setState({ activity }));
  return () => {
    a();
    b();
  };
}

const errorText = (err: unknown) => String((err as Error)?.message ?? err);

export async function undoClaudeLast(): Promise<void> {
  const r = await window.mosaic.claude.undoLast();
  if (!r.ok) ui().showToast(r.error ?? 'Claude’s last change couldn’t be undone.');
  else if (r.result && typeof r.result === 'object' && 'message' in r.result) {
    const msg = String((r.result as { message: string }).message);
    if (msg.startsWith('There is nothing')) ui().showToast('There is nothing of Claude’s left to undo.');
  }
}

/** Top bar: opens the activity log; a dot shows Claude changed something since it was last looked at. */
export function ClaudeButton() {
  const activity = useClaude((s) => s.activity);
  const seenAt = useClaude((s) => s.seenAt);
  const running = useClaude((s) => s.status?.running ?? false);
  const fresh = activity.filter((e) => e.at > seenAt).length;
  const label = fresh ? `Claude — ${fresh} new change${fresh === 1 ? '' : 's'}` : 'Claude activity';
  if (!running && !activity.length) return null;
  return (
    <button type="button" className="icon-btn bell-btn" onClick={() => ui().set({ claudeOpen: true })} title={label} aria-label={label} data-testid="open-claude">
      <Icon name="spark" />
      {fresh > 0 && <span className="bell-count claude-count" aria-hidden>{fresh > 99 ? '99+' : fresh}</span>}
    </button>
  );
}

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' });

function ActivityRow({ e }: { e: ClaudeActivity }) {
  return (
    <li className={`claude-row ${e.status} ${e.undone ? 'undone' : ''}`} data-testid="claude-row">
      <div className="claude-row-head">
        <span className="claude-badge" title="Made by Claude">by Claude</span>
        <b>{e.title}</b>
        {e.status !== 'done' && <span className={`claude-state ${e.status}`}>{e.status === 'refused' ? 'Not allowed' : 'Didn’t work'}</span>}
        {e.undone && <span className="claude-state undone">Undone</span>}
        <span className="spacer" />
        <span className="muted small">{when(e.at)}</span>
      </div>
      <div className="claude-row-msg">{e.message}</div>
      {e.boardId && !e.undone && e.status === 'done' && (
        <button type="button" className="btn link-btn small" onClick={() => { ui().set({ claudeOpen: false }); void openBoard(e.boardId!); }}>
          Open “{e.boardTitle ?? 'board'}”
        </button>
      )}
    </li>
  );
}

export function ClaudeActivityPanel() {
  const open = useUi((s) => s.claudeOpen);
  const activity = useClaude((s) => s.activity);
  const status = useClaude((s) => s.status);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) useClaude.setState({ seenAt: new Date().toISOString() });
  }, [open, activity]);
  if (!open) return null;
  const close = () => ui().set({ claudeOpen: false });
  const list = [...activity].reverse();
  const canUndo = activity.some((e) => e.undoable && !e.undone && e.status === 'done');
  return (
    <Modal title="Claude activity" onClose={close} wide>
      <div className="claude-panel" data-testid="claude-panel">
        <p className="muted small">
          {status?.running
            ? 'Claude can use Mosaic while it’s open (or in the tray). Every change Claude makes is listed here and can be undone, like your own.'
            : 'Claude can’t use Mosaic right now: it’s switched off in Settings → Claude.'}
        </p>
        <div className="dialog-buttons">
          <button
            type="button"
            className="btn primary"
            disabled={!canUndo || busy}
            onClick={async () => {
              setBusy(true);
              try {
                await undoClaudeLast();
              } catch (err) {
                ui().showToast(errorText(err));
              } finally {
                setBusy(false);
              }
            }}
            data-testid="claude-undo-last"
          >
            <Icon name="undo" size={16} /> Undo Claude’s last change
          </button>
          <span className="spacer" />
          <button type="button" className="btn" disabled={!activity.length} onClick={() => void window.mosaic.claude.clearActivity()}>Clear list</button>
          <button type="button" className="btn" onClick={() => ui().set({ claudeOpen: false, settingsOpen: true })}>Settings…</button>
        </div>
        {list.length ? (
          <ul className="claude-list" data-testid="claude-list">
            {list.map((e) => <ActivityRow key={e.id} e={e} />)}
          </ul>
        ) : (
          <p className="muted">Nothing yet. Ask Claude to build a board, and each step shows up here.</p>
        )}
      </div>
    </Modal>
  );
}

function CopyBox({ label, text, testId }: { label: string; text: string; testId: string }) {
  return (
    <div className="claude-snippet">
      <div className="claude-snippet-head">
        <span className="setting-label">{label}</span>
        <button type="button" className="btn small" onClick={() => void navigator.clipboard.writeText(text).then(() => ui().showToast('Copied.'))}>Copy</button>
      </div>
      <textarea className="text-input mono" readOnly value={text} rows={Math.min(12, text.split('\n').length + 1)} data-testid={testId} onKeyDown={(e) => e.stopPropagation()} />
    </div>
  );
}

/** Settings → Claude. */
export function ClaudeSettings() {
  const s = useSettings();
  const status = useClaude((x) => x.status);
  const [setup, setSetup] = useState<ConnectorSetup | null>(null);
  const [showManual, setShowManual] = useState(false);
  const [adding, setAdding] = useState(false);
  const ref = useRef<HTMLElement>(null);
  const section = useUi((u) => u.settingsSection);
  useEffect(() => {
    void window.mosaic.claude.setup().then(setSetup);
  }, []);
  useEffect(() => {
    if (section === 'claude') ref.current?.scrollIntoView({ block: 'start' });
  }, [section]);
  const roots = s.pathRoots;
  const ticked = new Set(s.claudeReadRoots);
  const toggleRoot = (name: string, on: boolean) =>
    void updateSettings({ claudeReadRoots: on ? [...s.claudeReadRoots.filter((n) => n !== name), name] : s.claudeReadRoots.filter((n) => n !== name) });

  const addToDesktop = async () => {
    setAdding(true);
    try {
      const r = await window.mosaic.claude.addToDesktop();
      if (r.cancelled) return;
      if (r.notFound) {
        setShowManual(true);
        ui().showToast('Claude Desktop wasn’t found on this PC. The settings to add by hand are shown below.');
        return;
      }
      const ok = r.files.filter((f) => !f.error);
      const bad = r.files.filter((f) => f.error);
      if (ok.length) ui().showToast(`Added Mosaic to Claude Desktop${ok.length > 1 ? ` (${ok.length} installs)` : ''}. Restart Claude Desktop to use it.`);
      if (bad.length) {
        setShowManual(true);
        ui().showToast(`One settings file couldn’t be changed: ${bad[0]!.error}`);
      }
    } catch (err) {
      ui().showToast(`That didn’t work: ${errorText(err)}`);
    } finally {
      setAdding(false);
    }
  };

  return (
    <section className="settings-section" id="settings-claude" ref={ref} data-testid="claude-settings">
      <h3>Claude</h3>
      <Toggle
        label="Let Claude use Mosaic"
        hint="Claude (in Claude Desktop or Claude Code on this PC) can read and build boards while Mosaic is open or in the tray. It only talks to Mosaic on this PC, never over the internet."
        on={s.claudeEnabled}
        onChange={(v) => void updateSettings({ claudeEnabled: v })}
      />
      <div className="setting-row">
        <span>
          <span className="setting-label">Status</span>
          <span className="setting-hint" data-testid="claude-status">
            {status?.error ? `Problem: ${status.error}` : status?.running ? `Ready${status.lastCallAt ? ` — last used ${new Date(status.lastCallAt).toLocaleTimeString()}` : ''}` : 'Off'}
          </span>
        </span>
        <button type="button" className="btn" onClick={() => ui().set({ settingsOpen: false, claudeOpen: true })}>Activity…</button>
      </div>
      <Toggle
        label="Claude can read and change boards"
        hint="Everything Claude changes can be undone (Ctrl+Z, or “Undo Claude’s last change” in the activity list)."
        on={s.claudeBoards}
        onChange={(v) => void updateSettings({ claudeBoards: v })}
      />
      <div className="setting-row column">
        <span>
          <span className="setting-label">Folders Claude may look at</span>
          <span className="setting-hint">
            Claude can see file names and read text files (up to 200 KB at a time) only inside the folders ticked here. It can never delete files.
          </span>
        </span>
        <div className="claude-roots" data-testid="claude-roots">
          {roots.length ? roots.map((r) => (
            <label key={r.name} className="check">
              <input type="checkbox" checked={ticked.has(r.name)} onChange={(e) => toggleRoot(r.name, e.target.checked)} data-testid={`claude-root-${r.name}`} />
              <code>{`{${r.name}}`}</code> <span className="muted small">{r.path}</span>
            </label>
          )) : <span className="muted small">Add your project folders under “Path roots” above first; then tick the ones Claude may use.</span>}
        </div>
      </div>
      <Toggle
        label="Claude can create folders on disk"
        hint="Only for preset folder structures, only inside the ticked folders, and Mosaic asks you each time. Off unless you turn it on."
        on={s.claudeFileOps}
        onChange={(v) => void updateSettings({ claudeFileOps: v })}
      />
      {s.claudeFileOps && (
        <label className="setting-row indent">
          <span>
            <span className="setting-label">Don’t ask again until Mosaic closes</span>
            <span className="setting-hint">“Trust for this session”. Each folder is still logged and can be undone.</span>
          </span>
          <input type="checkbox" className="switch" checked={status?.trustSession ?? false} onChange={(e) => void window.mosaic.claude.trustSession(e.target.checked)} data-testid="claude-trust" />
        </label>
      )}
      <div className="setting-row">
        <span>
          <span className="setting-label">Connect Claude Desktop</span>
          <span className="setting-hint">Adds Mosaic to Claude Desktop’s settings (a copy of them is kept first). Restart Claude Desktop afterwards.</span>
        </span>
        <span className="row-buttons">
          <button type="button" className="btn primary" disabled={adding || !setup?.ready} onClick={() => void addToDesktop()} data-testid="claude-add-desktop">
            {adding ? 'Adding…' : 'Add Mosaic to Claude Desktop'}
          </button>
          <button type="button" className="btn" onClick={() => setShowManual(!showManual)} aria-expanded={showManual} data-testid="claude-show-manual">
            {showManual ? 'Hide' : 'Set up by hand…'}
          </button>
        </span>
      </div>
      {setup && !setup.ready && <p className="error-text small">The connector file is missing from this copy of Mosaic.</p>}
      {showManual && setup && (
        <div className="claude-manual">
          <CopyBox label="For Claude Desktop (claude_desktop_config.json)" text={setup.desktopJson} testId="claude-desktop-json" />
          <CopyBox label="For Claude Code (run in a terminal)" text={setup.claudeCode} testId="claude-code-command" />
        </div>
      )}
    </section>
  );
}
