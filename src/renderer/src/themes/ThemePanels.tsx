/** The theme gallery and editor, and the per-board background dialog. */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { assetUrl, themeImageUrl } from '@shared/api';
import { CARD_COLORS, type BoardBackground, type CardColor } from '@shared/model';
import {
  alphaOf, BUNDLED_FONTS, canvasLayers, COMMON_SYSTEM_FONTS, contrastWarnings, COVER_CATEGORIES, fontStack, toHex6, withAlpha,
  type CanvasBackground, type CardShadow, type Theme, type ThemeColors, type ThemeSummary
} from '@shared/themes';
import type { FileCategory } from '@shared/fileTypes';
import { command, useBoardStore } from '../store/boardStore';
import { ui, useUi } from '../store/uiStore';
import { updateSettings, useSettings } from '../store/settingsStore';
import { Modal } from '../panels/Overlays';
import { Icon } from '../panels/Icon';
import { onPhone } from '../platform';
import { boardBackground, chooseTheme, refreshThemes, setDraft, shownTheme, themeById, useThemes } from './themeState';

const errorText = (err: unknown) => String((err as Error)?.message ?? err).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
const stop = (e: React.KeyboardEvent) => e.stopPropagation();

// ---------------------------------------------------------------- small controls

function ColorField({ label, value, onChange, alpha, testId }: { label: string; value: string; onChange(v: string): void; alpha?: boolean; testId?: string }) {
  const hex = toHex6(value);
  const a = alphaOf(value);
  // the code box keeps what is being typed; only a complete colour code is passed on
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <label className="color-field">
      <input type="color" value={hex} onChange={(e) => onChange(withAlpha(e.target.value, a))} aria-label={label} data-testid={testId} />
      <span className="color-label">{label}</span>
      {alpha && (
        <input
          type="range" min={0} max={100} value={Math.round(a * 100)} title="See-through"
          aria-label={`${label} opacity`} onChange={(e) => onChange(withAlpha(hex, Number(e.target.value) / 100))}
        />
      )}
      <input
        className="hex-input" value={text} spellCheck={false} aria-label={`${label} code`} onKeyDown={stop}
        onBlur={() => setText(value)}
        onChange={(e) => {
          setText(e.target.value);
          const v = e.target.value.trim();
          if (/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(v)) onChange(v);
        }}
      />
    </label>
  );
}

function Slider({ label, value, min, max, step = 1, unit = '', onChange, disabled, testId }: { label: string; value: number; min: number; max: number; step?: number; unit?: string; onChange(v: number): void; disabled?: boolean; testId?: string }) {
  return (
    <label className={`slider-field ${disabled ? 'disabled' : ''}`}>
      <span className="color-label">{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} disabled={disabled} onChange={(e) => onChange(Number(e.target.value))} data-testid={testId} />
      <span className="slider-value">{unit === '%' ? `${Math.round(value * 100)}%` : `${Math.round(value * 100) / 100}${unit}`}</span>
    </label>
  );
}

function Seg<T extends string>({ value, options, onChange, label }: { value: T; options: [T, string][]; onChange(v: T): void; label: string }) {
  return (
    <div className="seg" role="radiogroup" aria-label={label}>
      {options.map(([v, text]) => (
        <button key={v} type="button" role="radio" aria-checked={value === v} className={value === v ? 'active' : ''} onClick={() => onChange(v)}>
          {text}
        </button>
      ))}
    </div>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="theme-group">
      <div className="theme-group-title">{title}</div>
      <div className="theme-group-body">{children}</div>
    </div>
  );
}

// ---------------------------------------------------------------- previews

