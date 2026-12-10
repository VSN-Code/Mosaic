/**
 * Themes: every colour, the canvas background, card style, fonts, the card colour palette
 * and the file-cover colours. Pure data and helpers, shared by the main process (files) and the window (applying).
 */
import { CARD_COLORS, type CardColor } from './model';
import type { FileCategory } from './fileTypes';

export const THEME_EXT = '.mosaictheme';
export const THEME_SCHEMA_VERSION = 1;
export const DEFAULT_THEME_ID = 'mosaic-dark';

export const COVER_CATEGORIES = [
  'video', 'audio', 'image', 'blend', 'model3d', 'pdf', 'doc', 'sheet', 'slides', 'code', 'archive', 'exe', 'font',
  'project', 'mod', 'text', 'generic'
] as const satisfies readonly FileCategory[];

export interface ThemeColors {
  bg: string;
  toolbar: string;
  panel: string;
  panel2: string;
  border: string;
  borderStrong: string;
  text: string;
  text2: string;
  text3: string;
  accent: string;
  selection: string;
  danger: string;
  success: string;
  /** A solid colour that stands for the canvas (used where a gradient or picture can't be, e.g. previews). */
  canvas: string;
  line: string;
  card: string;
  cardText: string;
  cardBorder: string;
  column: string;
}

export interface GradientStop {
  color: string;
  /** 0–100 */
  at: number;
}

export interface CanvasBackground {
  kind: 'solid' | 'gradient' | 'image';
  color: string;
  gradient: { type: 'linear' | 'radial'; angle: number; stops: GradientStop[] };
  image: { asset: string | null; fit: 'fill' | 'fit' | 'tile'; blur: number; dim: number; tint: string; tintAmount: number };
  pattern: { kind: 'none' | 'dots' | 'grid' | 'lines'; color: string; opacity: number };
}

export type CardShadow = 'none' | 'soft' | 'medium' | 'strong' | 'glow';

export interface CardStyle {
  radius: number;
  shadow: CardShadow;
  borderWidth: number;
  /** How solid card backgrounds are, 0.2–1 (below 1 the canvas shows through). */
  opacity: number;
  /** Frosted-glass blur behind see-through cards, in pixels. */
  blur: number;
  /** Space inside cards, as a multiple of the normal padding. */
  padding: number;
}

export interface ThemeFonts {
  ui: string;
  note: string;
  /** Size of buttons, menus and panels. */
  uiScale: number;
  /** Size of text on cards. */
  noteScale: number;
}

export interface Theme {
  format: 'mosaic-theme';
  schemaVersion: number;
  id: string;
  name: string;
  author: string;
  description: string;
  version: string;
  createdAt: string;
  mode: 'dark' | 'light';
  colors: ThemeColors;
  canvas: CanvasBackground;
  card: CardStyle;
  fonts: ThemeFonts;
  /** Card fill for each colour key. */
  noteColors: Record<CardColor, string>;
  /** Bright version of each colour key, for lines. */
  inkColors: Record<CardColor, string>;
  /** Colours offered in the colour menus, in order. */
  palette: CardColor[];
  typeCovers: Record<FileCategory, [string, string]>;
}

export interface ThemeSummary {
  theme: Theme;
  builtIn: boolean;
  /** File name inside the themes folder (null for built-ins). */
  file: string | null;
}

// ---------------------------------------------------------------- fonts

export const SYSTEM_FONT_STACK = "'Segoe UI Variable Text', 'Segoe UI', system-ui, sans-serif";

/** Fonts that ship with Mosaic (all Apache 2.0). */
export const BUNDLED_FONTS = ['Roboto Slab', 'Special Elite', 'Permanent Marker', 'Coming Soon', 'Luckiest Guy'] as const;

/** Common Windows fonts, offered before the full list of installed fonts has loaded. */
export const COMMON_SYSTEM_FONTS = [
  'Segoe UI Variable Text', 'Segoe UI', 'Bahnschrift', 'Calibri', 'Candara', 'Corbel', 'Arial', 'Verdana', 'Tahoma',
  'Georgia', 'Cambria', 'Constantia', 'Times New Roman', 'Cascadia Mono', 'Consolas', 'Segoe Print', 'Ink Free',
  'Comic Sans MS'
];

