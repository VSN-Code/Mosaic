/** Settings for life outside the window (tray, shortcuts, interface size) and the Help section. */
import { useEffect, useState } from 'react';
import type { DailyBackupInfo, HotkeyStatus } from '@shared/api';
import { useBoardStore } from '../store/boardStore';
import { HOTKEY } from '@shared/validation';
import { ui } from '../store/uiStore';
import { updateSettings, useSettings } from '../store/settingsStore';
import { Toggle } from './SettingsPanel';
import { onPhone } from '../platform';

export async function copyDiagnostics(): Promise<void> {
  try {
    await window.mosaic.app.diagnostics();
    ui().showToast('Diagnostic info copied. Paste it into your message (it has no personal files or folders).');
  } catch (err) {
    ui().showToast(`That didn’t work: ${String((err as Error)?.message ?? err)}`);
  }
}

const KEY_NAMES: Record<string, string> = { ' ': 'Space', Insert: 'Insert', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown', PrintScreen: 'PrintScreen' };

/** "Ctrl+Alt+Space" from a key press, or null while only modifiers are held. */
export function hotkeyFromEvent(e: { key: string; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey: boolean }): string | null {
  const key = KEY_NAMES[e.key] ?? (/^F([1-9]|1[0-2])$/.test(e.key) ? e.key : e.key.length === 1 ? e.key.toUpperCase() : null);
  if (!key || !/^([A-Z0-9]|F\d+|Space|Insert|Home|End|PageUp|PageDown|PrintScreen)$/.test(key)) return null;
  const mods = [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Super'].filter(Boolean) as string[];
  if (!mods.some((m) => m !== 'Shift')) return null;
  const out = [...mods, key].join('+');
  return HOTKEY.test(out) ? out : null;
}

function HotkeyField({ label, hint, value, state, onChange, testId }: {
  label: string; hint: string; value: string; state: HotkeyStatus['quickCapture'] | undefined; onChange(v: string): void; testId: string;
}) {
  const [recording, setRecording] = useState(false);
  return (
    <div className="setting-row">
      <span>
        <span className="setting-label">{label}</span>
        <span className="setting-hint">
          {hint}
          {state === 'taken' && value && <strong className="warn-text"> Another program already uses {value}; pick another.</strong>}
        </span>
      </span>
      <span className="hotkey-field">
        <button
          type="button"
          className={`btn hotkey ${recording ? 'recording' : ''}`}
          data-testid={testId}
          onClick={() => setRecording(true)}
          onBlur={() => setRecording(false)}
          onKeyDown={(e) => {
            if (!recording) return;
            e.preventDefault();
            e.stopPropagation();
            if (e.key === 'Escape') return setRecording(false);
            if (e.key === 'Backspace' || e.key === 'Delete') {
              setRecording(false);
              return onChange('');
            }
            const k = hotkeyFromEvent(e);
            if (k) {
              setRecording(false);
              onChange(k);
            }
          }}
        >
          {recording ? 'Press the keys…' : value || 'Off'}
        </button>
        {recording && <span className="setting-hint">Backspace turns it off</span>}
      </span>
    </div>
  );
}

export function DesktopSettings() {
  const s = useSettings();
  const [status, setStatus] = useState<HotkeyStatus | null>(null);
  useEffect(() => {
    void window.mosaic.system.hotkeys().then(setStatus);
  }, [s.quickCaptureHotkey, s.screenshotHotkey]);
  return (
    <section className="settings-section">
      <h3>Desktop</h3>
      <Toggle
        label="Keep Mosaic running in the notification area"
        hint="Closing the window then keeps quick capture, the screenshot shortcut and reminders working. Quit from the icon’s menu."
        on={s.runInTray}
        onChange={(v) => void updateSettings({ runInTray: v })}
      />
      <HotkeyField
        label="Quick capture shortcut"
        hint="Works from any program: drop a note, link, picture or file into a board’s Unsorted panel."
        value={s.quickCaptureHotkey}
        state={status?.quickCapture}
        onChange={(v) => void updateSettings({ quickCaptureHotkey: v })}
        testId="hotkey-capture"
      />
      <HotkeyField
        label="Screenshot to board shortcut"
        hint="Drag a box over any part of the screen; it lands on the open board."
        value={s.screenshotHotkey}
        state={status?.screenshot}
        onChange={(v) => void updateSettings({ screenshotHotkey: v })}
        testId="hotkey-screenshot"
      />
      <label className="setting-row">
        <span>
          <span className="setting-label">Interface size</span>
          <span className="setting-hint">Makes everything bigger or smaller: menus, buttons and the board.</span>
        </span>
        <select className="text-input narrow" value={s.uiZoom} onChange={(e) => void updateSettings({ uiZoom: Number(e.target.value) })} data-testid="ui-zoom">
          {[0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75].map((z) => <option key={z} value={z}>{Math.round(z * 100)}%</option>)}
        </select>
      </label>
    </section>
  );
}

/** Due-date reminders (Windows notifications). */
export function ReminderSettings() {
  const s = useSettings();
  return (
    <section className="settings-section">
      <h3>Due dates and reminders</h3>
      <Toggle
        label="Remind me when something is due"
        hint="Shows a Windows notification when a card or task is due. Click it to go to the card."
        on={s.reminders}
        onChange={(v) => void updateSettings({ reminders: v })}
      />
      <label className="setting-row">
        <span>
          <span className="setting-label">Reminder time for dates without a time</span>
          <span className="setting-hint">Things due “on a day” are reminded at this time that morning.</span>
        </span>
        <input
          type="time"
          className="text-input narrow"
          value={s.reminderTime}
          disabled={!s.reminders}
          onChange={(e) => {
            if (/^([01]\d|2[0-3]):[0-5]\d$/.test(e.target.value)) void updateSettings({ reminderTime: e.target.value });
          }}
          data-testid="reminder-time"
        />
      </label>
    </section>
  );
}

const sizeText = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/** Puts the whole workspace back as it was in a backup, then reloads the window. */
export async function restoreBackup(b: DailyBackupInfo): Promise<void> {
  try {
    await useBoardStore.getState().flush();
    const res = await window.mosaic.backups.restore(b.name);
    if (!res.restored) return;
    sessionStorage.setItem('mosaic:restored', res.keptIn ?? '');
    location.reload();
  } catch (err) {
    ui().showToast(`The backup couldn’t be restored: ${String((err as Error)?.message ?? err)}`);
  }
}

/** Daily whole-workspace backups and restoring one. */
export function BackupSettings() {
  const s = useSettings();
  const [list, setList] = useState<DailyBackupInfo[] | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void window.mosaic.backups.list().then(setList);
  }, []);
  const backupNow = async () => {
    setBusy(true);
    try {
      setList(await window.mosaic.backups.backupNow());
      ui().showToast('Backup made.');
    } catch (err) {
      ui().showToast(`The backup didn’t work: ${String((err as Error)?.message ?? err)}`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="settings-section" data-testid="backup-settings">
      <h3>Backups</h3>
      <Toggle
        label="Back up the whole workspace every day"
        hint="A zip of every board and picture, kept in Mosaic’s own folder. Board history (each board’s earlier versions) is kept separately."
        on={s.dailyBackups}
        onChange={(v) => void updateSettings({ dailyBackups: v })}
      />
      <label className="setting-row">
        <span>
          <span className="setting-label">Daily backups to keep</span>
          <span className="setting-hint">Older ones are removed automatically.</span>
        </span>
        <select className="text-input narrow" value={s.keepDailyBackups} onChange={(e) => void updateSettings({ keepDailyBackups: Number(e.target.value) })}>
          {[7, 14, 30, 60, 90].map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
      </label>
      <div className="setting-row">
        <span>
          <span className="setting-label">Your backups</span>
          <span className="setting-hint">Restoring puts every board back as it was. Nothing is deleted: the boards as they are now are set aside first.</span>
        </span>
        <span className="row-buttons">
          <button type="button" className="btn" disabled={busy} onClick={() => void backupNow()} data-testid="backup-now">{busy ? 'Backing up…' : 'Back up now'}</button>
          <button type="button" className="btn" onClick={() => window.mosaic.backups.showFolder()}>Open folder</button>
        </span>
      </div>
      <div className="backup-list" data-testid="backup-list">
        {list === null ? null : list.length === 0 ? (
          <div className="muted small">No backups yet. The first one is made a minute after Mosaic starts.</div>
        ) : (
          list.map((b) => (
            <div key={b.name} className="backup-row" data-testid="backup-row">
              <span className="backup-date">{new Date(b.createdAt).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>
              <span className="muted small">{sizeText(b.size)}</span>
              <button type="button" className="btn small" onClick={() => void restoreBackup(b)} data-testid="backup-restore">Restore…</button>
            </div>
          ))
        )}
      </div>
    </section>
  );
}

export function HelpSettings() {
  const [version, setVersion] = useState('');
  useEffect(() => {
    void window.mosaic.app.info().then((i) => setVersion(i.version));
  }, []);
  return (
    <section className="settings-section">
      <h3>Help</h3>
      <div className="setting-row">
        <span>
          <span className="setting-label">Something not working?</span>
          <span className="setting-hint">
            {`Copies details about Mosaic ${version} and this ${onPhone() ? 'phone' : 'PC'}, plus recent problems from the log, so you can paste them into a message. Nothing is sent anywhere.`}
          </span>
        </span>
        <span className="row-buttons">
          <button type="button" className="btn" onClick={() => void copyDiagnostics()} data-testid="copy-diagnostics">Copy diagnostic info</button>
          {!onPhone() && <button type="button" className="btn" onClick={() => window.mosaic.app.openLogs()}>Open logs</button>}
        </span>
      </div>
    </section>
  );
}

/** Where the boards live; move them (e.g. into a sync folder) or use a workspace from another PC. */
export function WorkspaceSettings() {
  const [dir, setDir] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    void window.mosaic.workspace.current().then((w) => setDir(w.dir));
  }, []);
  const run = async (what: 'move' | 'useFolder') => {
    setBusy(true);
    setNote(null);
    try {
      await useBoardStore.getState().flush();
      const r = await window.mosaic.workspace[what]();
      if (r.message) setNote(r.restarting ? `${r.message}\n\nMosaic is restarting…` : r.message);
    } catch (err) {
      setNote(`That didn’t work: ${String((err as Error)?.message ?? err)}`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="settings-section" data-testid="workspace-settings">
      <h3>Workspace folder</h3>
      <div className="setting-row">
        <span>
          <span className="setting-label">Your boards are in</span>
          <span className="setting-hint mono-path" data-testid="workspace-dir">{dir ?? '…'}</span>
        </span>
        <button type="button" className="btn" onClick={() => window.mosaic.workspace.showFolder()}>Show</button>
      </div>
      <div className="setting-row">
        <span>
          <span className="setting-label">Move to another folder</span>
          <span className="setting-hint">For example a Syncthing or OneDrive folder, to use the same boards on several PCs. Mosaic copies everything, checks the copy and keeps the old folder (renamed).</span>
        </span>
        <button type="button" className="btn" disabled={busy} onClick={() => void run('move')} data-testid="workspace-move">Move…</button>
      </div>
      <div className="setting-row">
        <span>
          <span className="setting-label">Use a workspace folder from another PC</span>
          <span className="setting-hint">Pick a copied or synced workspace folder (it has workspace.json in it). Your current one stays as it is.</span>
        </span>
        <button type="button" className="btn" disabled={busy} onClick={() => void run('useFolder')} data-testid="workspace-use">Choose…</button>
      </div>
      {note && <p className="setting-hint workspace-note" role="status" data-testid="workspace-note">{note}</p>}
    </section>
  );
}
