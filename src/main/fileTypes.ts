/**
 * "Open with Mosaic" for .mosaicpreset and .mosaicboard files.
 * The installer will register these; the portable app offers a button in Settings that writes the same
 * keys for the current Windows user only (HKCU\Software\Classes) — and removes them again.
 */
import { app } from 'electron';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { promisify } from 'node:util';
import type { FileTypesStatus } from '@shared/api';
import { BOARD_PACKAGE_EXT, PRESET_EXT } from '@shared/presets';
import { THEME_EXT } from '@shared/themes';
import { createLogger } from './logger';

const run = promisify(execFile);
const log = createLogger('filetypes');
const CLASSES = 'HKCU\\Software\\Classes';

export const FILE_TYPES = [
  { ext: PRESET_EXT, progId: 'Mosaic.Preset', label: 'Mosaic preset' },
  { ext: BOARD_PACKAGE_EXT, progId: 'Mosaic.Board', label: 'Mosaic board' },
  { ext: THEME_EXT, progId: 'Mosaic.Theme', label: 'Mosaic theme' }
] as const;

/** The command Windows runs for a double-clicked file. */
export function openCommand(exe: string, appPath: string | null): string {
  return appPath ? `"${exe}" "${appPath}" "%1"` : `"${exe}" "%1"`;
}

/** Registry values to write: [key, value-name or null for the default value, data]. */
export function registryEntries(command: string, exe: string): [string, string | null, string][] {
  const out: [string, string | null, string][] = [];
  for (const t of FILE_TYPES) {
    out.push([`${CLASSES}\\${t.ext}`, null, t.progId]);
    out.push([`${CLASSES}\\${t.progId}`, null, t.label]);
    out.push([`${CLASSES}\\${t.progId}\\DefaultIcon`, null, `"${exe}",0`]);
    out.push([`${CLASSES}\\${t.progId}\\shell\\open\\command`, null, command]);
  }
  return out;
}

function currentCommand(): string {
  return openCommand(process.execPath, app.isPackaged ? null : app.getAppPath());
}

async function readDefault(key: string): Promise<string | null> {
  try {
    const { stdout } = await run('reg.exe', ['query', key, '/ve'], { windowsHide: true });
    const m = /REG_\w+\s+(.*)$/m.exec(stdout);
    return m ? m[1]!.trim() : null;
  } catch {
    return null;
  }
}

export async function fileTypesStatus(): Promise<FileTypesStatus> {
  if (process.platform !== 'win32') return { registered: false, supported: false };
  const cmd = await readDefault(`${CLASSES}\\${FILE_TYPES[0].progId}\\shell\\open\\command`);
  return { registered: cmd === currentCommand(), supported: true };
}

export async function setFileTypes(on: boolean): Promise<FileTypesStatus> {
  if (process.platform !== 'win32') return { registered: false, supported: false };
  if (on) {
    for (const [key, name, data] of registryEntries(currentCommand(), process.execPath)) {
      await run('reg.exe', ['add', key, ...(name ? ['/v', name] : ['/ve']), '/t', 'REG_SZ', '/d', data, '/f'], { windowsHide: true });
    }
    log.info('registered file types for', process.execPath);
  } else {
    for (const t of FILE_TYPES) {
      // only remove what points at Mosaic
      if ((await readDefault(`${CLASSES}\\${t.ext}`)) === t.progId) {
        await run('reg.exe', ['delete', `${CLASSES}\\${t.ext}`, '/f'], { windowsHide: true }).catch(() => undefined);
      }
      await run('reg.exe', ['delete', `${CLASSES}\\${t.progId}`, '/f'], { windowsHide: true }).catch(() => undefined);
    }
    log.info('removed file types');
  }
  return fileTypesStatus();
}

/** .mosaicpreset / .mosaicboard paths among command-line arguments (from a double-click in Explorer). */
export function filesFromArgv(argv: string[]): { path: string; kind: 'preset' | 'board' | 'theme' }[] {
  const out: { path: string; kind: 'preset' | 'board' | 'theme' }[] = [];
  for (const a of argv.slice(1)) {
    const lower = a.toLowerCase();
    const kind = lower.endsWith(PRESET_EXT) ? 'preset' : lower.endsWith(BOARD_PACKAGE_EXT) ? 'board' : lower.endsWith(THEME_EXT) ? 'theme' : null;
    if (kind && existsSync(a)) out.push({ path: a, kind });
  }
  return out;
}
