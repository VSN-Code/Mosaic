import { describe, expect, it } from 'vitest';
import { aliasRoot, baseName, cardPath, dirName, extOf, matchesPattern, parsePastedPaths, resolveAlias, toAlias } from '@shared/pathRoots';

const roots = [
  { name: 'CREATIVE', path: 'D:\\Projects' },
  { name: 'BLENDER', path: 'D:/Projects/Blender/' }
];

describe('path roots', () => {
  it('uses the longest matching root, case-insensitively', () => {
    expect(toAlias('d:\\projects\\Blender\\scene.blend', roots)).toBe('{BLENDER}\\scene.blend');
    expect(toAlias('D:\\Projects\\Video\\cut.mp4', roots)).toBe('{CREATIVE}\\Video\\cut.mp4');
    expect(toAlias('D:\\Projects', roots)).toBe('{CREATIVE}');
    expect(toAlias('D:\\ProjectsX\\a.txt', roots)).toBe('D:\\ProjectsX\\a.txt');
  });
  it('resolves aliases, and reports unknown roots', () => {
    expect(resolveAlias('{CREATIVE}\\Video\\cut.mp4', roots)).toBe('D:\\Projects\\Video\\cut.mp4');
    expect(resolveAlias('{CREATIVE}', roots)).toBe('D:\\Projects');
    expect(resolveAlias('{OTHER}\\x', roots)).toBeNull();
    expect(aliasRoot('{OTHER}\\x')).toBe('OTHER');
    expect(cardPath({ alias: '{OTHER}\\x', path: 'E:\\x' }, roots)).toEqual({ path: 'E:\\x', unknownRoot: 'OTHER' });
    // the same board on another PC where CREATIVE lives on E:
    expect(cardPath({ alias: '{CREATIVE}\\a.txt', path: 'D:\\Projects\\a.txt' }, [{ name: 'CREATIVE', path: 'E:\\Work' }]).path).toBe('E:\\Work\\a.txt');
  });
  it('splits names', () => {
    expect(baseName('D:\\a\\b\\scene.BLEND')).toBe('scene.BLEND');
    expect(extOf('scene.BLEND')).toBe('blend');
    expect(extOf('.gitignore')).toBe('');
    expect(dirName('D:\\a\\b.txt')).toBe('D:\\a');
    expect(dirName('D:\\b.txt')).toBe('D:\\');
  });
  it('matches smart-folder patterns', () => {
    expect(matchesPattern('Scene.blend', '*.blend')).toBe(true);
    expect(matchesPattern('cut.mov', '*.mp4; *.mov')).toBe(true);
    expect(matchesPattern('cut.mov', '*.mp4')).toBe(false);
    expect(matchesPattern('x', '')).toBe(true);
  });
  it('recognises pasted paths', () => {
    expect(parsePastedPaths('"D:\\Projects\\a b.txt"\nD:\\x')).toEqual(['D:\\Projects\\a b.txt', 'D:\\x']);
    expect(parsePastedPaths('hello D:\\x')).toEqual([]);
    expect(parsePastedPaths('\\\\server\\share\\f.txt')).toHaveLength(1);
  });
});
