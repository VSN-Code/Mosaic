/** Names of the fonts installed in Windows, read from the registry (machine-wide and per-user fonts). */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createLogger } from './logger';

const run = promisify(execFile);
const log = createLogger('fonts');

const KEYS = ['HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Fonts', 'HKCU\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Fonts'];
const STYLE_WORDS = new Set([
  'regular', 'bold', 'italic', 'oblique', 'light', 'semilight', 'semibold', 'demibold', 'demi', 'black', 'heavy', 'thin',
  'medium', 'condensed', 'semicondensed', 'narrow', 'extra', 'extrabold', 'extralight', 'ultrabold', 'ultralight', 'book', 'bd', 'it'
]);

/** "Segoe UI Bold Italic (TrueType)" → ["Segoe UI"]; "Cambria & Cambria Math (TrueType)" → both. */
export function familiesFromRegistryName(name: string): string[] {
  const bare = name.replace(/\s*\([^)]*\)\s*$/, '').trim();
  const out: string[] = [];
  for (const part of bare.split(/\s+&\s+/)) {
    const words = part.trim().split(/\s+/);
    while (words.length > 1 && STYLE_WORDS.has(words[words.length - 1]!.toLowerCase())) words.pop();
    const fam = words.join(' ');
    if (fam && !fam.startsWith('@') && fam.length <= 80) out.push(fam);
  }
  return out;
}

export function parseRegFontList(stdout: string): string[] {
  const names = new Set<string>();
  for (const line of stdout.split(/\r?\n/)) {
    const m = /^\s{2,}(.+?)\s{2,}REG_\w+\s{2,}/.exec(line);
    if (m) for (const f of familiesFromRegistryName(m[1]!)) names.add(f);
  }
  return [...names].sort((a, b) => a.localeCompare(b));
}

let cached: string[] | null = null;

export async function systemFonts(): Promise<string[]> {
  if (cached) return cached;
  if (process.platform !== 'win32') return [];
  const all = new Set<string>();
  for (const key of KEYS) {
    try {
      const { stdout } = await run('reg.exe', ['query', key], { windowsHide: true, maxBuffer: 8 * 1024 * 1024 });
      for (const f of parseRegFontList(stdout)) all.add(f);
    } catch (err) {
      log.warn('could not read fonts from', key, err);
    }
  }
  cached = [...all].sort((a, b) => a.localeCompare(b));
  return cached;
}
