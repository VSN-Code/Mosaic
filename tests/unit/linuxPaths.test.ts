import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setPosixPaths, isAbsolutePath } from '../../src/shared/osPath';
import { baseName, dirName, normPath, parsePastedPaths, resolveAlias, toAlias } from '../../src/shared/pathRoots';
import { planScaffold, scaffoldFromText, scaffoldToText } from '../../src/shared/presets';
import { buildExclusions, excludedAnywhere, folderKey, isInside } from '../../src/shared/search';
import type { PathRoot } from '../../src/shared/settings';

// Linux paths: forward slashes, case matters, "/" is the root.
describe('Linux paths', () => {
  beforeEach(() => setPosixPaths(true));
  afterEach(() => setPosixPaths(false));

  const roots: PathRoot[] = [{ name: 'CREATIVE', path: '/home/sam/Creative' }];

  it('recognises full paths', () => {
    expect(isAbsolutePath('/home/sam/a.txt')).toBe(true);
    expect(isAbsolutePath('D:\\Projects')).toBe(false);
    expect(isAbsolutePath('notes/a.txt')).toBe(false);
  });

  it('splits and joins paths', () => {
    expect(normPath('/home/sam/Creative/')).toBe('/home/sam/Creative');
    expect(normPath('/')).toBe('/');
    expect(baseName('/home/sam/a.txt')).toBe('a.txt');
    expect(dirName('/home/sam/a.txt')).toBe('/home/sam');
    expect(dirName('/home')).toBe('/');
  });

  it('uses path roots, also for boards made on Windows', () => {
    expect(toAlias('/home/sam/Creative/Blender/scene.blend', roots)).toBe('{CREATIVE}/Blender/scene.blend');
    expect(toAlias('/home/sam/creative/x', roots)).toBe('/home/sam/creative/x'); // case matters
    expect(resolveAlias('{CREATIVE}/Blender/scene.blend', roots)).toBe('/home/sam/Creative/Blender/scene.blend');
    expect(resolveAlias('{CREATIVE}\\Blender\\scene.blend', roots)).toBe('/home/sam/Creative/Blender/scene.blend');
  });

  it('reads pasted paths', () => {
    expect(parsePastedPaths('/home/sam/a.txt\n"/home/sam/b c.png"')).toEqual(['/home/sam/a.txt', '/home/sam/b c.png']);
    expect(parsePastedPaths('just some text')).toEqual([]);
  });

  it('plans preset folders', () => {
    const plan = planScaffold(
      [
        { path: '{CREATIVE}\\Videos\\{{name}}', kind: 'folder' },
        { path: 'notes/readme.md', kind: 'file', content: 'Hi {{name}}' },
        { path: '/tmp/abs', kind: 'folder' }
      ],
      { name: 'Trip' },
      roots,
      '/home/sam/Base/'
    );
    expect(plan.problems).toEqual([]);
    expect(plan.items.map((i) => i.path)).toEqual(['/home/sam/Creative/Videos/Trip', '/home/sam/Base/notes/readme.md', '/tmp/abs']);
    expect(plan.items[1]!.content).toBe('Hi Trip');
    const text = scaffoldToText([{ path: '{CREATIVE}/Videos', kind: 'folder' }, { path: 'a.md', kind: 'file', content: '' }]);
    expect(text).toBe('{CREATIVE}/Videos/\na.md');
    expect(scaffoldFromText(text).map((e) => e.kind)).toEqual(['folder', 'file']);
  });

  it('compares folders with case', () => {
    expect(folderKey('/home/Sam')).toBe('/home/Sam/');
    expect(isInside('/home/Sam/x', '/home/Sam')).toBe(true);
    expect(isInside('/home/sam/x', '/home/Sam')).toBe(false);
    const ex = buildExclusions(['node_modules', '/home/sam/private']);
    expect(excludedAnywhere('/home/sam/private/a.txt', ex, false)).toBe(true);
    expect(excludedAnywhere('/home/sam/code/node_modules/x.js', ex, false)).toBe(true);
    expect(excludedAnywhere('/home/sam/code/x.js', ex, false)).toBe(false);
  });
});
