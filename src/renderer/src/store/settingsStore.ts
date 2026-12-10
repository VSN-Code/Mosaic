import { create } from 'zustand';
import { defaultSettings, type Settings } from '@shared/settings';
import { ui } from './uiStore';
import { setLanguage } from '../i18n';
import { onPhone } from '../platform';

/** German is a phone-only option: the PC app always shows English. */
const applyLanguage = (s: Settings): void => setLanguage(onPhone() ? s.language : 'en');

/** App settings as the window sees them (the main process owns the file). */
export const useSettings = create<Settings>(() => defaultSettings());
export const settings = (): Settings => useSettings.getState();

export async function loadSettings(): Promise<Settings> {
  const s = await window.mosaic.settings.get();
  useSettings.setState(s, true);
  ui().set({ snapToGrid: s.snapToGrid, gridSize: s.gridSize });
  applyLanguage(s);
  return s;
}

export async function updateSettings(patch: Partial<Settings>): Promise<Settings> {
  const s = await window.mosaic.settings.update(patch);
  useSettings.setState(s, true);
  ui().set({ snapToGrid: s.snapToGrid, gridSize: s.gridSize });
  applyLanguage(s);
  return s;
}
