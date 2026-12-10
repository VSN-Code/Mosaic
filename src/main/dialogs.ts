/**
 * Save/open file pickers. Automated tests of the unpackaged app can answer them through environment
 * variables (MOSAIC_E2E_SAVE_DIR / MOSAIC_E2E_OPEN_FILE); a packaged app always shows the real dialog.
 */
import { app, BrowserWindow, dialog } from 'electron';
import { join } from 'node:path';

export interface Filter {
  name: string;
  extensions: string[];
}

const scripted = (name: string): string | undefined => (!app.isPackaged ? process.env[name] : undefined);

export async function pickSavePath(win: BrowserWindow | null, defaultName: string, filters: Filter[]): Promise<string | null> {
  const dir = scripted('MOSAIC_E2E_SAVE_DIR');
  if (dir) return join(dir, defaultName);
  const opts: Electron.SaveDialogOptions = { defaultPath: defaultName, filters: [...filters, { name: 'All files', extensions: ['*'] }] };
  const res = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
  return res.canceled || !res.filePath ? null : res.filePath;
}

export async function pickOpenPath(win: BrowserWindow | null, title: string, filters: Filter[]): Promise<string | null> {
  const file = scripted('MOSAIC_E2E_OPEN_FILE');
  if (file) return file;
  const opts: Electron.OpenDialogOptions = { title, properties: ['openFile'], filters: [...filters, { name: 'All files', extensions: ['*'] }] };
  const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
  return res.canceled ? null : res.filePaths[0] ?? null;
}

/** A folder picker (tests answer it with MOSAIC_E2E_PICK_FOLDER). */
export async function pickFolder(win: BrowserWindow | null, title: string): Promise<string | null> {
  const dir = scripted('MOSAIC_E2E_PICK_FOLDER');
  if (dir) return dir;
  const opts: Electron.OpenDialogOptions = { title, properties: ['openDirectory', 'createDirectory', 'dontAddToRecent'] };
  const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
  return res.canceled ? null : res.filePaths[0] ?? null;
}
