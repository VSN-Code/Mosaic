/**
 * User themes: `.mosaictheme` zip files (theme.json + images/) in data/themes. Built-in themes live in code.
 * Pictures of every theme are unpacked into a cache folder (named by their content hash) and served to the window
 * through the mosaic-theme: protocol; the cache can be deleted at any time and is filled again from the files.
 */
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { newId } from '@shared/ids';
import { fileSafeName } from '@shared/presets';
import { builtInThemes, normalizeTheme, THEME_EXT, THEME_SCHEMA_VERSION, themeImages, type Theme, type ThemeSummary } from '@shared/themes';
import { saveAssetBuffer } from './assets';
import { freeName } from './fileOps';
import { exists } from './fsutil';
import { createLogger } from './logger';
import { bytesOf, readZip, textOf, writeZip } from './zipio';

const log = createLogger('themes');

export const MAX_THEME_BYTES = 120 * 1024 * 1024;
export const THEME_IMAGE_NAME = /^[a-f0-9]{16,64}\.(png|jpg|jpeg|gif|webp|avif|bmp)$/;
export const THEME_IMAGE_EXTS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp'];

/** Reads a theme file; its pictures go into `imageDir` (skipped when already there). */
export async function readThemeFile(file: string, imageDir: string | null): Promise<Theme> {
  const st = await fs.stat(file);
  if (st.size > MAX_THEME_BYTES) throw new Error('That theme is too big to open (over 120 MB).');
  let parts: Map<string, Uint8Array>;
  try {
    parts = await readZip(file, {
      maxMemory: MAX_THEME_BYTES * 2,
      maxEntries: 200,
      route: (name) => {
        if (name === 'theme.json') return 'memory';
        if (imageDir && name.startsWith('images/') && THEME_IMAGE_NAME.test(name.slice(7))) return 'memory';
        return null;
      }
    });
  } catch (err) {
    throw new Error(`That isn’t a Mosaic theme file (${String((err as Error).message ?? err)}).`, { cause: err });
  }
  const raw = textOf(parts.get('theme.json'));
  if (!raw) throw new Error('That isn’t a Mosaic theme file.');
  let json: Record<string, unknown>;
  try {
    json = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    throw new Error('That theme file is damaged.');
  }
  if (json.format !== 'mosaic-theme') throw new Error('That isn’t a Mosaic theme file.');
  if (typeof json.schemaVersion === 'number' && json.schemaVersion > THEME_SCHEMA_VERSION) {
    throw new Error('That theme was made by a newer version of Mosaic. Update Mosaic to use it.');
  }
  const theme = normalizeTheme(json);
  if (imageDir) {
    for (const [name, bytes] of parts) {
      if (!name.startsWith('images/')) continue;
      const img = name.slice(7);
      if (await exists(join(imageDir, img))) continue;
      const ext = img.slice(img.lastIndexOf('.') + 1);
      const stored = await saveAssetBuffer(imageDir, bytes, ext);
      // pictures are named by their content; a file whose name doesn't match its content gets repointed
      if (stored !== img && theme.canvas.image.asset === img) theme.canvas.image.asset = stored;
    }
  }
  return theme;
}

export async function writeThemeFile(dest: string, theme: Theme, imageDir: string): Promise<void> {
  const images: { name: string; data: Uint8Array; store: boolean }[] = [];
  for (const img of themeImages(theme)) {
    const file = join(imageDir, img);
    if (!(await exists(file))) throw new Error('A picture this theme uses is missing. Choose the picture again.');
    images.push({ name: `images/${img}`, data: await fs.readFile(file), store: true });
  }
  await writeZip(dest, [{ name: 'theme.json', data: bytesOf(theme) }, ...images]);
}

export class ThemeStore {
  private cache = new Map<string, { stamp: string; theme: Theme }>();

  constructor(
    private readonly dir: string,
    readonly imageDir: string
  ) {}

