import { test, expect } from '@playwright/test';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchApp } from './launch';

/**
 * Hard rule 2: nothing may appear outside the app folder.
 * We snapshot the usual places Electron/Chromium would write to, run the app, and diff.
 */
const roots = [process.env.APPDATA, process.env.LOCALAPPDATA, tmpdir(), homedir()].filter(
  (p): p is string => !!p && existsSync(p)
);
const suspicious = /mosaic|electron|chromium|crashpad/i;

function listTop(dir: string): Set<string> {
  try {
    return new Set(readdirSync(dir));
  } catch {
    return new Set();
  }
}

/** Recursive listing (path -> mtime) of the specific folders Electron would use by default. */
function deepState(dir: string, out = new Map<string, number>(), depth = 0): Map<string, number> {
  if (depth > 6 || !existsSync(dir)) return out;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    try {
      out.set(p, statSync(p).mtimeMs);
      if (e.isDirectory()) deepState(p, out, depth + 1);
    } catch {
      // vanished mid-scan
    }
  }
  return out;
}

const defaultDirs = ['mosaic', 'Mosaic', 'Electron', 'electron'].flatMap((n) =>
  [process.env.APPDATA, process.env.LOCALAPPDATA].filter(Boolean).map((r) => join(r as string, n))
);

test('app opens and writes nothing outside its own folder', async () => {
  const before = new Map(roots.map((r) => [r, listTop(r)]));
  const deepBefore = new Map(defaultDirs.map((d) => [d, deepState(d)]));

  const { app, page, home } = await launchApp('portable');
  await expect(page.getByTestId('board-title')).toHaveText('Home', { timeout: 20_000 });
  // let Chromium flush caches/preferences
  await page.waitForTimeout(2500);
  await app.close();

  for (const r of roots) {
    const after = listTop(r);
    const added = [...after].filter((x) => !before.get(r)?.has(x) && suspicious.test(x));
    expect(added, `new entries in ${r}`).toEqual([]);
  }
  for (const d of defaultDirs) {
    const b = deepBefore.get(d)!;
    const a = deepState(d);
    const changed = [...a].filter(([p, m]) => b.get(p) !== m).map(([p]) => p);
    expect(changed, `changes inside ${d}`).toEqual([]);
  }

  // and Electron's data really went into the app folder
  expect(existsSync(join(home, 'electron-data'))).toBe(true);
  expect(readdirSync(join(home, 'electron-data')).length).toBeGreaterThan(0);
  expect(existsSync(join(home, 'data', 'settings.json'))).toBe(true);
  expect(existsSync(join(home, 'logs', 'mosaic.log'))).toBe(true);
  const ws = readdirSync(join(home, 'data', 'workspaces'));
  expect(ws).toEqual(['My Workspace']);
});
