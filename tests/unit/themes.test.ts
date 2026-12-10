import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  builtInThemes, canvasLayers, contrast, contrastWarnings, DEFAULT_THEME_ID, fontStack, normalizeBackground, normalizeTheme, parseColor,
  patternCss, readableOn, themeVariables, withAlpha, type Theme
} from '../../src/shared/themes';
import { CARD_COLORS } from '../../src/shared/model';

vi.mock('electron', () => ({
  app: { isPackaged: false, getPath: () => '', getAppPath: () => '' },
  dialog: { showMessageBox: async () => ({ response: 0 }) },
  shell: { trashItem: async () => undefined },
  BrowserWindow: class {}
}));

const { ThemeStore, readThemeFile } = await import('../../src/main/themeStore');
const { familiesFromRegistryName, parseRegFontList } = await import('../../src/main/systemFonts');
const { writeZip } = await import('../../src/main/zipio');
const { tmpDir } = await import('./helpers');

const PNG = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'));

describe('built-in themes', () => {
  const all = builtInThemes();

  it('ships at least 8 themes with unique ids, dark, light and high-contrast ones', () => {
    expect(all.length).toBeGreaterThanOrEqual(8);
    expect(new Set(all.map((t) => t.id)).size).toBe(all.length);
    expect(all[0]!.id).toBe(DEFAULT_THEME_ID);
    expect(all.filter((t) => t.mode === 'dark').length).toBeGreaterThanOrEqual(3);
    expect(all.filter((t) => t.mode === 'light').length).toBeGreaterThanOrEqual(2);
    expect(all.filter((t) => t.id.startsWith('high-contrast'))).toHaveLength(2);
  });

  it('are complete and survive a save/load round trip unchanged', () => {
    for (const t of all) expect(normalizeTheme(JSON.parse(JSON.stringify(t)))).toEqual(t);
  });

  it('keep text readable (no contrast warnings)', () => {
    for (const t of all) expect([t.id, contrastWarnings(t)]).toEqual([t.id, []]);
  });

  it('turn into CSS variables for every colour, card colour and file cover', () => {
    const v = themeVariables(all[0]!);
    expect(v['--bg']).toBe('#16171b');
    expect(v['--card-radius']).toBe('8px');
    for (const k of CARD_COLORS) {
      expect(v[`--c-${k}`]).toMatch(/^#/);
      expect(v[`--ink-${k}`]).toMatch(/^#/);
    }
    expect(v['--cover-video-a']).toBe('#ff6a5c');
    expect(v['--note-font']).toContain('Segoe UI');
    expect(Object.values(v).every((x) => !x.includes(';'))).toBe(true);
  });
});

describe('reading theme files safely', () => {
  it('fills in missing parts and drops values that aren’t colours or are out of range', () => {
    const t = normalizeTheme({
      format: 'mosaic-theme', id: 'x1', name: 'Odd',
      colors: { bg: 'red; background: url(http://evil)', text: '#123456', accent: 'rgba(10, 20, 30, 0.5)' },
      card: { radius: 999, opacity: -3, shadow: 'huge' },
      fonts: { ui: "Comic'; } body { display: none", noteScale: 9 },
      palette: ['red', 'nope', 'red', 'blue'],
      canvas: { kind: 'image', image: { asset: '../../secret.png', blur: 5 } }
    });
    const base = builtInThemes()[0]!;
    expect(t.colors.bg).toBe(base.colors.bg);
    expect(t.colors.text).toBe('#123456');
    expect(t.colors.accent).toBe('rgba(10, 20, 30, 0.5)');
    expect(t.card.radius).toBe(28);
    expect(t.card.opacity).toBe(0.2);
    expect(t.card.shadow).toBe(base.card.shadow);
    expect(t.fonts.ui).not.toMatch(/[;{}'"]/);
    expect(t.fonts.noteScale).toBe(1.6);
    expect(t.palette).toEqual(['red', 'blue']);
    expect(t.canvas.image.asset).toBeNull();
    expect(t.canvas.image.blur).toBe(5);
    expect(t.typeCovers.video).toEqual(base.typeCovers.video);
  });

  it('accepts a board background on its own', () => {
    const base = builtInThemes()[0]!.canvas;
    const bg = normalizeBackground({ kind: 'gradient', gradient: { type: 'radial', stops: [{ color: '#000000', at: 0 }, { color: '#ffffff', at: 100 }] } }, base);
    expect(bg.kind).toBe('gradient');
    expect(bg.gradient.type).toBe('radial');
    expect(bg.pattern).toEqual(base.pattern);
  });
});

describe('colours and contrast', () => {
  it('parses hex and rgb colours', () => {
    expect(parseColor('#fff')).toEqual({ r: 255, g: 255, b: 255, a: 1 });
    expect(parseColor('#00000080')!.a).toBeCloseTo(0.5, 2);
    expect(parseColor('rgba(255, 0, 0, 0.25)')).toEqual({ r: 255, g: 0, b: 0, a: 0.25 });
    expect(parseColor('banana')).toBeNull();
    expect(withAlpha('#336699', 0.5)).toBe('#33669980');
    expect(withAlpha('#336699', 1)).toBe('#336699');
  });

  it('measures contrast like WCAG', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 0);
    expect(contrast('#777777', '#888888')!).toBeLessThan(1.5);
    expect(readableOn('#ffd400')).toBe('#111111');
    expect(readableOn('#1d2a66')).toBe('#ffffff');
  });

  it('warns when text becomes hard to read', () => {
    const t: Theme = builtInThemes()[0]!;
    t.colors.text = '#2a2a30';
    t.noteColors.yellow = '#f0f0f0';
    const w = contrastWarnings(t).map((x) => x.what);
    expect(w).toContain('Text on panels');
    expect(w.some((x) => x.includes('yellow'))).toBe(true);
  });
});

describe('canvas backgrounds', () => {
  const base = builtInThemes()[0]!.canvas;
  it('draws colours, gradients, pictures and patterns', () => {
    expect(canvasLayers(base, (n) => n).pattern).toContain('radial-gradient');
    const grad = canvasLayers({ ...base, kind: 'gradient', gradient: { type: 'linear', angle: 90, stops: [{ color: '#111111', at: 100 }, { color: '#222222', at: 0 }] } }, (n) => n);
    expect(grad.base.backgroundImage).toBe('linear-gradient(90deg, #222222 0%, #111111 100%)');
    const pic = canvasLayers({ ...base, kind: 'image', image: { asset: 'abc.png', fit: 'tile', blur: 4, dim: 0.3, tint: '#ff0000', tintAmount: 0.2 } }, (n) => `x://${n}`);
    expect(pic.image!.backgroundImage).toBe('url("x://abc.png")');
    expect(pic.image!.backgroundRepeat).toBe('repeat');
    expect(pic.image!.filter).toBe('blur(4px)');
    expect(pic.overlay).toContain('rgba(0, 0, 0, 0.3)');
    expect(patternCss({ kind: 'grid', color: '#ffffff', opacity: 0.5 })).toContain('to right');
    expect(patternCss({ kind: 'none', color: '#ffffff', opacity: 0.5 })).toBeNull();
  });

  it('keeps font names from breaking out of CSS', () => {
    expect(fontStack('Roboto Slab')).toMatch(/^'Roboto Slab', /);
    expect(fontStack("x'; color: red")).not.toContain(';');
  });
});

describe('theme files', () => {
  it('saves, lists, exports and imports themes with their background picture', async () => {
    const dir = tmpDir('themes');
    const store = new ThemeStore(join(dir, 'themes'), join(dir, 'cache'));
    const pic = await store.addImage(PNG, 'png');
    const t = builtInThemes()[1]!;
    t.name = 'My night';
    t.canvas = { ...t.canvas, kind: 'image', image: { ...t.canvas.image, asset: pic } };
    const saved = await store.save(t);
    expect(saved.builtIn).toBe(false);
    expect(saved.theme.id).not.toBe('midnight');
    expect(existsSync(join(dir, 'themes', 'My night.mosaictheme'))).toBe(true);

    // saving again with the same id replaces the file instead of making another
    await store.save({ ...saved.theme, card: { ...saved.theme.card, radius: 3 } });
    const list = await store.list();
    expect(list.filter((s) => !s.builtIn)).toHaveLength(1);
    expect(list.find((s) => s.theme.id === saved.theme.id)!.theme.card.radius).toBe(3);

    // share it and add it on "another PC" (fresh folders, no picture cache)
    const shared = join(dir, 'Shared.mosaictheme');
    await store.exportTo(saved.theme.id, shared);
    const other = new ThemeStore(join(dir, 'other'), join(dir, 'other-cache'));
    const added = await other.importFile(shared);
    expect(added.theme.name).toBe('My night');
    expect(existsSync(join(dir, 'other-cache', pic))).toBe(true);
    const again = await other.importFile(shared);
    expect(again.theme.id).not.toBe(added.theme.id);
  });

  it('refuses files that aren’t themes, and themes from a newer Mosaic', async () => {
    const dir = tmpDir('themes');
    const junk = join(dir, 'junk.mosaictheme');
    writeFileSync(junk, 'nope');
    await expect(readThemeFile(junk, null)).rejects.toThrow(/isn’t a Mosaic theme/);
    const newer = join(dir, 'newer.mosaictheme');
    await writeZip(newer, [{ name: 'theme.json', data: new TextEncoder().encode(JSON.stringify({ format: 'mosaic-theme', schemaVersion: 99, id: 'x', name: 'x' })) }]);
    await expect(readThemeFile(newer, null)).rejects.toThrow(/newer version/);
  });
});

describe('installed fonts', () => {
  it('turns registry font names into family names', () => {
    expect(familiesFromRegistryName('Segoe UI Bold Italic (TrueType)')).toEqual(['Segoe UI']);
    expect(familiesFromRegistryName('Cambria & Cambria Math (TrueType)')).toEqual(['Cambria', 'Cambria Math']);
    expect(familiesFromRegistryName('Bahnschrift (TrueType)')).toEqual(['Bahnschrift']);
    const out = [
      'HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Fonts',
      '    Arial (TrueType)    REG_SZ    arial.ttf',
      '    Arial Bold (TrueType)    REG_SZ    arialbd.ttf',
      '    Georgia Italic (TrueType)    REG_SZ    georgiai.ttf',
      ''
    ].join('\r\n');
    expect(parseRegFontList(out)).toEqual(['Arial', 'Georgia']);
  });
});
