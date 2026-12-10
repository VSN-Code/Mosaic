import { describe, expect, it } from 'vitest';
import { readdirSync, writeFileSync } from 'node:fs';
import { tmpDir } from './helpers';
import { join } from 'node:path';
import { decodeEntities, parseMeta } from '../../src/main/linkPreview';
import { ASSET_NAME, extForMime, importImageFiles, saveAssetBuffer } from '../../src/main/assets';

describe('link preview parsing', () => {
  it('prefers Open Graph tags and decodes entities', () => {
    const html = `<html><head><title>Fallback</title>
      <meta property="og:title" content="Tom &amp; Jerry&#39;s &quot;Best&quot;">
      <meta name="description" content="Plain description">
      <meta property="og:site_name" content='Cartoons'>
      <meta content="https://x.test/a.png" property="og:image">
      </head><body></body></html>`;
    expect(parseMeta(html)).toEqual({
      title: 'Tom & Jerry\'s "Best"',
      description: 'Plain description',
      siteName: 'Cartoons',
      image: 'https://x.test/a.png'
    });
  });
  it('falls back to the <title> tag', () => {
    expect(parseMeta('<title>\n  Just   a title </title>').title).toBe('Just a title');
  });
  it('decodes numeric entities', () => {
    expect(decodeEntities('&#x263A; &#8212;')).toBe('☺ —');
  });
});

describe('assets', () => {
  it('stores by content hash and only once', async () => {
    const dir = tmpDir('assets');
    const bytes = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
    const a = await saveAssetBuffer(dir, bytes, 'png');
    const b = await saveAssetBuffer(dir, bytes, '.PNG');
    expect(a).toBe(b);
    expect(ASSET_NAME.test(a)).toBe(true);
    expect(readdirSync(dir)).toEqual([a]);
    await expect(saveAssetBuffer(dir, bytes, 'exe')).rejects.toThrow();
  });
  it('imports pictures and skips everything else without touching the originals', async () => {
    const src = tmpDir('src');
    const dir = tmpDir('assets');
    writeFileSync(join(src, 'a.jpeg'), 'fake jpeg');
    writeFileSync(join(src, 'notes.txt'), 'hello');
    const res = await importImageFiles(dir, [join(src, 'a.jpeg'), join(src, 'notes.txt'), join(src, 'missing.png')]);
    expect(res[0]!.asset).toMatch(/\.jpg$/);
    expect(res[1]!.skipped).toBe('type');
    expect(res[2]!.skipped).toBe('error');
    expect(readdirSync(src).sort()).toEqual(['a.jpeg', 'notes.txt']);
  });
  it('maps mime types', () => {
    expect(extForMime('image/jpeg; charset=binary')).toBe('jpg');
    expect(extForMime('text/html')).toBeNull();
  });
});