/** A small picture of a theme: its canvas, a few cards and the accent. */
export function ThemeSwatch({ theme }: { theme: Theme }) {
  const layers = canvasLayers(theme.canvas, themeImageUrl);
  const c = theme.colors;
  const card = (bg: string) => ({
    background: withAlpha(toHex6(bg), alphaOf(bg) * theme.card.opacity),
    borderRadius: Math.min(theme.card.radius, 6),
    border: theme.card.borderWidth ? `1px solid ${c.cardBorder}` : 'none',
    color: c.cardText
  });
  return (
    <div className="theme-swatch" style={layers.base} aria-hidden>
      {layers.image && <div className="theme-swatch-layer" style={layers.image} />}
      {layers.overlay && <div className="theme-swatch-layer" style={{ backgroundImage: layers.overlay }} />}
      {layers.pattern && <div className="theme-swatch-layer" style={{ backgroundImage: layers.pattern, backgroundSize: '10px 10px' }} />}
      <div className="theme-swatch-bar" style={{ background: c.toolbar, borderColor: c.border }}>
        <span style={{ background: c.accent }} />
      </div>
      <div className="theme-swatch-cards">
        <div style={card(c.card)}>
          <i style={{ background: c.cardText }} />
          <i style={{ background: c.cardText, width: '60%' }} />
        </div>
        <div style={card(theme.noteColors[theme.palette[0] ?? 'blue'])}>
          <i style={{ background: c.cardText }} />
        </div>
        <div style={card(theme.noteColors[theme.palette[3] ?? 'green'])}>
          <i style={{ background: c.cardText, width: '70%' }} />
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- canvas background editor (themes and boards)

export function BackgroundEditor({ bg, onChange, pickImage, imageUrl }: { bg: CanvasBackground; onChange(bg: CanvasBackground): void; pickImage(): Promise<string | null>; imageUrl(name: string): string }) {
  const set = (patch: Partial<CanvasBackground>) => onChange({ ...bg, ...patch });
  const setGrad = (patch: Partial<CanvasBackground['gradient']>) => set({ gradient: { ...bg.gradient, ...patch } });
  const setImg = (patch: Partial<CanvasBackground['image']>) => set({ image: { ...bg.image, ...patch } });
  const setPat = (patch: Partial<CanvasBackground['pattern']>) => set({ pattern: { ...bg.pattern, ...patch } });
  const [busy, setBusy] = useState(false);
  const choose = async () => {
    setBusy(true);
    try {
      const name = await pickImage();
      if (name) set({ kind: 'image', image: { ...bg.image, asset: name } });
    } catch (err) {
      ui().showToast(`That picture couldn’t be used: ${errorText(err)}`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="bg-editor" data-testid="background-editor">
      <Group title="Background">
        <Seg label="Background kind" value={bg.kind} options={[['solid', 'Colour'], ['gradient', 'Gradient'], ['image', 'Picture']]} onChange={(kind) => set({ kind })} />
        <ColorField label={bg.kind === 'image' ? 'Colour behind the picture' : 'Colour'} value={bg.color} onChange={(color) => set({ color })} testId="bg-color" />
        {bg.kind === 'gradient' && (
          <>
            <Seg label="Gradient shape" value={bg.gradient.type} options={[['linear', 'Straight'], ['radial', 'Round']]} onChange={(type) => setGrad({ type })} />
            {bg.gradient.type === 'linear' && <Slider label="Direction" value={bg.gradient.angle} min={0} max={360} unit="°" onChange={(angle) => setGrad({ angle })} />}
            {bg.gradient.stops.map((s, i) => (
              <div key={i} className="stop-row">
                <ColorField label={`Colour ${i + 1}`} value={s.color} onChange={(color) => setGrad({ stops: bg.gradient.stops.map((x, j) => (j === i ? { ...x, color } : x)) })} />
                <Slider label="At" value={s.at} min={0} max={100} unit="%" onChange={(at) => setGrad({ stops: bg.gradient.stops.map((x, j) => (j === i ? { ...x, at } : x)) })} />
                {bg.gradient.stops.length > 2 && (
                  <button type="button" className="icon-btn" aria-label={`Remove colour ${i + 1}`} onClick={() => setGrad({ stops: bg.gradient.stops.filter((_, j) => j !== i) })}>
                    <Icon name="close" size={14} />
                  </button>
                )}
              </div>
            ))}
            {bg.gradient.stops.length < 6 && (
              <button type="button" className="btn small-btn" onClick={() => setGrad({ stops: [...bg.gradient.stops, { color: bg.gradient.stops.at(-1)?.color ?? bg.color, at: 100 }] })}>
                Add a colour
              </button>
            )}
          </>
        )}
        {bg.kind === 'image' && (
          <>
            <div className="bg-image-row">
              {bg.image.asset ? <img className="bg-thumb" src={imageUrl(bg.image.asset)} alt="" /> : <span className="muted small">No picture yet.</span>}
              <button type="button" className="btn" disabled={busy} onClick={() => void choose()} data-testid="bg-pick-image">
                {bg.image.asset ? 'Choose another picture…' : 'Choose a picture…'}
              </button>
            </div>
            <Seg label="Picture fit" value={bg.image.fit} options={[['fill', 'Fill'], ['fit', 'Fit'], ['tile', 'Tile']]} onChange={(fit) => setImg({ fit })} />
            <Slider label="Blur" value={bg.image.blur} min={0} max={40} unit="px" onChange={(blur) => setImg({ blur })} />
            <Slider label="Darken" value={bg.image.dim} min={0} max={0.9} step={0.01} unit="%" onChange={(dim) => setImg({ dim })} />
            <ColorField label="Tint" value={bg.image.tint} onChange={(tint) => setImg({ tint })} />
            <Slider label="Tint amount" value={bg.image.tintAmount} min={0} max={0.9} step={0.01} unit="%" onChange={(tintAmount) => setImg({ tintAmount })} />
          </>
        )}
      </Group>
      <Group title="Pattern">
        <Seg label="Pattern" value={bg.pattern.kind} options={[['none', 'None'], ['dots', 'Dots'], ['grid', 'Grid'], ['lines', 'Lines']]} onChange={(kind) => setPat({ kind })} />
        {bg.pattern.kind !== 'none' && (
          <>
            <ColorField label="Pattern colour" value={bg.pattern.color} onChange={(color) => setPat({ color })} />
            <Slider label="Strength" value={bg.pattern.opacity} min={0} max={1} step={0.01} unit="%" onChange={(opacity) => setPat({ opacity })} />
          </>
        )}
      </Group>
    </div>
  );
}

// ---------------------------------------------------------------- theme editor

const COLOR_GROUPS: [string, [keyof ThemeColors, string, boolean?][]][] = [
  ['Window', [['bg', 'Background'], ['toolbar', 'Top bar and tools'], ['panel', 'Panels and menus'], ['panel2', 'Buttons and inputs'], ['border', 'Lines between areas'], ['borderStrong', 'Strong borders']]],
  ['Text', [['text', 'Main text'], ['text2', 'Secondary text'], ['text3', 'Hints']]],
  ['Highlights', [['accent', 'Accent'], ['selection', 'Selection'], ['danger', 'Warnings'], ['success', 'Success']]],
  ['Board', [['canvas', 'Board (plain colour)'], ['card', 'Cards'], ['cardText', 'Card text'], ['cardBorder', 'Card border', true], ['column', 'Columns'], ['line', 'Lines and arrows']]]
];

const COVER_LABELS: Record<FileCategory, string> = {
  video: 'Video', audio: 'Sound', image: 'Picture', blend: 'Blender', model3d: '3D model', pdf: 'PDF', doc: 'Document', sheet: 'Spreadsheet',
  slides: 'Slides', code: 'Code', archive: 'Archive', exe: 'Program', font: 'Font', project: 'Project file', mod: 'Game mod', text: 'Text', generic: 'Other'
};

type Tab = 'colors' | 'canvas' | 'cards' | 'fonts' | 'palette' | 'covers';

function useFontList(): string[] {
  const [installed, setInstalled] = useState<string[]>([]);
  useEffect(() => {
    void window.mosaic.system.fonts().then(setInstalled).catch(() => setInstalled([]));
  }, []);
  return useMemo(() => [...new Set([...COMMON_SYSTEM_FONTS, ...installed])].sort((a, b) => a.localeCompare(b)), [installed]);
}

function FontSelect({ label, value, onChange, fonts, testId }: { label: string; value: string; onChange(v: string): void; fonts: string[]; testId: string }) {
  return (
    <label className="font-field">
      <span className="color-label">{label}</span>
      <select className="text-input narrow" value={value} onChange={(e) => onChange(e.target.value)} data-testid={testId} style={{ fontFamily: fontStack(value) }}>
        <optgroup label="Comes with Mosaic">
          {BUNDLED_FONTS.map((f) => <option key={f} value={f} style={{ fontFamily: fontStack(f) }}>{f}</option>)}
        </optgroup>
        <optgroup label="Installed on this PC">
          {!fonts.includes(value) && !(BUNDLED_FONTS as readonly string[]).includes(value) && <option value={value}>{value}</option>}
          {fonts.map((f) => <option key={f} value={f}>{f}</option>)}
        </optgroup>
      </select>
    </label>
  );
}

function ThemeEditor({ theme, onChange }: { theme: Theme; onChange(t: Theme): void }) {
  const [tab, setTab] = useState<Tab>('colors');
  const fonts = useFontList();
  const set = (patch: Partial<Theme>) => onChange({ ...theme, ...patch });
  const setColor = (k: keyof ThemeColors, v: string) => set({ colors: { ...theme.colors, [k]: v } });
  const setCard = (patch: Partial<Theme['card']>) => set({ card: { ...theme.card, ...patch } });
  const setFonts = (patch: Partial<Theme['fonts']>) => set({ fonts: { ...theme.fonts, ...patch } });
  const warnings = contrastWarnings(theme);
  const togglePalette = (k: CardColor) =>
    set({ palette: theme.palette.includes(k) ? theme.palette.filter((x) => x !== k) : CARD_COLORS.filter((x) => x === k || theme.palette.includes(x)) });

  return (
    <div className="theme-editor">
      <div className="theme-tabs" role="tablist">
        {([['colors', 'Colours'], ['canvas', 'Board background'], ['cards', 'Cards'], ['fonts', 'Fonts'], ['palette', 'Card colours'], ['covers', 'File covers']] as [Tab, string][]).map(([t, label]) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} className={tab === t ? 'active' : ''} onClick={() => setTab(t)}>
            {label}
          </button>
        ))}
      </div>
      {warnings.length > 0 && (
        <div className="contrast-warning" role="status" data-testid="contrast-warning">
          <strong>Some text may be hard to read:</strong>
          <ul>
            {warnings.map((w) => (
              <li key={w.what}>
                {w.what} (contrast {w.ratio}, aim for {w.needed} or more)
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="theme-tab-body">
        {tab === 'colors' && (
          <>
            <Group title="Made for">
              <Seg label="Light or dark" value={theme.mode} options={[['dark', 'Dark'], ['light', 'Light']]} onChange={(mode) => set({ mode })} />
            </Group>
            {COLOR_GROUPS.map(([title, items]) => (
              <Group key={title} title={title}>
                {items.map(([k, label, alpha]) => (
                  <ColorField key={k} label={label} value={theme.colors[k]} alpha={alpha} onChange={(v) => setColor(k, v)} testId={`color-${k}`} />
                ))}
              </Group>
            ))}
          </>
        )}
        {tab === 'canvas' && (
          <BackgroundEditor
            bg={theme.canvas}
            onChange={(canvas) => set({ canvas, colors: canvas.kind === 'solid' ? { ...theme.colors, canvas: canvas.color } : theme.colors })}
            pickImage={() => window.mosaic.themes.pickImage()}
            imageUrl={themeImageUrl}
          />
        )}
        {tab === 'cards' && (
          <Group title="Card style">
            <Slider label="Rounded corners" value={theme.card.radius} min={0} max={28} unit="px" onChange={(radius) => setCard({ radius })} testId="card-radius" />
            <div className="field-inline">
              <span className="color-label">Shadow</span>
              <Seg<CardShadow> label="Shadow" value={theme.card.shadow} options={[['none', 'None'], ['soft', 'Soft'], ['medium', 'Medium'], ['strong', 'Strong'], ['glow', 'Glow']]} onChange={(shadow) => setCard({ shadow })} />
            </div>
            <Slider label="Border" value={theme.card.borderWidth} min={0} max={4} step={0.5} unit="px" onChange={(borderWidth) => setCard({ borderWidth })} />
            <Slider label="Solid" value={theme.card.opacity} min={0.2} max={1} step={0.01} unit="%" onChange={(opacity) => setCard({ opacity })} testId="card-opacity" />
            <Slider label="Frosted glass" value={theme.card.blur} min={0} max={30} unit="px" disabled={theme.card.opacity >= 1} onChange={(blur) => setCard({ blur })} />
            {theme.card.opacity < 1 && theme.card.blur > 0 && <p className="muted small">Frosted glass can slow down very large boards.</p>}
            <Slider label="Space inside" value={theme.card.padding} min={0.5} max={2} step={0.05} unit="×" onChange={(padding) => setCard({ padding })} />
          </Group>
        )}
        {tab === 'fonts' && (
          <Group title="Fonts">
            <FontSelect label="Buttons and menus" value={theme.fonts.ui} onChange={(ui) => setFonts({ ui })} fonts={fonts} testId="font-ui" />
            <Slider label="Size" value={theme.fonts.uiScale} min={0.8} max={1.4} step={0.05} unit="×" onChange={(uiScale) => setFonts({ uiScale })} />
            <FontSelect label="Text on cards" value={theme.fonts.note} onChange={(note) => setFonts({ note })} fonts={fonts} testId="font-note" />
            <Slider label="Size" value={theme.fonts.noteScale} min={0.8} max={1.6} step={0.05} unit="×" onChange={(noteScale) => setFonts({ noteScale })} />
            <div className="font-sample" style={{ fontFamily: fontStack(theme.fonts.note), fontSize: 14 * theme.fonts.noteScale }}>
              The quick brown fox jumps over the lazy dog. 0123456789
            </div>
          </Group>
        )}
        {tab === 'palette' && (
          <Group title="Colours you can give cards">
            <p className="muted small">Ticked colours appear in the colour menus. The second colour is used for lines and arrows.</p>
            {CARD_COLORS.map((k) => (
              <div key={k} className="palette-row">
                <input type="checkbox" checked={theme.palette.includes(k)} onChange={() => togglePalette(k)} aria-label={`Offer ${k}`} />
                <span className="palette-name">{k}</span>
                <ColorField label="Card" value={theme.noteColors[k]} onChange={(v) => set({ noteColors: { ...theme.noteColors, [k]: v } })} />
                <ColorField label="Line" value={theme.inkColors[k]} onChange={(v) => set({ inkColors: { ...theme.inkColors, [k]: v } })} />
                <span className="palette-sample" style={{ background: theme.noteColors[k], color: theme.colors.cardText }}>Aa</span>
              </div>
            ))}
          </Group>
        )}
        {tab === 'covers' && (
          <Group title="Covers for files without a picture">
            <div className="cover-grid">
              {COVER_CATEGORIES.map((k) => {
                const [a, b] = theme.typeCovers[k];
                return (
                  <div key={k} className="cover-row">
                    <span className="cover-sample" style={{ background: `radial-gradient(120% 90% at 15% 10%, ${a} 0%, ${b} 70%)` }} />
                    <span className="palette-name">{COVER_LABELS[k]}</span>
                    <input type="color" value={toHex6(a)} aria-label={`${COVER_LABELS[k]} light colour`} onChange={(e) => set({ typeCovers: { ...theme.typeCovers, [k]: [e.target.value, b] } })} />
                    <input type="color" value={toHex6(b)} aria-label={`${COVER_LABELS[k]} dark colour`} onChange={(e) => set({ typeCovers: { ...theme.typeCovers, [k]: [a, e.target.value] } })} />
                  </div>
                );
              })}
            </div>
          </Group>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- the themes panel

export function ThemesPanel() {
  const open = useUi((s) => s.themesOpen);
  const list = useThemes((s) => s.list);
  const active = useThemes((s) => s.active);
  const draft = useThemes((s) => s.draft);
  const s = useSettings();
  const [selected, setSelected] = useState<string>(active.id);
  const [busy, setBusy] = useState(false);
  // the phone has room for one thing at a time: the list of themes, or the editor
  const phone = onPhone();
  const [phoneEditor, setPhoneEditor] = useState(false);

  useEffect(() => {
    if (open) {
      setSelected(shownTheme().id);
      setPhoneEditor(false);
      void refreshThemes();
    }
  }, [open]);

  if (!open) return null;
  const summary: ThemeSummary | undefined = list.find((x) => x.theme.id === selected) ?? list.find((x) => x.theme.id === active.id);
  const base = summary?.theme ?? active;
  const editing = draft ?? base;
  const dirty = !!draft;

  const close = () => {
    if (dirty && !window.confirm('Your theme changes aren’t saved. Close and lose them?')) return;
    setDraft(null);
    ui().set({ themesOpen: false });
  };
  // Back / Escape on the phone's editor screen returns to the list first
  const closeOrBack = () => {
    if (phone && phoneEditor) {
      if (dirty && !window.confirm('Your theme changes aren’t saved. Go back and lose them?')) return;
      setDraft(null);
      setPhoneEditor(false);
      return;
    }
    close();
  };
  const pick = (id: string) => {
    if (dirty && !window.confirm('Your theme changes aren’t saved. Switch and lose them?')) return;
    setDraft(null);
    setSelected(id);
    void chooseTheme(id);
  };
  const edit = (t: Theme) => {
    // editing a starter theme makes a copy; the starter itself never changes
    const named = !draft && summary?.builtIn ? { ...t, name: `${base.name} (my copy)`, author: s.authorName } : t;
    setDraft(named);
  };
  const save = async () => {
    if (!draft) return;
    setBusy(true);
    try {
      const saved = await window.mosaic.themes.save(draft);
      await refreshThemes();
      await chooseTheme(saved.theme.id);
      setDraft(null);
      setSelected(saved.theme.id);
      ui().showToast(`Saved the theme “${saved.theme.name}”`);
    } catch (err) {
      ui().showToast(`The theme couldn’t be saved: ${errorText(err)}`);
    } finally {
      setBusy(false);
    }
  };
  const duplicate = async () => {
    setBusy(true);
    try {
      const copy = { ...editing, name: `${editing.name} (copy)`, author: s.authorName || editing.author };
      const saved = await window.mosaic.themes.save({ ...copy, id: `copy-${Date.now().toString(36)}` });
      await refreshThemes();
      await chooseTheme(saved.theme.id);
      setDraft(null);
      setSelected(saved.theme.id);
      ui().showToast(`Made “${saved.theme.name}”. Change it as you like.`);
    } catch (err) {
      ui().showToast(`That didn’t work: ${errorText(err)}`);
    } finally {
      setBusy(false);
    }
  };
  const exportIt = async () => {
    try {
      const dest = await window.mosaic.themes.exportFile(base.id);
      if (dest) ui().showToast(`Saved a copy to ${dest}`);
    } catch (err) {
      ui().showToast(`That didn’t work: ${errorText(err)}`);
    }
  };
  const importIt = async () => {
    try {
      const added = await window.mosaic.themes.importFile(null);
      if (!added) return;
      await refreshThemes();
      await chooseTheme(added.theme.id);
      setDraft(null);
      setSelected(added.theme.id);
      ui().showToast(`Added the theme “${added.theme.name}”`);
    } catch (err) {
      ui().showToast(`That theme couldn’t be added: ${errorText(err)}`);
    }
  };
  const remove = async () => {
    try {
      if (!(await window.mosaic.themes.remove(base.id))) return;
      setDraft(null);
      await refreshThemes();
      setSelected(shownTheme().id);
    } catch (err) {
      ui().showToast(`That didn’t work: ${errorText(err)}`);
    }
  };

  const followOptions = list.map((x) => <option key={x.theme.id} value={x.theme.id}>{x.theme.name}</option>);

  return (
    <div className="modal-backdrop" onPointerDown={close}>
      <div className="modal wide themes-panel" role="dialog" aria-modal="true" aria-label="Themes" data-testid="themes-panel" onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.key === 'Escape' && closeOrBack()}>
        <div className="modal-header">
          <h2>Themes</h2>
          <button type="button" className="icon-btn" onClick={close} aria-label="Close">
            <Icon name="close" />
          </button>
        </div>
        <div className={`themes-layout ${phone ? (phoneEditor ? 'phone-edit' : 'phone-list') : ''}`}>
          {phone && !phoneEditor && (
            <div className="phone-theme-actions">
              <button type="button" className="btn" onClick={() => setPhoneEditor(true)} data-testid="theme-customise">
                Change the colours, background and fonts of the theme picked below…
              </button>
            </div>
          )}
          <div className="theme-list" role="listbox" aria-label="Themes">
            {list.map((x) => {
              const on = x.theme.id === selected;
              const inUse = x.theme.id === active.id;
              return (
                <button
                  key={x.theme.id} type="button" role="option" aria-selected={on}
                  className={`theme-tile ${on ? 'on' : ''}`} onClick={() => pick(x.theme.id)}
                  data-testid="theme-tile" data-theme={x.theme.name}
                >
                  <ThemeSwatch theme={on && draft ? draft : x.theme} />
                  <span className="theme-tile-name">
                    {inUse && <Icon name="check" size={14} />}
                    {on && draft ? draft.name : x.theme.name}
                  </span>
                  <span className="theme-tile-sub">{x.builtIn ? 'Starter' : x.theme.author ? `by ${x.theme.author}` : 'Yours'}{on && dirty ? ' · not saved' : ''}</span>
                </button>
              );
            })}
          </div>
          <div className="theme-main">
            {phone && (
              <button type="button" className="btn phone-theme-back" onClick={closeOrBack} data-testid="theme-back">
                ← All themes
              </button>
            )}
            <div className="theme-head">
              <input
                className="text-input" value={editing.name} aria-label="Theme name" onKeyDown={stop} data-testid="theme-name"
                onChange={(e) => edit({ ...editing, name: e.target.value })}
              />
              <button type="button" className="btn primary" disabled={!dirty || busy || !editing.name.trim()} onClick={() => void save()} data-testid="theme-save">
                {summary?.builtIn ? 'Save as my theme' : 'Save'}
              </button>
              {dirty && <button type="button" className="btn" onClick={() => setDraft(null)}>Undo changes</button>}
            </div>
            {summary?.builtIn && !dirty && <p className="muted small">A starter theme. Change anything and it’s saved as your own copy.</p>}
            {editing.description && !dirty && <p className="muted small">{editing.description}</p>}
            <ThemeEditor theme={editing} onChange={edit} />
          </div>
        </div>
        <div className="presets-foot">
          <button type="button" className="btn" disabled={busy} onClick={() => void duplicate()}>Duplicate</button>
          <button type="button" className="btn" onClick={() => void exportIt()} data-testid="theme-export">Save a copy to share…</button>
          <button type="button" className="btn" onClick={() => void importIt()} data-testid="theme-import">Add a theme file…</button>
          {summary && !summary.builtIn && <button type="button" className="btn danger-btn" onClick={() => void remove()}>Remove…</button>}
          <span className="spacer" />
          {!phone && <label className="check follow-check">
            <input type="checkbox" checked={s.followSystemTheme} onChange={(e) => void updateSettings({ followSystemTheme: e.target.checked })} data-testid="follow-system" />
            Follow Windows light/dark
          </label>}
          {!phone && s.followSystemTheme && (
            <>
              <select className="text-input narrow" value={s.lightThemeId} aria-label="Theme for light mode" onChange={(e) => void updateSettings({ lightThemeId: e.target.value })}>{followOptions}</select>
              <select className="text-input narrow" value={s.darkThemeId} aria-label="Theme for dark mode" onChange={(e) => void updateSettings({ darkThemeId: e.target.value })}>{followOptions}</select>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- per-board background

/** A board's own background starts as a copy of the theme's (a theme picture can't be shared with a board). */
function startingBackground(c: CanvasBackground): CanvasBackground {
  const copy = structuredClone(c);
  if (copy.kind === 'image') copy.kind = 'solid';
  copy.image.asset = null;
  return copy;
}

async function pickBoardPicture(): Promise<string | null> {
  const res = await window.mosaic.assets.pickImages();
  const first = res.find((r) => r.asset);
  if (!first && res.length) throw new Error(res[0]?.skipped === 'cloud' ? 'That picture is only in the cloud (OneDrive).' : 'That file isn’t a picture Mosaic can use.');
  return first?.asset ?? null;
}

export function BoardBackgroundDialog() {
  const open = useUi((s) => s.boardBgOpen);
  const board = useBoardStore((s) => s.board);
  const theme = useThemes((s) => s.draft ?? s.active);
  const [own, setOwn] = useState<CanvasBackground | null>(null);

  useEffect(() => {
    if (!open || !board) return;
    setOwn(boardBackground(board.background, theme));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (open) ui().set({ bgPreview: own ? (own as unknown as BoardBackground) : null });
  }, [open, own]);

  if (!open || !board) return null;
  const close = () => ui().set({ boardBgOpen: false, bgPreview: undefined });
  const apply = () => {
    const next = own ? (structuredClone(own) as unknown as BoardBackground) : null;
    command('Change board background', (b) => {
      b.background = next;
    });
    close();
  };
  return (
    <Modal title={`Background of “${board.title}”`} onClose={close}>
      <div data-testid="board-background">
        <Seg
          label="Background source"
          value={own ? 'own' : 'theme'}
          options={[['theme', 'Same as the theme'], ['own', 'This board’s own']]}
          onChange={(v) => setOwn(v === 'own' ? (own ?? startingBackground(themeById(theme.id)?.canvas ?? theme.canvas)) : null)}
        />
        {own && (
          <BackgroundEditor
            bg={own}
            onChange={setOwn}
            pickImage={pickBoardPicture}
            imageUrl={assetUrl}
          />
        )}
        {own?.kind === 'image' && <p className="muted small">The picture is kept with this workspace.</p>}
        <div className="dialog-buttons">
          <button type="button" className="btn" onClick={close}>Cancel</button>
          <button type="button" className="btn primary" onClick={apply} data-testid="board-background-apply">Apply</button>
        </div>
      </div>
    </Modal>
  );
}
