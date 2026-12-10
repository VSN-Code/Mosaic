/** The presets gallery, the form that asks for a preset's values, "Save as preset" and the Share menu. */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ScaffoldCheck } from '@shared/api';
import {
  defaultValues, findPlaceholders, presetLayout, scaffoldFromText, STANDARD_VARIABLES, type LayoutBox, type PresetSummary, type PresetVariable
} from '@shared/presets';
import { CARD_COLORS } from '@shared/model';
import { ui, useUi } from '../store/uiStore';
import { getBoard, useBoardStore } from '../store/boardStore';
import { settings, updateSettings, useSettings } from '../store/settingsStore';
import { Modal } from '../panels/Overlays';
import { Icon } from '../panels/Icon';
import { onPhone } from '../platform';
import {
  cardsForPreset, exportImage, exportMarkdown, importBoard, importPresetFile, insertPreset, PRESET_MIME, presetById, scaffoldPreset,
  shareBoard, showFileAction, startPreset, usePresets
} from './presetActions';

// ---------------------------------------------------------------- previews

function cssVar(name: string, fallback: string): string {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

/** A small drawing of a preset's cards as an SVG document (colours taken from the current look). */
export function layoutSvg(boxes: LayoutBox[], width: number, height: number): string {
  const bg = cssVar('--canvas', '#1b1c21');
  if (!boxes.length) return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="${bg}"/></svg>`;
  const x1 = Math.min(...boxes.map((b) => b.x));
  const y1 = Math.min(...boxes.map((b) => b.y));
  const x2 = Math.max(...boxes.map((b) => b.x + b.w));
  const y2 = Math.max(...boxes.map((b) => b.y + b.h));
  const pad = Math.max(x2 - x1, y2 - y1) * 0.06 + 20;
  const vw = x2 - x1 + pad * 2;
  const vh = y2 - y1 + pad * 2;
  const card = cssVar('--card', '#2a2b33');
  const column = cssVar('--column-bg', '#222329');
  const text = cssVar('--text-3', '#6d6f7c');
  const accent = cssVar('--accent', '#7c8cff');
  const fill = (b: LayoutBox) => {
    if (b.color && (CARD_COLORS as readonly string[]).includes(b.color)) return cssVar(`--c-${b.color}`, card);
    if (b.color?.startsWith('#')) return b.color;
    if (b.type === 'swatch') return accent;
    return b.type === 'column' ? column : card;
  };
  const shapes = boxes.map((b) => {
    const x = b.x - x1 + pad;
    const y = b.y - y1 + pad;
    if (b.type === 'frame') return `<rect x="${x}" y="${y}" width="${b.w}" height="${b.h}" rx="10" fill="none" stroke="${text}" stroke-width="${vw / 220}" stroke-dasharray="${vw / 60}"/>`;
    if (b.type === 'heading') return `<rect x="${x}" y="${y + b.h * 0.25}" width="${Math.min(b.w, 40 + b.title.length * 14)}" height="${b.h * 0.5}" rx="6" fill="${text}"/>`;
    const lines = b.type === 'column' ? '' : `<rect x="${x + 14}" y="${y + 16}" width="${b.w * 0.6}" height="${Math.min(14, b.h / 6)}" rx="4" fill="${text}" opacity="0.7"/>`;
    const head = b.type === 'column' ? `<rect x="${x + 14}" y="${y + 18}" width="${b.w * 0.5}" height="16" rx="5" fill="${text}"/>` : '';
    return `<rect x="${x}" y="${y}" width="${b.w}" height="${b.h}" rx="12" fill="${fill(b)}"/>${lines}${head}`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${vw} ${vh}" preserveAspectRatio="xMidYMid meet"><rect x="0" y="0" width="${vw}" height="${vh}" fill="${bg}"/>${shapes.join('')}</svg>`;
}

const svgUrl = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

/** Turns the drawing into PNG bytes (stored in the preset as preview.png). */
export async function svgToPng(svg: string, w: number, h: number): Promise<Uint8Array | null> {
  try {
    const img = new Image();
    img.src = svgUrl(svg);
    await img.decode();
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    c.getContext('2d')?.drawImage(img, 0, 0, w, h);
    const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png'));
    return blob ? new Uint8Array(await blob.arrayBuffer()) : null;
  } catch {
    return null;
  }
}

function PresetPreview({ boxes }: { boxes: LayoutBox[] }) {
  const src = useMemo(() => svgUrl(layoutSvg(boxes, 320, 200)), [boxes]);
  return <img className="preset-preview" src={src} alt="" draggable={false} />;
}

// ---------------------------------------------------------------- gallery

export function PresetsPanel() {
  const open = useUi((s) => s.presetsOpen);
  const list = usePresets((s) => s.list);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'builtin' | 'mine'>('all');
  const [menu, setMenu] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    if (!open) return;
    setMenu(null);
    void usePresets.getState().refresh();
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        ui().set({ presetsOpen: false });
      }
    };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  }, [open]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return list.filter((p) => {
      if (filter === 'builtin' && !p.builtIn) return false;
      if (filter === 'mine' && p.builtIn) return false;
      if (!q) return true;
      return [p.manifest.name, p.manifest.description, p.manifest.author, ...p.manifest.tags].join(' ').toLowerCase().includes(q);
    });
  }, [list, query, filter]);

  if (!open) return null;
  const close = () => ui().set({ presetsOpen: false });
  const at = () => ui().presetAt;
  const phone = onPhone();

  const remove = async (p: PresetSummary) => {
    setMenu(null);
    try {
      if (await window.mosaic.presets.remove(p.manifest.id)) {
        await usePresets.getState().refresh();
        ui().showToast(`“${p.manifest.name}” is in the Recycle Bin`);
      }
    } catch (err) {
      ui().showToast(String((err as Error).message ?? err));
    }
  };
  const saveCopy = async (p: PresetSummary) => {
    setMenu(null);
    const file = await window.mosaic.presets.exportFile(p.manifest.id).catch(() => null);
    if (file) ui().showToast('Preset saved', showFileAction(file));
  };

  return (
    <div className={`modal-backdrop presets-backdrop ${dragging ? 'passthrough' : ''}`} onPointerDown={close}>
      <div className="modal wide presets-panel" role="dialog" aria-modal="true" aria-label="Presets" data-testid="presets-panel" onPointerDown={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>Presets</h2>
          <button type="button" className="icon-btn" onClick={close} aria-label="Close">
            <Icon name="close" />
          </button>
        </div>
        <div className="presets-tools">
          <input
            className="text-input"
            autoFocus={!phone /* on a phone that would open the keyboard over the list */}
            placeholder="Find a preset…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Find a preset"
          />
          <div className="seg" role="tablist">
            {(['all', 'builtin', 'mine'] as const).map((f) => (
              <button key={f} type="button" role="tab" aria-selected={filter === f} className={filter === f ? 'active' : ''} onClick={() => setFilter(f)}>
                {{ all: 'All', builtin: 'Starter', mine: 'Yours' }[f]}
              </button>
            ))}
          </div>
        </div>
        <div className="modal-body">
          <p className="muted small presets-hint">
            {phone
              ? 'Tap a preset to add it. To keep cards as a preset, press and hold one of them.'
              : 'Click a preset to add it, or drag it onto the board. Cards can be saved as a preset from their right-click menu.'}
          </p>
          <div className="preset-grid">
            {shown.map((p) => (
              <div
                key={p.manifest.id}
                className="preset-tile"
                role="button"
                tabIndex={0}
                data-testid="preset-tile"
                data-preset={p.manifest.name}
                draggable={!phone}
                onDragStart={(e) => {
                  e.dataTransfer.setData(PRESET_MIME, p.manifest.id);
                  e.dataTransfer.effectAllowed = 'copy';
                  setTimeout(() => setDragging(true), 0);
                }}
                onDragEnd={() => setDragging(false)}
                onClick={() => void startPreset(p, at())}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void startPreset(p, at());
                }}
              >
                <PresetPreview boxes={p.layout} />
                <div className="preset-info">
                  <div className="preset-name">{p.manifest.name}</div>
                  <div className="preset-desc">{p.manifest.description || ' '}</div>
                  <div className="preset-badges">
                    {p.builtIn ? <span className="badge">Starter</span> : p.manifest.author && <span className="badge">by {p.manifest.author}</span>}
                    {p.manifest.insertAs === 'board' && <span className="badge">New board</span>}
                    {p.scaffoldCount > 0 && <span className="badge">Can create folders</span>}
                    {p.boardCount > 0 && <span className="badge">{p.boardCount} board{p.boardCount === 1 ? '' : 's'} inside</span>}
                  </div>
                </div>
                <button
                  type="button"
                  className="icon-btn preset-more"
                  aria-label={`More for ${p.manifest.name}`}
                  aria-expanded={menu === p.manifest.id}
                  onClick={(e) => {
                    e.stopPropagation();
                    setMenu(menu === p.manifest.id ? null : p.manifest.id);
                  }}
                >
                  <Icon name="more" />
                </button>
                {menu === p.manifest.id && (
                  <div className="preset-menu" role="menu" onClick={(e) => e.stopPropagation()}>
                    <button type="button" role="menuitem" className="menu-item" onClick={() => void startPreset(p, at(), 'cards')}>Add as cards</button>
                    <button type="button" role="menuitem" className="menu-item" onClick={() => void startPreset(p, at(), 'board')}>Add as a new board</button>
                    <button type="button" role="menuitem" className="menu-item" onClick={() => void saveCopy(p)}>Save a copy to share…</button>
                    {!p.builtIn && <button type="button" role="menuitem" className="menu-item danger" onClick={() => void remove(p)}>Remove…</button>}
                  </div>
                )}
              </div>
            ))}
            {!shown.length && <p className="muted">No presets match.</p>}
          </div>
        </div>
        <div className="presets-foot">
          <button type="button" className="btn" onClick={() => void importPresetFile(null)}>Add a preset file…</button>
          {!phone && <button type="button" className="btn" onClick={() => window.mosaic.presets.showFolder()}>Open the presets folder</button>}
          <span className="spacer" />
          <button type="button" className="btn" onClick={() => ui().set({ presetsOpen: false, savePreset: 'board' })}>Save this board as a preset…</button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- the values form

