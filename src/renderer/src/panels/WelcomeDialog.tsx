/**
 * First run: pick a look, name your main folders, choose whether
 * Mosaic may search any drives (off unless you add one), and add a sample board.
 */
import { useState } from 'react';
import type { ImportBoard } from '@shared/milanote';
import { ui, useUi } from '../store/uiStore';
import { updateSettings, useSettings } from '../store/settingsStore';
import { chooseTheme, useThemes } from '../themes/themeState';
import { runImport } from '../importer/milanoteImport';
import { Modal } from './Overlays';
import { RootsEditor } from './SettingsPanel';
import { onPhone } from '../platform';
import { t } from '../i18n';
import type { Language } from '@shared/settings';

const tomorrow = () => {
  const d = new Date(Date.now() + 86_400_000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** A small board that shows the main ideas (made with the same code as the Milanote import). */
/** A sample-board text in the interface language, paragraph by paragraph. */
const tp = (text: string): string => text.split('\n\n').map((p) => t(p)).join('\n\n');

export function sampleBoard(): ImportBoard {
  if (onPhone()) return phoneSampleBoard();
  return {
    title: tp('Welcome to Mosaic'),
    cards: [
      { kind: 'heading', text: tp('Welcome to Mosaic'), x: 0, y: 0, w: 600 },
      {
        kind: 'note', format: 'markdown', x: 0, y: 100,
        text: tp('**Double-click** anywhere to add a note.\n\nDrag cards to move them. Drop one on a column to put it inside, or on the **Unsorted** panel to park it.')
      },
      {
        kind: 'note', format: 'markdown', x: 320, y: 100,
        text: tp('Press **Ctrl+K** to search every board, file and command.\n\nType **[[** in a note to link to another card or board.')
      },
      {
        kind: 'todo', title: tp('Try these'), x: 640, y: 100,
        items: [
          { text: tp('Add a note'), done: false },
          { text: tp('Right-click a card → Due date…'), done: false, due: tomorrow() },
          { text: tp('Press Ctrl+Alt+Space in any program to capture an idea'), done: false },
          { text: tp('Open this board'), done: true }
        ]
      },
      {
        kind: 'column', title: tp('Ideas'), x: 0, y: 360,
        children: [
          { kind: 'note', format: 'plain', text: tp('Columns keep cards in order.') },
          { kind: 'note', format: 'plain', text: tp('Right-click a column to make it a To do, Doing or Done list — boards then show their progress.') }
        ]
      },
      { kind: 'swatch', color: '#7c8cff', title: tp('Accent'), x: 340, y: 360 },
      {
        kind: 'board', title: tp('A board inside a board'), x: 640, y: 360,
        board: { title: tp('A board inside a board'), cards: [{ kind: 'note', format: 'plain', text: tp('Boards can hold other boards. The Back arrow (Alt+←) takes you back.'), x: 0, y: 0 }] }
      }
    ]
  };
}

/** The same sample, in words that fit a touch screen. */
function phoneSampleBoard(): ImportBoard {
  return {
    title: tp('Welcome to Mosaic'),
    cards: [
      { kind: 'heading', text: tp('Welcome to Mosaic'), x: 0, y: 0, w: 600 },
      {
        kind: 'note', format: 'markdown', x: 0, y: 100,
        text: tp('**Double-tap** an empty spot to add a note, or tap a card type in the bar at the bottom.\n\nDrag a card to move it. Drag the empty board with one finger to look around; pinch to zoom.')
      },
      {
        kind: 'note', format: 'markdown', x: 320, y: 100,
        text: tp('**Press and hold** a card for its menu: colours, due dates, copy, trash and more.\n\nType **[[** in a note to link to another card or board.')
      },
      {
        kind: 'todo', title: tp('Try these'), x: 640, y: 100,
        items: [
          { text: tp('Add a note'), done: false },
          { text: tp('Press and hold a card → Due date…'), done: false, due: tomorrow() },
          { text: tp('Add a photo from the phone (Image)'), done: false },
          { text: tp('Open this board'), done: true }
        ]
      },
      {
        kind: 'column', title: tp('Ideas'), x: 0, y: 360,
        children: [
          { kind: 'note', format: 'plain', text: tp('Columns keep cards in order.') },
          { kind: 'note', format: 'plain', text: tp('Settings → Save all boards as a file keeps a copy you can open on a computer.') }
        ]
      },
      { kind: 'swatch', color: '#7c8cff', title: tp('Accent'), x: 340, y: 360 },
      {
        kind: 'board', title: tp('A board inside a board'), x: 640, y: 360,
        board: { title: tp('A board inside a board'), cards: [{ kind: 'note', format: 'plain', text: tp('Boards can hold other boards. The phone’s Back button takes you back.'), x: 0, y: 0 }] }
      }
    ]
  };
}

const PC_STEPS = ['Look', 'Folders', 'Search', 'Start'] as const;
const PHONE_STEPS = ['Look', 'Start'] as const;

export function WelcomeDialog() {
  const open = useUi((s) => s.welcomeOpen);
  const s = useSettings();
  const themes = useThemes((t) => t.list);
  const active = useThemes((t) => t.active.id);
  const [step, setStep] = useState(0);
  const [sample, setSample] = useState(true);
  const [busy, setBusy] = useState(false);
  if (!open) return null;
  const phone = onPhone();
  const STEPS: readonly string[] = phone ? PHONE_STEPS : PC_STEPS;
  /** Step number as on the PC (the phone skips Folders and Search). */
  const at = phone && step === 1 ? 3 : step;

  const finish = async (thenImport = false) => {
    setBusy(true);
    try {
      if (sample) {
        await runImport(sampleBoard());
        ui().showToast(phone ? 'Added a sample board — double-tap it to look inside.' : 'Added a sample board — double-click it to look inside.');
      }
      await updateSettings({ onboarded: true });
    } catch (err) {
      ui().showToast(`Something went wrong: ${String((err as Error)?.message ?? err)}`);
    } finally {
      setBusy(false);
      setStep(0);
      ui().set({ welcomeOpen: false, importOpen: thenImport });
    }
  };
  const skip = () => {
    void updateSettings({ onboarded: true });
    setStep(0);
    ui().set({ welcomeOpen: false });
  };

  return (
    <Modal title="Welcome to Mosaic" onClose={skip} wide>
      <div className="welcome" data-testid="welcome">
        <ol className="welcome-steps" aria-label="Steps">
          {STEPS.map((name, i) => (
            <li key={name} className={i === step ? 'current' : i < step ? 'done' : ''} aria-current={i === step ? 'step' : undefined}>
              {name}
            </li>
          ))}
        </ol>

        {at === 0 && (
          <section>
            {phone && <label className="welcome-language">
              <span translate="no">Language · Sprache</span>
              <select
                className="text-input narrow"
                value={s.language}
                onChange={(e) => void updateSettings({ language: e.target.value as Language })}
                data-testid="welcome-language"
              >
                <option value="en">English</option>
                <option value="de">Deutsch</option>
              </select>
            </label>}
            <p>Mosaic keeps your boards on this {phone ? 'phone' : 'PC'} only — no account, nothing sent anywhere. First, pick a look (you can change it any time in Themes).</p>
            <div className="welcome-themes" role="radiogroup" aria-label="Theme">
              {themes.slice(0, 8).map(({ theme: t }) => (
                <button
                  key={t.id}
                  type="button"
                  role="radio"
                  aria-checked={active === t.id}
                  className={`welcome-theme ${active === t.id ? 'active' : ''}`}
                  onClick={() => void chooseTheme(t.id)}
                  data-testid="welcome-theme"
                >
                  <span className="welcome-theme-swatch" style={{ background: t.colors.bg, borderColor: t.colors.border }} aria-hidden>
                    <span style={{ background: t.colors.panel }} />
                    <span style={{ background: t.colors.accent }} />
                  </span>
                  {t.name}
                </button>
              ))}
            </div>
          </section>
        )}

        {at === 1 && (
          <section>
            <p>Give your main project folders a short name. File cards then still work if the folder moves or you use another PC. You can skip this.</p>
            <RootsEditor />
          </section>
        )}

        {at === 2 && (
          <section>
            <p>
              Mosaic can find files by name in folders or drives you choose. It never looks anywhere you haven’t added, never reads the files
              themselves, and never downloads online-only OneDrive files.
            </p>
            <div className="roots">
              {s.searchFolders.map((p) => (
                <div key={p} className="root-row">
                  <code className="root-path" title={p}>{p}</code>
                  <button type="button" className="btn" onClick={() => void updateSettings({ searchFolders: s.searchFolders.filter((x) => x !== p) })}>Remove</button>
                </div>
              ))}
              {!s.searchFolders.length && <p className="muted small">None — file search stays off. That’s fine; you can add folders later in Settings.</p>}
            </div>
            <button
              type="button"
              className="btn"
              onClick={async () => {
                const p = await window.mosaic.files.pickFolder();
                if (p && !s.searchFolders.some((x) => x.toLowerCase() === p.toLowerCase())) await updateSettings({ searchFolders: [...s.searchFolders, p] });
              }}
            >
              Let Mosaic search a folder or drive…
            </button>
          </section>
        )}

        {at === 3 && (
          <section>
            <label className="check">
              <input type="checkbox" checked={sample} onChange={(e) => setSample(e.target.checked)} data-testid="welcome-sample" />
              Add a sample board that shows the basics
            </label>
            {!phone && (
              <>
                <p className="muted small">
                  Coming from Milanote? You can bring your boards over now, or later with right-click on the board → Import from Milanote.
                </p>
                <button type="button" className="btn" disabled={busy} onClick={() => void finish(true)}>Import from Milanote…</button>
              </>
            )}
          </section>
        )}

        <div className="dialog-buttons">
          <button type="button" className="btn link-btn" onClick={skip} disabled={busy}>Skip</button>
          <span className="spacer" />
          {step > 0 && <button type="button" className="btn" onClick={() => setStep(step - 1)} disabled={busy}>Back</button>}
          {step < STEPS.length - 1 ? (
            <button type="button" className="btn primary" onClick={() => setStep(step + 1)} data-testid="welcome-next">Next</button>
          ) : (
            <button type="button" className="btn primary" onClick={() => void finish()} disabled={busy} data-testid="welcome-finish">
              {busy ? 'Setting up…' : 'Start'}
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}
