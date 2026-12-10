import { describe, expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync, zstdCompressSync } from 'node:zlib';
import { findPreview, readBlendPreview } from '../../src/main/blendPreview';
import { fileCategory, formatBytes, isTextLike } from '../../src/shared/fileTypes';
import { fakeBlend } from '../e2e/fixtures';
import { tmpDir } from './helpers';

describe('blend previews', () => {
  it('reads the preview from a plain .blend and flips it the right way up', () => {
    const p = findPreview(fakeBlend(8));
    expect(p).not.toBeNull();
    expect(p!.width).toBe(8);
    expect(p!.bgra.length).toBe(8 * 8 * 4);
    // corner pixel is orange (RGBA 240,140,40) -> BGRA 40,140,240
    expect([...p!.bgra.subarray(0, 4)]).toEqual([40, 140, 240, 255]);
  });

  it('reads gzip and zstd compressed files', async () => {
    const dir = tmpDir('blend');
    writeFileSync(join(dir, 'a.blend'), gzipSync(fakeBlend(16)));
    writeFileSync(join(dir, 'b.blend'), zstdCompressSync(fakeBlend(16)));
    expect((await readBlendPreview(join(dir, 'a.blend')))?.width).toBe(16);
    expect((await readBlendPreview(join(dir, 'b.blend')))?.width).toBe(16);
  });

  it('reads the Blender 5 block layout', () => {
    const w = 4;
    const data = Buffer.alloc(8 + w * w * 4, 200);
    data.writeInt32LE(w, 0);
    data.writeInt32LE(w, 4);
    const bhead = Buffer.alloc(32);
    bhead.write('TEST', 0, 'latin1');
    bhead.writeBigInt64LE(BigInt(data.length), 16);
    const file = Buffer.concat([Buffer.from('BLENDER17-01v0500', 'latin1'), bhead, data]);
    expect(findPreview(file)?.width).toBe(4);
  });

  it('says no for files without a preview', async () => {
    expect(findPreview(Buffer.from('BLENDER-v280ENDB'))).toBeNull();
    expect(findPreview(Buffer.from('not a blend file at all'))).toBeNull();
    const dir = tmpDir('blend2');
    writeFileSync(join(dir, 'x.blend'), 'junk');
    expect(await readBlendPreview(join(dir, 'x.blend'))).toBeNull();
  });
});

describe('file types', () => {
  it('groups extensions into families', () => {
    expect(fileCategory('MP4')).toBe('video');
    expect(fileCategory('blend')).toBe('blend');
    expect(fileCategory('prproj')).toBe('project');
    expect(fileCategory('esp')).toBe('mod');
    expect(fileCategory('weird')).toBe('generic');
    expect(isTextLike('md')).toBe(true);
    expect(isTextLike('png')).toBe(false);
  });
  it('formats sizes for people', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5 MB');
    expect(formatBytes(null)).toBe('');
  });
});