/** The folder every path is in (ending in a backslash), so the list can show just the new parts. */
function commonFolder(paths: string[]): string {
  if (!paths.length) return '';
  let prefix = paths[0]!;
  for (const p of paths) {
    let i = 0;
    while (i < prefix.length && i < p.length && prefix[i]!.toLowerCase() === p[i]!.toLowerCase()) i++;
    prefix = prefix.slice(0, i);
  }
  // cut back to a whole folder, and never swallow a whole path (the first new folder must stay visible)
  const bare = (x: string) => x.replace(/[\\/]+$/, '');
  const trimmed = paths.some((p) => bare(p).length <= bare(prefix).length) ? bare(prefix) : prefix;
  const cut = Math.max(trimmed.lastIndexOf('\\'), trimmed.lastIndexOf('/'));
  return cut >= 0 ? trimmed.slice(0, cut + 1) : '';
}

export function PresetForm() {
  const form = useUi((s) => s.presetForm);
  const roots = useSettings((s) => s.pathRoots);
  const [p, setP] = useState<PresetSummary | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [mode, setMode] = useState<'cards' | 'board'>('cards');
  const [makeFolders, setMakeFolders] = useState(true);
  const [base, setBase] = useState<string | null>(null);
  const [check, setCheck] = useState<ScaffoldCheck | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setP(null);
    setCheck(null);
    setBase(null);
    setMakeFolders(true);
    if (!form) return;
    setMode(form.mode);
    void presetById(form.id).then((s) => {
      setP(s);
      if (s) setValues(defaultValues(s.variables));
    });
  }, [form]);

  useEffect(() => {
    if (!p || !p.scaffoldCount || !makeFolders || onPhone()) {
      setCheck(null);
      return;
    }
    let live = true;
    const t = setTimeout(() => {
      void window.mosaic.presets.checkScaffold(p.manifest.id, values, base).then((c) => live && setCheck(c)).catch(() => undefined);
    }, 200);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [p, values, base, makeFolders, roots]);

  if (!form || !p) return null;
  const close = () => ui().set({ presetForm: null });
  const plan = check?.plan;
  // a phone has no folders of the PC to make: the preset's cards are added, its folders are left out
  const phone = onPhone();
  const folders = !phone && p.scaffoldCount > 0;
  const blocked = makeFolders && folders && (!plan || plan.unknownRoots.length > 0 || plan.needsBase || plan.problems.length > 0);
  const missingValue = makeFolders && plan?.problems.some((x) => x.includes('fill in'));

  const chooseRoot = async (root: string) => {
    const path = await window.mosaic.files.pickFolder();
    if (!path) return;
    await updateSettings({ pathRoots: [...settings().pathRoots.filter((r) => r.name !== root), { name: root, path }] });
    ui().showToast(`${root} is now ${path}`);
  };

  const submit = async () => {
    if (busy) return;
    setBusy(true);
    const at = form.at;
    close();
    const ok = await insertPreset(p, at, mode, values);
    if (ok && makeFolders && folders) await scaffoldPreset(p, values, base);
    setBusy(false);
  };

  return (
    <Modal title={p.manifest.name} onClose={close}>
      <div data-testid="preset-form">
        {p.manifest.description && <p className="muted small">{p.manifest.description}</p>}
        {p.variables.map((v, i) => (
          <label key={v.key} className="field">
            <span>{v.label}</span>
            <input
              className="text-input"
              autoFocus={i === 0 && !phone}
              value={values[v.key] ?? ''}
              data-var={v.key}
              type={v.key === 'date' ? 'date' : 'text'}
              onChange={(e) => setValues({ ...values, [v.key]: e.target.value })}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter' && !blocked) void submit();
              }}
            />
          </label>
        ))}
        <div className="field">
          <span>Add it</span>
          <div className="seg">
            <button type="button" className={mode === 'board' ? 'active' : ''} onClick={() => setMode('board')}>As a new board</button>
            <button type="button" className={mode === 'cards' ? 'active' : ''} onClick={() => setMode('cards')}>As cards on this board</button>
          </div>
        </div>
        {phone && p.scaffoldCount > 0 && <p className="muted small">The folders this preset can make are only made in Mosaic on a computer.</p>}
        {folders && (
          <div className="scaffold-box">
            <label className="check">
              <input type="checkbox" checked={makeFolders} onChange={(e) => setMakeFolders(e.target.checked)} data-testid="preset-make-folders" />
              Also create the folders on disk
            </label>
            {makeFolders && plan && (
              <>
                {plan.unknownRoots.map((r) => (
                  <div key={r} className="scaffold-ask">
                    <span>Mosaic doesn’t know where <b>{r}</b> is on this PC yet.</span>
                    <button type="button" className="btn" onClick={() => void chooseRoot(r)}>Choose the {r} folder…</button>
                  </div>
                ))}
                {plan.needsBase && (
                  <div className="scaffold-ask">
                    <span>Where should the folders go?</span>
                    <button type="button" className="btn" onClick={async () => setBase(await window.mosaic.files.pickFolder())}>Choose a folder…</button>
                  </div>
                )}
                {plan.problems.filter((x) => !x.includes('fill in')).map((x) => <div key={x} className="danger-text small">{x}</div>)}
                {missingValue && <div className="muted small">Fill in the values above to see the folders.</div>}
                {plan.items.length > 0 && <div className="muted small scaffold-in" title={commonFolder(plan.items.map((x) => x.path))}>Inside {commonFolder(plan.items.map((x) => x.path))}</div>}
                {plan.items.length > 0 && (
                  <ul className="scaffold-list" data-testid="scaffold-list">
                    {plan.items.map((it, i) => (
                      <li key={it.path} title={it.path}>
                        <Icon name={it.kind === 'folder' ? 'folder' : 'file'} size={14} />
                        <span className="path">{it.path.slice(commonFolder(plan.items.map((x) => x.path)).length) || it.path}</span>
                        <span className={`tag ${check?.exists[i] ? '' : 'new'}`}>{check?.exists[i] ? 'already there' : 'new'}</span>
                      </li>
                    ))}
                  </ul>
                )}
                {plan.items.length > 0 && <p className="muted small">Windows asks once more, showing these paths, before anything is created. Nothing is ever replaced.</p>}
              </>
            )}
          </div>
        )}
        <div className="dialog-buttons">
          <button type="button" className="btn" onClick={close}>Cancel</button>
          <button type="button" className="btn primary" disabled={blocked || busy} onClick={() => void submit()} data-testid="preset-insert">
            {makeFolders && folders ? 'Add and create folders' : 'Add'}
          </button>
        </div>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- save as preset

