/** Settings: path roots and the file-related options. */
import { useEffect, useRef, useState } from 'react';
import { DEFAULT_EXCLUSIONS } from '@shared/search';
import { IndexStatusLine, useIndexStatus } from '../search/SearchPanel';
import type { PathRoot } from '@shared/settings';
import { ROOT_NAME } from '@shared/pathRoots';
import { ui, useUi } from '../store/uiStore';
import { updateSettings, useSettings } from '../store/settingsStore';
import { Modal } from './Overlays';
import type { FileTypesStatus } from '@shared/api';
import { chooseTheme, useThemes } from '../themes/themeState';
import { BackupSettings, DesktopSettings, HelpSettings, ReminderSettings, WorkspaceSettings } from './DesktopSettings';
import { ClaudeSettings } from '../claude/ClaudePanels';
import { onPhone } from '../platform';
import type { Language } from '@shared/settings';
import { useBoardStore } from '../store/boardStore';

export function Toggle({ label, hint, on, onChange }: { label: string; hint?: string; on: boolean; onChange(v: boolean): void }) {
  return (
    <label className="setting-row">
      <span>
        <span className="setting-label">{label}</span>
        {hint && <span className="setting-hint">{hint}</span>}
      </span>
      <input type="checkbox" className="switch" checked={on} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

/** Suggests a root name from a folder, e.g. D:\Projects -> PROJECTS. */
function suggestName(path: string, taken: string[]): string {
  const last = path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? 'ROOT';
  let base = last.replace(/^[0-9_\s-]+/, '').toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 24) || 'ROOT';
  if (/^[A-Z]:?$/.test(base)) base = `DRIVE_${base.replace(':', '')}`;
  let name = base;
  for (let i = 2; taken.includes(name); i++) name = `${base}_${i}`;
  return name;
}

export function RootsEditor() {
  const roots = useSettings((s) => s.pathRoots);
  const [error, setError] = useState('');
  const save = async (next: PathRoot[]) => {
    const names = next.map((r) => r.name);
    if (next.some((r) => !ROOT_NAME.test(r.name))) return setError('Names can use capital letters, numbers and _ only.');
    if (new Set(names).size !== names.length) return setError('Each name can only be used once.');
    setError('');
    await updateSettings({ pathRoots: next });
  };
  return (
    <section className="settings-section">
      <h3>Path roots</h3>
      <p className="setting-hint">
        Give your main folders a short name. Cards remember files as <code>{'{NAME}'}\rest\of\path</code>, so if the folder lives somewhere else
        on another PC you only need to point the name at the new place once.
      </p>
      <div className="roots">
        {roots.map((r, i) => (
          <div key={i} className="root-row">
            <input
              className="text-input root-name"
              value={r.name}
              aria-label="Root name"
              onChange={(e) => void save(roots.map((x, j) => (j === i ? { ...x, name: e.target.value.toUpperCase() } : x)))}
              onKeyDown={(e) => e.stopPropagation()}
            />
            <code className="root-path" title={r.path}>{r.path}</code>
            <button
              type="button"
              className="btn"
              onClick={async () => {
                const p = await window.mosaic.files.pickFolder();
                if (p) await save(roots.map((x, j) => (j === i ? { ...x, path: p } : x)));
              }}
            >
              Change…
            </button>
            <button type="button" className="btn" aria-label={`Remove ${r.name}`} onClick={() => void save(roots.filter((_, j) => j !== i))}>
              Remove
            </button>
          </div>
        ))}
        {!roots.length && <p className="muted small">No path roots yet.</p>}
      </div>
      {error && <p className="danger-text small">{error}</p>}
      <button
        type="button"
        className="btn"
        onClick={async () => {
          const p = await window.mosaic.files.pickFolder();
          if (p) await save([...roots, { name: suggestName(p, roots.map((r) => r.name)), path: p }]);
        }}
      >
        Add a folder…
      </button>
    </section>
  );
}

function SearchSettings() {
  const s = useSettings();
  const status = useIndexStatus();
  const [skip, setSkip] = useState(s.searchExclusions.join('\n'));
  const ref = useRef<HTMLElement>(null);
  const section = useUi((u) => u.settingsSection);
  useEffect(() => {
    if (section === 'search') ref.current?.scrollIntoView({ block: 'start' });
  }, [section]);
  useEffect(() => setSkip(s.searchExclusions.join('\n')), [s.searchExclusions]);
  const saveSkip = (text: string) => {
    const list = [...new Set(text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean))];
    if (list.join('\n') !== s.searchExclusions.join('\n')) void updateSettings({ searchExclusions: list });
  };
  const paused = status?.state === 'paused';
  return (
    <section className="settings-section" id="settings-search" ref={ref} data-testid="settings-search">
      <h3>Search</h3>
      <p className="setting-hint">
        Mosaic finds files by name only in the folders and drives you list here. It reads names, sizes and dates — never the files
        themselves (unless you switch on text search below) — and it never opens online-only OneDrive files.
      </p>
      <div className="roots">
        {s.searchFolders.map((p) => (
          <div key={p} className="root-row">
            <code className="root-path" title={p}>{p}</code>
            <button
              type="button"
              className="btn"
              aria-label={`Stop searching ${p}`}
              onClick={() => void updateSettings({ searchFolders: s.searchFolders.filter((x) => x !== p) })}
            >
              Remove
            </button>
          </div>
        ))}
        {!s.searchFolders.length && <p className="muted small">No folders yet — file search is off.</p>}
      </div>
      <div className="setting-buttons">
        <button
          type="button"
          className="btn"
          data-testid="search-add-folder"
          onClick={async () => {
            const p = await window.mosaic.files.pickFolder();
            if (p && !s.searchFolders.some((x) => x.toLowerCase() === p.toLowerCase())) {
              await updateSettings({ searchFolders: [...s.searchFolders, p] });
            }
          }}
        >
          Add a folder or drive…
        </button>
        {s.searchFolders.length > 0 && (
          <>
            <button type="button" className="btn" onClick={() => (paused ? window.mosaic.search.resume() : window.mosaic.search.pause())}>
              {paused ? 'Resume' : 'Pause'}
            </button>
            <button type="button" className="btn" title="Read every folder again, even ones that look unchanged" onClick={() => window.mosaic.search.rescan(true)}>
              Read everything again
            </button>
          </>
        )}
      </div>
      <p className="index-line"><IndexStatusLine status={status} /></p>
      <label className="setting-block">
        <span className="setting-label">Skip these folders</span>
        <span className="setting-hint">One per line. A name (like <code>node_modules</code>) is skipped wherever it appears; a full path skips that folder. * matches anything.</span>
        <textarea
          className="text-input skip-list"
          rows={5}
          value={skip}
          onChange={(e) => setSkip(e.target.value)}
          onBlur={(e) => saveSkip(e.target.value)}
          onKeyDown={(e) => e.stopPropagation()}
          spellCheck={false}
        />
        <button type="button" className="btn link-btn" onClick={() => void updateSettings({ searchExclusions: [...DEFAULT_EXCLUSIONS] })}>
          Restore the usual list
        </button>
      </label>
      <Toggle
        label="Search inside small text files"
        hint="Also finds words inside text, notes and code files up to 256 KB (only their first 64 KB are read)."
        on={s.searchFileText}
        onChange={(v) => void updateSettings({ searchFileText: v })}
      />
      <Toggle
        label="Use Everything when it's installed"
        hint={`If the free program “Everything” (voidtools) and its es.exe are installed, file names come from it instantly. ${status?.everything ? 'Everything was found and is being used.' : 'Not found on this PC right now.'}`}
        on={s.searchEverything}
        onChange={(v) => void updateSettings({ searchEverything: v })}
      />
    </section>
  );
}