export function cleanFontName(name: string): string {
  return name.replace(/["'\\;{}<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80);
}

export function fontStack(family: string): string {
  const f = cleanFontName(family);
  return f ? `'${f}', ${SYSTEM_FONT_STACK}` : SYSTEM_FONT_STACK;
}

// ---------------------------------------------------------------- colours

const COLOR_RE = /^(#[0-9a-f]{3,4}|#[0-9a-f]{6}|#[0-9a-f]{8}|rgba?\(\s*[\d.]+%?\s*,\s*[\d.]+%?\s*,\s*[\d.]+%?\s*(,\s*[\d.]+%?\s*)?\)|transparent)$/i;

export function isColor(v: unknown): v is string {
  return typeof v === 'string' && v.length <= 60 && COLOR_RE.test(v.trim());
}

export interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

export function parseColor(v: string): Rgba | null {
  const s = v.trim().toLowerCase();
  if (s === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
  let m = /^#([0-9a-f]{3,8})$/.exec(s);
  if (m) {
    let h = m[1]!;
    if (h.length === 3 || h.length === 4) h = [...h].map((c) => c + c).join('');
    if (h.length !== 6 && h.length !== 8) return null;
    return {
      r: parseInt(h.slice(0, 2), 16),
      g: parseInt(h.slice(2, 4), 16),
      b: parseInt(h.slice(4, 6), 16),
      a: h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1
    };
  }
  m = /^rgba?\(([^)]+)\)$/.exec(s);
  if (m) {
    const p = m[1]!.split(',').map((x) => x.trim());
    const num = (x: string | undefined, max: number) => (x === undefined ? max : x.endsWith('%') ? (parseFloat(x) / 100) * max : parseFloat(x));
    const c = { r: num(p[0], 255), g: num(p[1], 255), b: num(p[2], 255), a: p[3] === undefined ? 1 : num(p[3], 1) };
    return [c.r, c.g, c.b, c.a].every((n) => Number.isFinite(n)) ? c : null;
  }
  return null;
}

/** `top` painted over an opaque `under`. */
export function over(top: Rgba, under: Rgba): Rgba {
  const a = top.a;
  return { r: top.r * a + under.r * (1 - a), g: top.g * a + under.g * (1 - a), b: top.b * a + under.b * (1 - a), a: 1 };
}

function luminance(c: Rgba): number {
  const ch = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * ch(c.r) + 0.7152 * ch(c.g) + 0.0722 * ch(c.b);
}

/** WCAG contrast ratio (1–21) of a foreground over a background; both may be see-through. */
export function contrast(fg: string, bg: string, base = '#808080'): number | null {
  const b0 = parseColor(base);
  const f = parseColor(fg);
  const b = parseColor(bg);
  if (!f || !b || !b0) return null;
  const back = over(b, { ...b0, a: 1 });
  const front = over(f, back);
  const [l1, l2] = [luminance(front), luminance(back)].sort((x, y) => y - x) as [number, number];
  return (l1 + 0.05) / (l2 + 0.05);
}

/** Black or white, whichever reads better on the colour. */
export function readableOn(color: string): string {
  const c = parseColor(color);
  if (!c) return '#ffffff';
  return luminance(over(c, { r: 128, g: 128, b: 128, a: 1 })) > 0.4 ? '#111111' : '#ffffff';
}

export function toHex6(color: string): string {
  const c = parseColor(color);
  if (!c) return '#000000';
  const h = (n: number) => Math.round(Math.max(0, Math.min(255, n))).toString(16).padStart(2, '0');
  return `#${h(c.r)}${h(c.g)}${h(c.b)}`;
}

export function alphaOf(color: string): number {
  return parseColor(color)?.a ?? 1;
}

/** #rrggbb plus an opacity 0–1 → #rrggbb or #rrggbbaa. */
export function withAlpha(hex6: string, a: number): string {
  const base = toHex6(hex6);
  if (a >= 0.999) return base;
  return base + Math.round(Math.max(0, Math.min(1, a)) * 255).toString(16).padStart(2, '0');
}

export interface ContrastWarning {
  what: string;
  ratio: number;
  needed: number;
}

/** Places where text would be hard to read. */
export function contrastWarnings(t: Theme): ContrastWarning[] {
  const out: ContrastWarning[] = [];
  const c = t.colors;
  const check = (what: string, fg: string, bg: string, needed: number, base = c.bg) => {
    const r = contrast(fg, bg, base);
    if (r !== null && r < needed) out.push({ what, ratio: Math.round(r * 10) / 10, needed });
  };
  check('Text on panels', c.text, c.panel, 4.5);
  check('Text on the top bar', c.text, c.toolbar, 4.5);
  check('Secondary text on panels', c.text2, c.panel, 3);
  check('Buttons and highlights (accent) on panels', c.accent, c.panel, 3);
  const cardOpaque = (fill: string) => withAlpha(toHex6(fill), alphaOf(fill) * t.card.opacity);
  const canvasBase = t.canvas.kind === 'solid' ? t.canvas.color : c.canvas;
  check('Card text on cards', c.cardText, cardOpaque(c.card), 4.5, canvasBase);
  const bad = t.palette.filter((k) => {
    const r = contrast(c.cardText, cardOpaque(t.noteColors[k]), canvasBase);
    return r !== null && r < 4.5;
  });
  if (bad.length) {
    const worst = Math.min(...bad.map((k) => contrast(c.cardText, cardOpaque(t.noteColors[k]), canvasBase) ?? 21));
    out.push({ what: `Card text on ${bad.join(', ')} cards`, ratio: Math.round(worst * 10) / 10, needed: 4.5 });
  }
  return out;
}

// ---------------------------------------------------------------- applying (CSS)

const SHADOWS: Record<CardShadow, (mode: 'dark' | 'light') => string> = {
  none: () => 'none',
  soft: (m) => (m === 'dark' ? '0 1px 2px rgba(0, 0, 0, 0.35), 0 4px 14px rgba(0, 0, 0, 0.18)' : '0 1px 2px rgba(30, 25, 15, 0.10), 0 4px 14px rgba(30, 25, 15, 0.08)'),
  medium: (m) => (m === 'dark' ? '0 2px 4px rgba(0, 0, 0, 0.4), 0 10px 26px rgba(0, 0, 0, 0.3)' : '0 2px 4px rgba(30, 25, 15, 0.12), 0 10px 26px rgba(30, 25, 15, 0.14)'),
  strong: (m) => (m === 'dark' ? '0 4px 10px rgba(0, 0, 0, 0.5), 0 20px 44px rgba(0, 0, 0, 0.4)' : '0 4px 10px rgba(30, 25, 15, 0.16), 0 20px 44px rgba(30, 25, 15, 0.2)'),
  glow: () => '0 0 0 1px color-mix(in srgb, var(--accent) 45%, transparent), 0 0 18px color-mix(in srgb, var(--accent) 30%, transparent)'
};

/** The CSS custom properties a theme sets on the page. */
export function themeVariables(t: Theme): Record<string, string> {
  const c = t.colors;
  const pad = t.card.padding;
  const v: Record<string, string> = {
    '--bg': c.bg,
    '--toolbar': c.toolbar,
    '--panel': c.panel,
    '--panel-2': c.panel2,
    '--border': c.border,
    '--border-strong': c.borderStrong,
    '--text': c.text,
    '--text-2': c.text2,
    '--text-3': c.text3,
    '--accent': c.accent,
    '--on-accent': readableOn(c.accent),
    '--accent-soft': withAlpha(toHex6(c.accent), 0.16),
    '--selection': c.selection,
    '--danger': c.danger,
    '--success': c.success,
    '--canvas': c.canvas,
    '--line-default': c.line,
    '--card': c.card,
    '--card-text': c.cardText,
    '--card-border': c.cardBorder,
    '--card-border-width': `${t.card.borderWidth}px`,
    '--column-bg': c.column,
    '--card-radius': `${t.card.radius}px`,
    '--card-shadow': SHADOWS[t.card.shadow](t.mode),
    '--card-alpha': `${Math.round(t.card.opacity * 100)}%`,
    '--card-blur': t.card.blur > 0 && t.card.opacity < 1 ? `blur(${t.card.blur}px)` : 'none',
    '--card-pad': `${Math.round(12 * pad)}px ${Math.round(14 * pad)}px`,
    '--ui-font': fontStack(t.fonts.ui),
    '--note-font': fontStack(t.fonts.note),
    '--ui-scale': String(t.fonts.uiScale),
    '--note-scale': String(t.fonts.noteScale),
    '--grid-dot': withAlpha(toHex6(t.canvas.pattern.color), t.canvas.pattern.opacity)
  };
  for (const k of CARD_COLORS) {
    v[`--c-${k}`] = t.noteColors[k];
    v[`--ink-${k}`] = t.inkColors[k];
  }
  for (const k of COVER_CATEGORIES) {
    v[`--cover-${k}-a`] = t.typeCovers[k][0];
    v[`--cover-${k}-b`] = t.typeCovers[k][1];
  }
  return v;
}

export interface CanvasLayers {
  /** Style of the canvas itself (colour or gradient). */
  base: Record<string, string>;
  /** The picture layer, if any. */
  image: Record<string, string> | null;
  /** Dim and tint over the picture. */
  overlay: string | null;
  /** The pattern drawn over everything (it moves and scales with the board); null for none. */
  pattern: string | null;
}

export function gradientCss(g: CanvasBackground['gradient']): string {
  const stops = [...g.stops].sort((a, b) => a.at - b.at).map((s) => `${s.color} ${Math.round(s.at)}%`).join(', ');
  return g.type === 'radial' ? `radial-gradient(circle at 50% 35%, ${stops})` : `linear-gradient(${Math.round(g.angle)}deg, ${stops})`;
}

export function patternCss(p: CanvasBackground['pattern']): string | null {
  if (p.kind === 'none' || p.opacity <= 0) return null;
  const c = withAlpha(toHex6(p.color), p.opacity);
  if (p.kind === 'dots') return `radial-gradient(circle, ${c} 1.1px, transparent 1.4px)`;
  if (p.kind === 'lines') return `linear-gradient(to bottom, ${c} 1px, transparent 1px)`;
  return `linear-gradient(to right, ${c} 1px, transparent 1px), linear-gradient(to bottom, ${c} 1px, transparent 1px)`;
}

/** How to draw a canvas background. `imageUrl` turns an image name into a URL. */
export function canvasLayers(bg: CanvasBackground, imageUrl: (asset: string) => string): CanvasLayers {
  const base: Record<string, string> = { backgroundColor: bg.color };
  if (bg.kind === 'gradient' && bg.gradient.stops.length >= 2) base.backgroundImage = gradientCss(bg.gradient);
  let image: Record<string, string> | null = null;
  let overlay: string | null = null;
  if (bg.kind === 'image' && bg.image.asset) {
    const i = bg.image;
    image = {
      backgroundImage: `url("${imageUrl(i.asset!)}")`,
      backgroundSize: i.fit === 'fill' ? 'cover' : i.fit === 'fit' ? 'contain' : 'auto',
      backgroundRepeat: i.fit === 'tile' ? 'repeat' : 'no-repeat',
      backgroundPosition: 'center',
      filter: i.blur > 0 ? `blur(${i.blur}px)` : 'none',
      transform: i.blur > 0 ? 'scale(1.06)' : 'none'
    };
    const layers: string[] = [];
    if (i.dim > 0) layers.push(`linear-gradient(rgba(0, 0, 0, ${i.dim}), rgba(0, 0, 0, ${i.dim}))`);
    if (i.tintAmount > 0) {
      const t = withAlpha(toHex6(i.tint), i.tintAmount);
      layers.push(`linear-gradient(${t}, ${t})`);
    }
    overlay = layers.length ? layers.join(', ') : null;
  }
  return { base, image, overlay, pattern: patternCss(bg.pattern) };
}

// ---------------------------------------------------------------- reading (tolerant: fills gaps, drops bad values)

const clamp = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
const pick = <T extends string>(v: unknown, options: readonly T[], d: T): T => (options.includes(v as T) ? (v as T) : d);
const str = (v: unknown, max: number, d: string) => (typeof v === 'string' ? v.slice(0, max) : d);
const col = (v: unknown, d: string) => (isColor(v) ? v.trim() : d);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const IMAGE_NAME = /^[a-f0-9]{16,64}\.(png|jpe?g|gif|webp|avif|bmp)$/;

export function normalizeBackground(raw: unknown, d: CanvasBackground): CanvasBackground {
  const r = obj(raw);
  const g = obj(r.gradient);
  const i = obj(r.image);
  const p = obj(r.pattern);
  const stops = Array.isArray(g.stops)
    ? g.stops.slice(0, 8).map((s, n) => ({ color: col(obj(s).color, d.gradient.stops[0]?.color ?? '#000000'), at: clamp(obj(s).at, 0, 100, n * 100) }))
    : d.gradient.stops;
  return {
    kind: pick(r.kind, ['solid', 'gradient', 'image'] as const, d.kind),
    color: col(r.color, d.color),
    gradient: { type: pick(g.type, ['linear', 'radial'] as const, d.gradient.type), angle: clamp(g.angle, 0, 360, d.gradient.angle), stops: stops.length >= 2 ? stops : d.gradient.stops },
    image: {
      asset: typeof i.asset === 'string' && IMAGE_NAME.test(i.asset) ? i.asset : null,
      fit: pick(i.fit, ['fill', 'fit', 'tile'] as const, d.image.fit),
      blur: clamp(i.blur, 0, 40, d.image.blur),
      dim: clamp(i.dim, 0, 0.9, d.image.dim),
      tint: col(i.tint, d.image.tint),
      tintAmount: clamp(i.tintAmount, 0, 0.9, d.image.tintAmount)
    },
    pattern: { kind: pick(p.kind, ['none', 'dots', 'grid', 'lines'] as const, d.pattern.kind), color: col(p.color, d.pattern.color), opacity: clamp(p.opacity, 0, 1, d.pattern.opacity) }
  };
}

/** Any theme-ish JSON → a complete, safe theme (missing or bad values come from `base`). */
export function normalizeTheme(raw: unknown, base: Theme = builtInThemes()[0]!): Theme {
  const r = obj(raw);
  const colorsIn = obj(r.colors);
  const colors = { ...base.colors };
  for (const k of Object.keys(colors) as (keyof ThemeColors)[]) colors[k] = col(colorsIn[k], base.colors[k]);
  const card = obj(r.card);
  const fonts = obj(r.fonts);
  const notes = obj(r.noteColors);
  const inks = obj(r.inkColors);
  const covers = obj(r.typeCovers);
  const noteColors = { ...base.noteColors };
  const inkColors = { ...base.inkColors };
  for (const k of CARD_COLORS) {
    noteColors[k] = col(notes[k], base.noteColors[k]);
    inkColors[k] = col(inks[k], base.inkColors[k]);
  }
  const typeCovers = { ...base.typeCovers };
  for (const k of COVER_CATEGORIES) {
    const v = covers[k];
    if (Array.isArray(v) && isColor(v[0]) && isColor(v[1])) typeCovers[k] = [v[0], v[1]];
  }
  const palette = Array.isArray(r.palette) ? [...new Set(r.palette.filter((k): k is CardColor => (CARD_COLORS as readonly string[]).includes(k as string)))] : base.palette;
  return {
    format: 'mosaic-theme',
    schemaVersion: THEME_SCHEMA_VERSION,
    id: typeof r.id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(r.id) ? r.id : base.id,
    name: str(r.name, 80, base.name).trim() || base.name,
    author: str(r.author, 80, ''),
    description: str(r.description, 300, ''),
    version: str(r.version, 20, '1.0'),
    createdAt: str(r.createdAt, 40, base.createdAt),
    mode: pick(r.mode, ['dark', 'light'] as const, base.mode),
    colors,
    canvas: normalizeBackground(r.canvas, base.canvas),
    card: {
      radius: clamp(card.radius, 0, 28, base.card.radius),
      shadow: pick(card.shadow, ['none', 'soft', 'medium', 'strong', 'glow'] as const, base.card.shadow),
      borderWidth: clamp(card.borderWidth, 0, 4, base.card.borderWidth),
      opacity: clamp(card.opacity, 0.2, 1, base.card.opacity),
      blur: clamp(card.blur, 0, 30, base.card.blur),
      padding: clamp(card.padding, 0.5, 2, base.card.padding)
    },
    fonts: {
      ui: typeof fonts.ui === 'string' ? cleanFontName(fonts.ui) : base.fonts.ui,
      note: typeof fonts.note === 'string' ? cleanFontName(fonts.note) : base.fonts.note,
      uiScale: clamp(fonts.uiScale, 0.8, 1.4, base.fonts.uiScale),
      noteScale: clamp(fonts.noteScale, 0.8, 1.6, base.fonts.noteScale)
    },
    noteColors,
    inkColors,
    palette: palette.length ? palette : base.palette,
    typeCovers
  };
}

/** Image names a theme uses (inside its file). */
export function themeImages(t: Theme): string[] {
  return t.canvas.kind === 'image' && t.canvas.image.asset ? [t.canvas.image.asset] : [];
}

// ---------------------------------------------------------------- built-in themes

const DARK_COVERS: Record<FileCategory, [string, string]> = {
  video: ['#ff6a5c', '#b3194f'], audio: ['#a774ff', '#4f36c9'], image: ['#2ec5a5', '#17708f'], blend: ['#ffa04a', '#d4541f'],
  model3d: ['#ffc15a', '#b5661a'], pdf: ['#ff6161', '#9c1428'], doc: ['#5a95ff', '#2441ad'], sheet: ['#3fcb82', '#147245'],
  slides: ['#ff9147', '#c8441a'], code: ['#41506a', '#191f2b'], archive: ['#cfa970', '#775428'], exe: ['#7484ff', '#363b9e'],
  font: ['#9c978c', '#4a4740'], project: ['#8a6bff', '#2a1d75'], mod: ['#5ad66b', '#1d6a36'], text: ['#848e9b', '#434b56'],
  generic: ['#626875', '#33373f']
};

const BRIGHT_INKS: Record<CardColor, string> = {
  red: '#ff7b7b', orange: '#ffad66', yellow: '#f5d76e', green: '#6fd48f', teal: '#5fd0cf', blue: '#6ea8ff', purple: '#b190ff', pink: '#ff8fcf', grey: '#9a9ba3'
};
const DEEP_INKS: Record<CardColor, string> = {
  red: '#d9483b', orange: '#d9701c', yellow: '#b38f00', green: '#2f9e57', teal: '#13918d', blue: '#2f6fd6', purple: '#7b51d1', pink: '#cc3f8b', grey: '#6f6f76'
};

const ALL: CardColor[] = [...CARD_COLORS];

function solid(color: string, pattern: CanvasBackground['pattern']): CanvasBackground {
  return {
    kind: 'solid',
    color,
    gradient: { type: 'linear', angle: 160, stops: [{ color, at: 0 }, { color, at: 100 }] },
    image: { asset: null, fit: 'fill', blur: 0, dim: 0, tint: '#000000', tintAmount: 0 },
    pattern
  };
}

function gradient(color: string, type: 'linear' | 'radial', angle: number, stops: [string, number][], pattern: CanvasBackground['pattern']): CanvasBackground {
  return { ...solid(color, pattern), kind: 'gradient', gradient: { type, angle, stops: stops.map(([c, at]) => ({ color: c, at })) } };
}

const BASE_CREATED = '2026-12-01T00:00:00.000Z';

const mosaicDark: Theme = {
  format: 'mosaic-theme',
  schemaVersion: THEME_SCHEMA_VERSION,
  id: 'mosaic-dark',
  name: 'Mosaic Dark',
  author: 'Mosaic',
  description: 'The standard look: calm dark greys with a soft blue accent.',
  version: '1.0',
  createdAt: BASE_CREATED,
  mode: 'dark',
  colors: {
    bg: '#16171b', toolbar: '#202127', panel: '#202127', panel2: '#26272e', border: '#2f3038', borderStrong: '#3b3d47',
    text: '#e9e9ee', text2: '#9b9daa', text3: '#6d6f7c', accent: '#7c8cff', selection: '#7c8cff', danger: '#ff6b6b',
    success: '#57d38c', canvas: '#1b1c21', line: '#b9bac4', card: '#2a2b33', cardText: '#ececf1', cardBorder: '#ffffff0f',
    column: '#222329'
  },
  canvas: solid('#1b1c21', { kind: 'dots', color: '#ffffff', opacity: 0.07 }),
  card: { radius: 8, shadow: 'soft', borderWidth: 1, opacity: 1, blur: 0, padding: 1 },
  fonts: { ui: 'Segoe UI Variable Text', note: 'Segoe UI Variable Text', uiScale: 1, noteScale: 1 },
  noteColors: {
    red: '#4a2a2e', orange: '#4a3423', yellow: '#4a4223', green: '#263f2e', teal: '#213f40', blue: '#243650', purple: '#352b4f', pink: '#4a2741', grey: '#34353c'
  },
  inkColors: BRIGHT_INKS,
  palette: ALL,
  typeCovers: DARK_COVERS
};

type Patch = { [K in keyof Theme]?: Theme[K] extends object ? Partial<Theme[K]> : Theme[K] };

function variant(base: Theme, p: Patch & { id: string; name: string; description: string }): Theme {
  return {
    ...base,
    ...p,
    colors: { ...base.colors, ...p.colors },
    canvas: (p.canvas as CanvasBackground | undefined) ?? base.canvas,
    card: { ...base.card, ...p.card },
    fonts: { ...base.fonts, ...p.fonts },
    noteColors: { ...base.noteColors, ...p.noteColors },
    inkColors: { ...base.inkColors, ...p.inkColors },
    palette: (p.palette as CardColor[] | undefined) ?? base.palette,
    typeCovers: { ...base.typeCovers, ...p.typeCovers }
  } as Theme;
}

const paper = variant(mosaicDark, {
  id: 'paper',
  name: 'Paper',
  description: 'Warm off-white, like a notebook. Easy on the eyes in daylight.',
  mode: 'light',
  colors: {
    bg: '#efebe2', toolbar: '#fbf8f2', panel: '#fbf8f2', panel2: '#efeadf', border: '#e2dbcc', borderStrong: '#cfc6b3',
    text: '#2b2a27', text2: '#625e55', text3: '#8f897d', accent: '#b8502a', selection: '#d06a3e', danger: '#c63a2e',
    success: '#2f8a4f', canvas: '#f5f1e8', line: '#6b665c', card: '#ffffff', cardText: '#2b2a27', cardBorder: '#0000001a',
    column: '#ebe5d8'
  },
  canvas: solid('#f5f1e8', { kind: 'dots', color: '#5a4a2a', opacity: 0.16 }),
  card: { shadow: 'soft', borderWidth: 1 },
  fonts: { note: 'Georgia' },
  noteColors: {
    red: '#f7d8d3', orange: '#f9e1c9', yellow: '#f7edc2', green: '#d8ecd4', teal: '#d0ebe8', blue: '#d6e3f4', purple: '#e3daf2', pink: '#f4d7e5', grey: '#e6e3dc'
  },
  inkColors: DEEP_INKS
});

const daylight = variant(paper, {
  id: 'daylight',
  name: 'Daylight',
  description: 'Clean, cool and bright with a blue accent.',
  colors: {
    bg: '#e9edf3', toolbar: '#ffffff', panel: '#ffffff', panel2: '#eef1f6', border: '#dde2ea', borderStrong: '#c5cdd9',
    text: '#1d2330', text2: '#525b6b', text3: '#858d9b', accent: '#3459e6', selection: '#3a63f3', danger: '#d23b3b',
    success: '#21915a', canvas: '#f3f5f9', line: '#5b6474', card: '#ffffff', cardText: '#1d2330', cardBorder: '#00000014',
    column: '#e8ecf3'
  },
  canvas: solid('#f3f5f9', { kind: 'grid', color: '#1d2330', opacity: 0.05 }),
  card: { radius: 10, shadow: 'medium', borderWidth: 1 },
  fonts: { note: 'Segoe UI Variable Text' },
  noteColors: {
    red: '#fde0de', orange: '#fde6cf', yellow: '#fbf1c4', green: '#d9f1de', teal: '#d3f0ee', blue: '#dbe7fb', purple: '#e8defb', pink: '#fadbea', grey: '#e9ebef'
  }
});

const midnight = variant(mosaicDark, {
  id: 'midnight',
  name: 'Midnight',
  description: 'Deep navy blues with a bright cyan accent.',
  colors: {
    bg: '#0b1016', toolbar: '#121922', panel: '#121922', panel2: '#19222e', border: '#212b38', borderStrong: '#2d3a4b',
    text: '#e6edf3', text2: '#8f9cad', text3: '#5f6c7c', accent: '#45c1ff', selection: '#45c1ff', danger: '#ff6b6b',
    success: '#4ad79a', canvas: '#0e141c', line: '#9fb3c8', card: '#172130', cardText: '#e6edf3', cardBorder: '#ffffff12',
    column: '#121b27'
  },
  canvas: gradient('#0e141c', 'radial', 0, [['#15233a', 0], ['#0e141c', 60], ['#0a0f15', 100]], { kind: 'dots', color: '#9fd6ff', opacity: 0.08 }),
  card: { radius: 10, shadow: 'medium' },
  noteColors: {
    red: '#3d2129', orange: '#3d2c1f', yellow: '#3b3720', green: '#1d3a2c', teal: '#173a3d', blue: '#1b3152', purple: '#2c2550', pink: '#3d2040', grey: '#232c38'
  }
});

const graphite = variant(mosaicDark, {
  id: 'graphite',
  name: 'Graphite',
  description: 'Neutral charcoal with a warm orange accent and square-ish cards.',
  colors: {
    bg: '#141414', toolbar: '#1c1c1c', panel: '#1c1c1c', panel2: '#252525', border: '#2c2c2c', borderStrong: '#3a3a3a',
    text: '#ededed', text2: '#a3a3a3', text3: '#707070', accent: '#ff9f43', selection: '#ff9f43', danger: '#ff6464',
    success: '#5ccf86', canvas: '#181818', line: '#bdbdbd', card: '#242424', cardText: '#eeeeee', cardBorder: '#ffffff14',
    column: '#1f1f1f'
  },
  canvas: solid('#181818', { kind: 'grid', color: '#ffffff', opacity: 0.04 }),
  card: { radius: 4, shadow: 'strong', borderWidth: 1 },
  noteColors: {
    red: '#45282a', orange: '#4a3220', yellow: '#46401f', green: '#253d2b', teal: '#1f3d3d', blue: '#23334a', purple: '#33294a', pink: '#45263c', grey: '#303030'
  }
});

const forest = variant(mosaicDark, {
  id: 'forest',
  name: 'Forest',
  description: 'Mossy greens and soft light, like a cabin at dusk.',
  colors: {
    bg: '#0f1512', toolbar: '#161f1a', panel: '#161f1a', panel2: '#1d2822', border: '#24322a', borderStrong: '#314237',
    text: '#e7efe9', text2: '#98ab9e', text3: '#677a6d', accent: '#8fd16a', selection: '#8fd16a', danger: '#ff7a6b',
    success: '#8fd16a', canvas: '#121a15', line: '#a9c2b0', card: '#1c2a22', cardText: '#e9f2eb', cardBorder: '#ffffff12',
    column: '#17221c'
  },
  canvas: gradient('#121a15', 'linear', 170, [['#1a2a20', 0], ['#121a15', 55], ['#0d130f', 100]], { kind: 'dots', color: '#cfe8d5', opacity: 0.07 }),
  card: { radius: 12, shadow: 'medium' },
  fonts: { note: 'Roboto Slab', noteScale: 0.95 },
  noteColors: {
    red: '#432a26', orange: '#47331f', yellow: '#423d1f', green: '#24402b', teal: '#1d3e37', blue: '#22344a', purple: '#32294a', pink: '#432638', grey: '#2a332d'
  }
});

const highContrastDark = variant(mosaicDark, {
  id: 'high-contrast-dark',
  name: 'High contrast (dark)',
  description: 'Black and white with strong borders and yellow highlights. Easiest to read.',
  colors: {
    bg: '#000000', toolbar: '#000000', panel: '#000000', panel2: '#1a1a1a', border: '#9a9a9a', borderStrong: '#ffffff',
    text: '#ffffff', text2: '#f0f0f0', text3: '#cccccc', accent: '#ffd400', selection: '#00e5ff', danger: '#ff5c5c',
    success: '#5cff9b', canvas: '#000000', line: '#ffffff', card: '#000000', cardText: '#ffffff', cardBorder: '#ffffff',
    column: '#0d0d0d'
  },
  canvas: solid('#000000', { kind: 'dots', color: '#ffffff', opacity: 0.25 }),
  card: { radius: 6, shadow: 'none', borderWidth: 2 },
  fonts: { uiScale: 1.1, noteScale: 1.1 },
  noteColors: {
    red: '#5c0000', orange: '#5c2a00', yellow: '#4d4200', green: '#00451c', teal: '#004548', blue: '#002a66', purple: '#33005c', pink: '#5c0038', grey: '#262626'
  },
  inkColors: { red: '#ff5c5c', orange: '#ff9d3c', yellow: '#ffe14d', green: '#4dff88', teal: '#3cf0ec', blue: '#5ca8ff', purple: '#c08cff', pink: '#ff6bc4', grey: '#d0d0d0' },
  typeCovers: {
    code: ['#5a6b88', '#1f2838'], text: ['#a0a8b4', '#4a525e'], generic: ['#8a8f99', '#3a3e46']
  }
});

const highContrastLight = variant(daylight, {
  id: 'high-contrast-light',
  name: 'High contrast (light)',
  description: 'White and black with strong borders and a deep blue accent. Easiest to read in daylight.',
  colors: {
    bg: '#ffffff', toolbar: '#ffffff', panel: '#ffffff', panel2: '#f0f0f0', border: '#5c5c5c', borderStrong: '#000000',
    text: '#000000', text2: '#1a1a1a', text3: '#3d3d3d', accent: '#0038c7', selection: '#d4006a', danger: '#b30000',
    success: '#006b2e', canvas: '#ffffff', line: '#000000', card: '#ffffff', cardText: '#000000', cardBorder: '#000000',
    column: '#f5f5f5'
  },
  canvas: solid('#ffffff', { kind: 'dots', color: '#000000', opacity: 0.3 }),
  card: { radius: 6, shadow: 'none', borderWidth: 2 },
  fonts: { uiScale: 1.1, noteScale: 1.1 },
  noteColors: {
    red: '#ffd6d6', orange: '#ffe2c2', yellow: '#fff3a8', green: '#cdf5d8', teal: '#c6f2f0', blue: '#d3e3ff', purple: '#e6d6ff', pink: '#ffd6ec', grey: '#e6e6e6'
  },
  inkColors: { red: '#b30000', orange: '#a84b00', yellow: '#7a6400', green: '#006b2e', teal: '#006a6a', blue: '#0038c7', purple: '#5a1fb3', pink: '#a3005a', grey: '#3d3d3d' }
});

const synthwave = variant(mosaicDark, {
  id: 'synthwave',
  name: 'Synthwave',
  description: 'Bold: a neon purple sunset with glowing see-through cards.',
  colors: {
    bg: '#12081f', toolbar: '#1a0d2e', panel: '#1a0d2e', panel2: '#251442', border: '#341d5a', borderStrong: '#4d2c82',
    text: '#fbeaff', text2: '#c8acdf', text3: '#9077aa', accent: '#ff4fd8', selection: '#2de2ff', danger: '#ff5e7a',
    success: '#4dffb8', canvas: '#1c0b33', line: '#ff9ef0', card: '#2a1347', cardText: '#fdf0ff', cardBorder: '#ff4fd840',
    column: '#21103a'
  },
  canvas: gradient('#1c0b33', 'linear', 180, [['#2b0d52', 0], ['#1c0b33', 45], ['#4a0f46', 85], ['#6b1440', 100]], { kind: 'grid', color: '#ff4fd8', opacity: 0.12 }),
  card: { radius: 12, shadow: 'glow', borderWidth: 1, opacity: 0.86, blur: 8 },
  noteColors: {
    red: '#521a3a', orange: '#55281f', yellow: '#4a3e1a', green: '#173f3a', teal: '#123f52', blue: '#1c2a66', purple: '#3b1a6b', pink: '#5e1858', grey: '#2f2440'
  },
  inkColors: { red: '#ff5e7a', orange: '#ffa94d', yellow: '#ffe45c', green: '#4dffb8', teal: '#2de2ff', blue: '#6b8cff', purple: '#b77bff', pink: '#ff4fd8', grey: '#b8a6cc' }
});

const blueprint = variant(mosaicDark, {
  id: 'blueprint',
  name: 'Blueprint',
  description: 'Bold: white lines on engineering blue, with typewriter-style notes.',
  colors: {
    bg: '#082d5c', toolbar: '#0a3368', panel: '#0a3368', panel2: '#0e3f7d', border: '#2a5a96', borderStrong: '#5b85bd',
    text: '#f2f7ff', text2: '#b9cde8', text3: '#86a3c9', accent: '#ffd23f', selection: '#ffd23f', danger: '#ff8a7a',
    success: '#7cf0b0', canvas: '#0b3a75', line: '#ffffff', card: '#0d4384', cardText: '#f4f8ff', cardBorder: '#ffffff59',
    column: '#0b3c78'
  },
  canvas: solid('#0b3a75', { kind: 'grid', color: '#ffffff', opacity: 0.13 }),
  card: { radius: 2, shadow: 'none', borderWidth: 1 },
  fonts: { note: 'Special Elite' },
  noteColors: {
    red: '#5a2a4e', orange: '#5a3a30', yellow: '#4d4a2a', green: '#174d4d', teal: '#0f4f66', blue: '#123f8a', purple: '#2e2f80', pink: '#542a6a', grey: '#1f4473'
  },
  inkColors: { red: '#ff8a7a', orange: '#ffb86b', yellow: '#ffd23f', green: '#7cf0b0', teal: '#6be6ff', blue: '#a8ccff', purple: '#c7a8ff', pink: '#ff9ed8', grey: '#d6e2f2' }
});

const sunset = variant(daylight, {
  id: 'sunset',
  name: 'Sunset',
  description: 'Bold: a warm peach-to-lilac sky with frosted glass cards and a playful font.',
  colors: {
    bg: '#fbe7dd', toolbar: '#fff7f2', panel: '#fff7f2', panel2: '#fbe9df', border: '#f0d3c4', borderStrong: '#e2b6a1',
    text: '#3a2230', text2: '#7a5466', text3: '#a7849a', accent: '#d63c6f', selection: '#e2477a', danger: '#c62f2f',
    success: '#2f8a5a', canvas: '#ffd9c4', line: '#7a5466', card: '#ffffff', cardText: '#3a2230', cardBorder: '#ffffffb3',
    column: '#fff1ea'
  },
  canvas: gradient('#ffd9c4', 'linear', 155, [['#ffcf9f', 0], ['#ffb3b3', 45], ['#c9b8ff', 100]], { kind: 'none', color: '#ffffff', opacity: 0 }),
  card: { radius: 16, shadow: 'medium', borderWidth: 1, opacity: 0.72, blur: 14, padding: 1.15 },
  fonts: { note: 'Coming Soon', noteScale: 1.05 },
  noteColors: {
    red: '#ffd1d1', orange: '#ffdcbf', yellow: '#fff0b8', green: '#d5f2d8', teal: '#cdeff0', blue: '#d5e2ff', purple: '#e6d9ff', pink: '#ffd3e8', grey: '#f1e8ec'
  }
});

/** The themes that come with Mosaic (the first is the default). */
export function builtInThemes(): Theme[] {
  return [mosaicDark, midnight, graphite, forest, paper, daylight, highContrastDark, highContrastLight, synthwave, blueprint, sunset].map((t) =>
    structuredClone(t)
  );
}