export function SavePresetDialog() {
  const scope = useUi((s) => s.savePreset);
  const elements = useMemo(() => (scope ? JSON.parse(JSON.stringify(cardsForPreset(scope))) : []), [scope]);
  const board = getBoard();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [author, setAuthor] = useState('');
  const [insertAs, setInsertAs] = useState<'cards' | 'board'>('cards');
  const [folders, setFolders] = useState('');
  const [labels, setLabels] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!scope) return;
    const b = getBoard();
    setName(scope === 'board' ? b?.title ?? '' : '');
    setDescription('');
    setAuthor(settings().authorName);
    setInsertAs(scope === 'board' ? 'board' : 'cards');
    setFolders('');
    setLabels({});
    setTimeout(() => nameRef.current?.select(), 0);
  }, [scope]);

  const title = scope === 'board' ? board?.title ?? name : name;
  const scaffold = useMemo(() => scaffoldFromText(folders), [folders]);
  const keys = useMemo(() => findPlaceholders({ title, elements, boards: [], scaffold }), [title, elements, scaffold]);
  const boxes = useMemo(() => presetLayout(elements), [elements]);
  if (!scope) return null;
  const close = () => ui().set({ savePreset: null });

  const save = async () => {
    if (busy || !name.trim()) return;
    setBusy(true);
    try {
      const variables: PresetVariable[] = keys.map((k) => ({ key: k, label: labels[k]?.trim() || STANDARD_VARIABLES[k] || k.replace(/_/g, ' '), default: '' }));
      const preview = await svgToPng(layoutSvg(boxes, 480, 300), 480, 300);
      const saved = await window.mosaic.presets.save({
        name: name.trim(), description: description.trim(), author: author.trim(), insertAs, variables, scaffold, title, elements, preview
      });
      if (author.trim() !== settings().authorName) await updateSettings({ authorName: author.trim() });
      await usePresets.getState().refresh();
      close();
      ui().showToast(`Saved the preset “${saved.manifest.name}”`, { label: 'Show presets', run: () => ui().set({ presetsOpen: true, presetAt: null }) });
    } catch (err) {
      ui().showToast(`The preset couldn’t be saved: ${String((err as Error).message ?? err)}`);
    } finally {
      setBusy(false);
    }
  };

  const stop = (e: React.KeyboardEvent) => e.stopPropagation();
  return (
    <Modal title={scope === 'board' ? 'Save this board as a preset' : 'Save these cards as a preset'} onClose={close}>
      <div data-testid="save-preset" className="save-preset">
        <img className="preset-preview big" src={svgUrl(layoutSvg(boxes, 480, 300))} alt="" />
        <p className="muted small">
          {elements.length} card{elements.length === 1 ? '' : 's'}
          {elements.some((e: { type: string }) => e.type === 'board') ? ' (boards inside them are saved too)' : ''}.
          Write <code>{'{{project_name}}'}</code>, <code>{'{{date}}'}</code>, <code>{'{{number}}'}</code> or any <code>{'{{name}}'}</code> in card text, and Mosaic asks for it each time the preset is used.
        </p>
        <label className="field">
          <span>Name</span>
          <input ref={nameRef} className="text-input" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={stop} data-testid="preset-name" />
        </label>
        <label className="field">
          <span>Description (optional)</span>
          <input className="text-input" value={description} onChange={(e) => setDescription(e.target.value)} onKeyDown={stop} />
        </label>
        <div className="field-row">
          <label className="field">
            <span>Your name (shown when you share it)</span>
            <input className="text-input" value={author} onChange={(e) => setAuthor(e.target.value)} onKeyDown={stop} />
          </label>
          <div className="field">
            <span>When clicked, add it</span>
            <div className="seg">
              <button type="button" className={insertAs === 'board' ? 'active' : ''} onClick={() => setInsertAs('board')}>As a new board</button>
              <button type="button" className={insertAs === 'cards' ? 'active' : ''} onClick={() => setInsertAs('cards')}>As cards</button>
            </div>
          </div>
        </div>
        {keys.length > 0 && (
          <div className="field">
            <span>Questions asked when it’s used</span>
            {keys.map((k) => (
              <div key={k} className="var-row">
                <code>{`{{${k}}}`}</code>
                <input
                  className="text-input"
                  placeholder={STANDARD_VARIABLES[k] ?? k.replace(/_/g, ' ')}
                  value={labels[k] ?? ''}
                  onChange={(e) => setLabels({ ...labels, [k]: e.target.value })}
                  onKeyDown={stop}
                  aria-label={`Question for ${k}`}
                />
              </div>
            ))}
          </div>
        )}
        {/* folders are made on a computer only, so a phone doesn't ask for them */}
        {!onPhone() && <label className="field">
          <span>Folders to create on disk (optional, one per line; end folders with \)</span>
          <textarea
            className="text-input"
            rows={3}
            placeholder={'{VIDEOS}\\Video {{number}} - {{project_name}}\\\n{VIDEOS}\\Video {{number}} - {{project_name}}\\assets\\'}
            value={folders}
            onChange={(e) => setFolders(e.target.value)}
            onKeyDown={stop}
            data-testid="preset-folders"
          />
        </label>}
        <div className="dialog-buttons">
          <button type="button" className="btn" onClick={close}>Cancel</button>
          <button type="button" className="btn primary" disabled={!name.trim() || busy || !elements.length} onClick={() => void save()} data-testid="preset-save">
            Save preset
          </button>
        </div>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- share / export menu

export function ShareMenu() {
  const open = useUi((s) => s.shareOpen);
  const board = useBoardStore((s) => s.board);
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        ui().set({ shareOpen: false });
      }
    };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  }, [open]);
  if (!open || !board) return null;
  const close = () => ui().set({ shareOpen: false });
  const phone = onPhone();
  return (
    <div className="menu-backdrop" onPointerDown={close}>
      <div className="share-menu context-menu" role="menu" data-testid="share-menu" onPointerDown={(e) => e.stopPropagation()}>
        <div className="menu-title">Export “{board.title}”</div>
        {!phone && <button type="button" role="menuitem" className="menu-item" onClick={() => void exportImage('png')}>Picture (PNG)…</button>}
        {!phone && <button type="button" role="menuitem" className="menu-item" onClick={() => void exportImage('pdf')}>PDF…</button>}
        <button type="button" role="menuitem" className="menu-item" onClick={() => void exportMarkdown()}>Markdown…</button>
        {!phone && <button type="button" role="menuitem" className="menu-item" onClick={() => void exportImage('print')}>Print…</button>}
        <div className="menu-sep" />
        <div className="menu-title">Share with someone</div>
        <button type="button" role="menuitem" className="menu-item" onClick={() => void shareBoard('reference')} title="Small file. File cards keep pointing at the files on your drives." data-testid="share-board">
          {phone ? 'Save board as a file…' : 'Share board (file references)…'}
        </button>
        {!phone && (
          <button type="button" role="menuitem" className="menu-item" onClick={() => void shareBoard('embed')} title="Copies the files of file cards into the package.">
            Share board with the files inside…
          </button>
        )}
        <button type="button" role="menuitem" className="menu-item" onClick={() => void importBoard(null)}>Open a shared board…</button>
        <div className="menu-sep" />
        <button type="button" role="menuitem" className="menu-item" onClick={() => ui().set({ shareOpen: false, savePreset: 'board' })}>Save board as a preset…</button>
      </div>
    </div>
  );
}