function AppearanceSettings() {
  const s = useSettings();
  const list = useThemes((t) => t.list);
  const active = useThemes((t) => t.active);
  return (
    <section className="settings-section">
      <h3>Appearance</h3>
      {/* German is a phone-only option; the PC app stays in English */}
      {onPhone() && <label className="setting-row">
        <span>
          <span className="setting-label">Language</span>
          <span className="setting-hint">Menus, buttons and messages. Your boards stay as you wrote them.</span>
        </span>
        <select
          className="text-input narrow"
          value={s.language}
          onChange={(e) => void updateSettings({ language: e.target.value as Language })}
          data-testid="settings-language"
        >
          <option value="en">English</option>
          <option value="de">Deutsch</option>
        </select>
      </label>}
      <label className="setting-row">
        <span>
          <span className="setting-label">Theme</span>
          <span className="setting-hint">Colours, board background, card style and fonts.</span>
        </span>
        <select className="text-input narrow" value={active.id} onChange={(e) => void chooseTheme(e.target.value)} data-testid="settings-theme">
          {list.map((t) => <option key={t.theme.id} value={t.theme.id}>{t.theme.name}</option>)}
        </select>
      </label>
      {!onPhone() && <Toggle
        label="Follow Windows light/dark"
        hint={s.followSystemTheme ? 'Choose the two themes in the theme editor.' : 'Switch between a light and a dark theme together with Windows.'}
        on={s.followSystemTheme}
        onChange={(v) => void updateSettings({ followSystemTheme: v })}
      />}
      <div className="setting-row">
        <span>
          <span className="setting-label">Theme editor</span>
          <span className="setting-hint">Change every colour, the board background, cards and fonts. Share themes as files.</span>
        </span>
        <button type="button" className="btn" onClick={() => ui().set({ settingsOpen: false, themesOpen: true })}>Open…</button>
      </div>
    </section>
  );
}