  private async files(): Promise<string[]> {
    await fs.mkdir(this.dir, { recursive: true });
    return (await fs.readdir(this.dir)).filter((f) => f.toLowerCase().endsWith(THEME_EXT)).sort();
  }

  async list(): Promise<ThemeSummary[]> {
    const out: ThemeSummary[] = builtInThemes().map((theme) => ({ theme, builtIn: true, file: null }));
    const seen = new Set(out.map((s) => s.theme.id));
    for (const f of await this.files()) {
      const file = join(this.dir, f);
      try {
        const st = await fs.stat(file);
        const stamp = `${st.size}:${st.mtimeMs}`;
        let theme = this.cache.get(f)?.stamp === stamp ? this.cache.get(f)!.theme : null;
        if (!theme || !(await this.imagesPresent(theme))) {
          theme = await readThemeFile(file, this.imageDir);
          this.cache.set(f, { stamp, theme });
        }
        if (seen.has(theme.id)) continue;
        seen.add(theme.id);
        out.push({ theme: structuredClone(theme), builtIn: false, file: f });
      } catch (err) {
        log.warn('skipping unreadable theme', f, err);
      }
    }
    return out;
  }

  private async imagesPresent(t: Theme): Promise<boolean> {
    for (const img of themeImages(t)) if (!(await exists(join(this.imageDir, img)))) return false;
    return true;
  }

  async get(id: string): Promise<ThemeSummary | null> {
    return (await this.list()).find((s) => s.theme.id === id) ?? null;
  }

  /** Saves a user theme: replaces the file of the same id, or makes a new file. Built-in ids get a new id. */
  async save(input: Theme): Promise<ThemeSummary> {
    const all = await this.list();
    const existing = all.find((s) => s.theme.id === input.id);
    const theme = normalizeTheme({ ...input, id: !existing || existing.builtIn ? newId() : input.id });
    if (existing && !existing.builtIn && existing.file) {
      const dest = join(this.dir, existing.file);
      await writeThemeFile(dest, theme, this.imageDir);
      this.cache.delete(existing.file);
      log.info('saved theme', theme.name);
      return { theme, builtIn: false, file: existing.file };
    }
    const dest = await freeName(this.dir, `${fileSafeName(theme.name, 'Theme')}${THEME_EXT}`);
    await writeThemeFile(dest, theme, this.imageDir);
    log.info('created theme', theme.name);
    return { theme, builtIn: false, file: dest.slice(this.dir.length + 1) };
  }

  /** Copies a theme file in; a theme whose id is already used gets a new id. */
  async importFile(path: string): Promise<ThemeSummary> {
    const theme = await readThemeFile(path, this.imageDir);
    const ids = new Set((await this.list()).map((s) => s.theme.id));
    const t = ids.has(theme.id) ? { ...theme, id: newId() } : theme;
    const dest = await freeName(this.dir, `${fileSafeName(t.name, 'Theme')}${THEME_EXT}`);
    await writeThemeFile(dest, t, this.imageDir);
    log.info('imported theme', t.name, path);
    return { theme: t, builtIn: false, file: dest.slice(this.dir.length + 1) };
  }

  async exportTo(id: string, dest: string): Promise<void> {
    const s = await this.get(id);
    if (!s) throw new Error('That theme doesn’t exist any more.');
    await writeThemeFile(dest, s.theme, this.imageDir);
  }

  /** Full path of a user theme's file (null for built-ins). */
  async fileOf(id: string): Promise<string | null> {
    const s = await this.get(id);
    return s?.file ? join(this.dir, s.file) : null;
  }

  forget(file: string): void {
    this.cache.delete(file);
  }

  /** Stores a picture for a theme being edited; returns its name. */
  async addImage(bytes: Uint8Array, ext: string): Promise<string> {
    const e = ext.toLowerCase().replace(/^\./, '');
    if (!THEME_IMAGE_EXTS.includes(e)) throw new Error('Choose a PNG, JPEG, GIF, WebP, AVIF or BMP picture.');
    return saveAssetBuffer(this.imageDir, bytes, e);
  }
}
