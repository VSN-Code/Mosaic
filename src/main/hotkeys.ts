import { app, globalShortcut } from 'electron';
import { HOTKEY } from '@shared/validation';
import type { HotkeyStatus } from '@shared/api';
import { createLogger } from './logger';

const log = createLogger('hotkeys');

export interface HotkeyActions {
  quickCapture(): void;
  screenshot(): void;
}

/** A stored shortcut such as "Ctrl+Alt+Space" is already in Electron's accelerator syntax; invalid ones are off. */
export function toAccelerator(hotkey: string): string | null {
  return hotkey && HOTKEY.test(hotkey) ? hotkey : null;
}

let status: HotkeyStatus = { quickCapture: 'off', screenshot: 'off' };

/**
 * (Re)registers the system-wide shortcuts. A shortcut another program already uses is reported as
 * "taken" so Settings can say so; Mosaic keeps working without it.
 */
export function applyHotkeys(keys: { quickCapture: string; screenshot: string }, actions: HotkeyActions): HotkeyStatus {
  globalShortcut.unregisterAll();
  if (!app.isPackaged && process.env.MOSAIC_NO_HOTKEYS === '1') {
    status = { quickCapture: 'off', screenshot: 'off' };
    return status;
  }
  const one = (hotkey: string, run: () => void): HotkeyStatus['quickCapture'] => {
    const acc = toAccelerator(hotkey);
    if (!acc) return 'off';
    try {
      if (globalShortcut.register(acc, run)) return 'ok';
    } catch (err) {
      log.warn(`couldn't register ${acc}`, err);
    }
    log.warn(`shortcut ${acc} is used by another program`);
    return 'taken';
  };
  status = {
    quickCapture: one(keys.quickCapture, actions.quickCapture),
    screenshot: keys.screenshot === keys.quickCapture ? 'taken' : one(keys.screenshot, actions.screenshot)
  };
  return status;
}

export const hotkeyStatus = (): HotkeyStatus => status;
