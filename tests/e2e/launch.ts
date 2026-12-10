import { _electron as electron, type ElectronApplication, type Page } from 'playwright';
import { mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const repoRoot = resolve(__dirname, '../..');

export interface Launched {
  app: ElectronApplication;
  page: Page;
  home: string;
}

/** Starts the built app with its data root inside test-output (never the real data). */
export async function launchApp(name: string, opts: { fresh?: boolean; home?: string; env?: Record<string, string> } = {}): Promise<Launched> {
  const home = opts.home ?? join(repoRoot, 'test-output', 'e2e', name);
  if (opts.fresh !== false && !opts.home) rmSync(home, { recursive: true, force: true });
  mkdirSync(home, { recursive: true });
  const app = await electron.launch({
    args: [repoRoot],
    cwd: repoRoot,
    env: { ...process.env, MOSAIC_HOME: home, MOSAIC_LOG_CONSOLE: '0', ELECTRON_RENDERER_URL: '', MOSAIC_NO_HOTKEYS: '1', MOSAIC_SKIP_WELCOME: '1', ...opts.env }
  });
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  return { app, page, home };
}