function SharingSettings() {
  const s = useSettings();
  const [author, setAuthor] = useState(s.authorName);
  const [types, setTypes] = useState<FileTypesStatus | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void window.mosaic.system.fileTypes().then(setTypes).catch(() => setTypes(null));
  }, []);
  const toggleTypes = async () => {
    if (!types) return;
    setBusy(true);
    try {
      setTypes(await window.mosaic.system.setFileTypes(!types.registered));
      ui().showToast(types.registered ? 'Mosaic no longer opens these files.' : 'Double-clicking a preset or shared board now opens it in Mosaic.');
    } catch (err) {
      ui().showToast(`That didn’t work: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="settings-section">
      <h3>Presets and sharing</h3>
      <label className="setting-row">
        <span>
          <span className="setting-label">Your name on presets you save</span>
          <span className="setting-hint">Optional. Shown to people you share a preset or board with.</span>
        </span>
        <input
          className="text-input narrow"
          value={author}
          maxLength={80}
          placeholder="Anonymous"
          data-testid="author-name"
          onChange={(e) => setAuthor(e.target.value)}
          onBlur={() => author !== s.authorName && void updateSettings({ authorName: author.trim() })}
          onKeyDown={(e) => e.stopPropagation()}
        />
      </label>
      {!onPhone() && <div className="setting-row">
        <span>
          <span className="setting-label">Open .mosaicpreset, .mosaicboard and .mosaictheme files with Mosaic</span>
          <span className="setting-hint">
            {types?.registered
              ? 'On: double-clicking one of these files opens it here.'
              : 'Off. Turn on so double-clicking a preset, shared board or theme opens it here. Only affects your Windows user.'}
          </span>
        </span>
        <button type="button" className="btn" disabled={!types || !types.supported || busy} onClick={() => void toggleTypes()} data-testid="file-types">
          {types?.registered ? 'Turn off' : 'Turn on'}
        </button>
      </div>}
    </section>
  );
}

export function SettingsPanel() {
  const open = useUi((s) => s.settingsOpen);
  const s = useSettings();
  if (!open) return null;
  const close = () => ui().set({ settingsOpen: false, settingsSection: null });
  if (onPhone()) {
    return (
      <Modal title="Settings" onClose={close} wide>
        <AppearanceSettings />
        <SharingSettings />
        <PhoneBoardsSettings />
        <TrashSettings />
        <HelpSettings />
      </Modal>
    );
  }
  return (
    <Modal title="Settings" onClose={close} wide>
      <SearchSettings />
      <AppearanceSettings />
      <RootsEditor />
      <section className="settings-section">
        <h3>Files and folders</h3>
        <Toggle
          label="Add the real file when dropping a shortcut"
          hint="Off: the shortcut (.lnk) itself becomes the card."
          on={s.resolveShortcuts}
          onChange={(v) => void updateSettings({ resolveShortcuts: v })}
        />
        <Toggle
          label="Preview on hover"
          hint="Videos scrub, sounds play and text files show their first lines when you rest the pointer on them."
          on={s.hoverPreviews}
          onChange={(v) => void updateSettings({ hoverPreviews: v })}
        />
        <label className="setting-row">
          <span>
            <span className="setting-label">Double-clicking a folder card</span>
          </span>
          <select
            className="text-input narrow"
            value={s.folderDoubleClick}
            onChange={(e) => void updateSettings({ folderDoubleClick: e.target.value as 'explorer' | 'inapp' })}
          >
            <option value="explorer">Opens it in Explorer</option>
            <option value="inapp">Opens it inside Mosaic</option>
          </select>
        </label>
        <div className="setting-row">
          <span>
            <span className="setting-label">Changes Mosaic made to your files</span>
            <span className="setting-hint">Renames, copies, moves and new folders, each with Undo.</span>
          </span>
          <button type="button" className="btn" onClick={() => ui().set({ settingsOpen: false, opsOpen: true })}>Show…</button>
        </div>
      </section>
      <SharingSettings />
      <DesktopSettings />
      <ReminderSettings />
      <BackupSettings />
      <WorkspaceSettings />
      <ClaudeSettings />
      <section className="settings-section">
        <h3>Web and storage</h3>
        <Toggle
          label="Link previews"
          hint="Fetch the title and picture of web links you add. This is the only thing Mosaic ever uses the internet for."
          on={s.linkPreviews}
          onChange={(v) => void updateSettings({ linkPreviews: v })}
        />
        <TrashRow />
      </section>
      <HelpSettings />
    </Modal>
  );
}

function TrashSettings() {
  return (
    <section className="settings-section">
      <h3>Trash</h3>
      <TrashRow />
    </section>
  );
}

/** The phone keeps boards inside the app: saving them as a file is the backup, and how they reach a PC. */
function PhoneBoardsSettings() {
  const homeId = useBoardStore((b) => b.workspace?.workspace.homeBoardId);
  const save = async () => {
    if (!homeId) return;
    await useBoardStore.getState().flush();
    try {
      const file = await window.mosaic.packages.exportBoard(homeId, 'reference');
      if (file) ui().showToast(`Saved ${file}`);
    } catch (err) {
      ui().showToast(`That didn’t work: ${err instanceof Error ? err.message : String(err)}`);
    }
  };
  return (
    <section className="settings-section">
      <h3>Your boards on this phone</h3>
      <p className="muted small">
        Boards are kept inside Mosaic on this phone, nowhere else: no account, no cloud. Save them as a file now and then,
        to keep a copy or to open them in Mosaic on a computer (Share → Open a shared board).
      </p>
      <div className="setting-row">
        <span>
          <span className="setting-label">Save all boards as a file</span>
          <span className="setting-hint">Home and every board inside it, with their pictures, in one .mosaicboard file.</span>
        </span>
        <button type="button" className="btn" onClick={() => void save()} data-testid="phone-save-all">Save…</button>
      </div>
    </section>
  );
}

function TrashRow() {
  const s = useSettings();
  return (
    <label className="setting-row">
      <span>
        <span className="setting-label">Keep deleted cards in the trash for</span>
      </span>
      <select
        className="text-input narrow"
        value={s.trashRetentionDays}
        onChange={(e) => void updateSettings({ trashRetentionDays: Number(e.target.value) })}
      >
        {[7, 30, 90, 365, 3650].map((d) => (
          <option key={d} value={d}>{d === 3650 ? 'Forever (10 years)' : `${d} days`}</option>
        ))}
      </select>
    </label>
  );
}
