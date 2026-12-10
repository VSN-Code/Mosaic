/** The active theme: loading, applying to the page, following Windows light/dark, and live drafts while editing. */
import { create } from 'zustand';
import { assetUrl, themeImageUrl } from '@shared/api';
import type { BoardBackground } from '@shared/model';
import type { Settings } from '@shared/settings';
import {
  builtInThemes, canvasLayers, DEFAULT_THEME_ID, normalizeBackground, themeVariables, type CanvasBackground, type CanvasLayers,
  type Theme, type ThemeSummary
} from '@shared/themes';
import { settings, updateSettings, useSettings } from '../store/settingsStore';
import '../styles/fonts';

interface ThemeState {
  list: ThemeSummary[];
  /** The theme chosen in settings. */
  active: Theme;
  /** A theme being edited: shown instead of the active one until saved or dropped. */
  draft: Theme | null;
}

const builtIns = () => builtInThemes().map((theme): ThemeSummary => ({ theme, builtIn: true, file: null }));

export const useThemes = create<ThemeState>(() => ({ list: builtIns(), active: builtInThemes()[0]!, draft: null }));
const st = () => useThemes.getState();

/** The theme on screen right now. */
export const shownTheme = (): Theme => st().draft ?? st().active;
export const useShownTheme = (): Theme => useThemes((s) => s.draft ?? s.active);

const darkQuery = (): MediaQueryList | null => (typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null);

/** Which theme the settings ask for right now. */
export function wantedThemeId(s: Settings): string {
  if (s.followSystemTheme) return darkQuery()?.matches === false ? s.lightThemeId : s.darkThemeId;
  return s.themeId;
}

let appliedKeys: string[] = [];

/** Puts a theme's colours, fonts and sizes on the page. */
export function applyToDocument(t: Theme): void {
  const root = document.documentElement;
  const vars = themeVariables(t);
  for (const k of appliedKeys) if (!(k in vars)) root.style.removeProperty(k);
  for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
  appliedKeys = Object.keys(vars);
  root.style.colorScheme = t.mode;
  root.dataset.themeMode = t.mode;
  root.dataset.theme = t.id;
}

function show(): void {
  applyToDocument(shownTheme());
}

export function themeById(id: string): Theme | null {
  return st().list.find((s) => s.theme.id === id)?.theme ?? null;
}

/** Picks the theme the settings ask for and shows it. */
export function syncTheme(): void {
  const t = themeById(wantedThemeId(settings())) ?? themeById(DEFAULT_THEME_ID) ?? builtInThemes()[0]!;
  useThemes.setState({ active: t });
  show();
}

export async function refreshThemes(): Promise<void> {
  try {
    useThemes.setState({ list: await window.mosaic.themes.list() });
  } catch (err) {
    window.mosaic.app.log('warn', `themes: ${String(err)}`);
  }
  syncTheme();
}

let installed = false;

/** Loads the themes and keeps the page in step with settings and Windows light/dark. Call after settings load. */
export async function initThemes(): Promise<void> {
  syncTheme();
  await refreshThemes();
  if (installed) return;
  installed = true;
  useSettings.subscribe((s, prev) => {
    if (s.themeId !== prev.themeId || s.followSystemTheme !== prev.followSystemTheme || s.lightThemeId !== prev.lightThemeId || s.darkThemeId !== prev.darkThemeId) {
      syncTheme();
    }
  });
  darkQuery()?.addEventListener('change', () => {
    if (settings().followSystemTheme) syncTheme();
  });
}

/** Switches to a theme. When following Windows, it becomes the theme for the current light/dark mode. */
export async function chooseTheme(id: string): Promise<void> {
  const t = themeById(id);
  if (!t) return;
  const s = settings();
  if (s.followSystemTheme) {
    await updateSettings(darkQuery()?.matches === false ? { lightThemeId: id } : { darkThemeId: id });
  } else {
    await updateSettings({ themeId: id });
  }
  syncTheme();
}

export function setDraft(t: Theme | null): void {
  useThemes.setState({ draft: t });
  show();
}

// ---------------------------------------------------------------- canvas backgrounds

/** A board's own background, if it has one. */
export function boardBackground(bg: BoardBackground | null | undefined, theme: Theme): CanvasBackground | null {
  if (!bg || bg.kind === 'theme') return null;
  return normalizeBackground(bg, theme.canvas);
}

/** Layers for the canvas: the board's own background (pictures from the workspace) or the theme's. */
export function layersFor(bg: BoardBackground | null | undefined, theme: Theme): CanvasLayers {
  const own = boardBackground(bg, theme);
  return own ? canvasLayers(own, assetUrl) : canvasLayers(theme.canvas, themeImageUrl);
}
