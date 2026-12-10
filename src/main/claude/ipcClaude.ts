/** Settings → Claude: how the connector is started, and adding it to Claude Desktop. */
import { app, BrowserWindow, ipcMain } from 'electron';
import { copyFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { IPC } from '@shared/api';
import type { DesktopConfigResult } from '@shared/claudeTools';
import type { AppContext } from '../context';
import { confirm } from '../fileOps';
import { createLogger } from '../logger';
import { addToConfigs, connectorEntry, findDesktopConfigs, setupSnippets, type ServerEntry } from './desktopConfig';
import { homedir } from 'node:os';

/** ~/.config (or $XDG_CONFIG_HOME) on Linux, where Claude Desktop builds for Linux keep their settings. */
const linuxConfigHome = (): string | undefined =>
  process.platform === 'linux' ? process.env.XDG_CONFIG_HOME || join(homedir(), '.config') : undefined;

const log = createLogger('claude-setup');

/** Where the built connector is: next to the app when installed, in out/ during development. */
export function connectorScript(): string {
  return app.isPackaged ? join(process.resourcesPath, 'connector', 'mosaic-mcp.cjs') : join(app.getAppPath(), 'out', 'connector', 'mosaic-mcp.cjs');
}

/**
 * A Linux AppImage only exists on disk while it runs (it is mounted in a temporary folder), so Claude is
 * pointed at the AppImage file itself and at a copy of the connector kept in Mosaic's runtime folder.
 * The copy is refreshed every start, so it always matches this version.
 */
const appImage = (): string | null => (process.platform === 'linux' && process.env.APPIMAGE ? process.env.APPIMAGE : null);

export function stableConnectorScript(ctx: AppContext): string {
  const src = connectorScript();
  if (!appImage()) return src;
  const copy = join(ctx.paths.runtime, 'mosaic-mcp.cjs');
  try {
    const same = existsSync(copy) && readFileSync(copy).equals(readFileSync(src));
    if (!same) copyFileSync(src, copy);
  } catch (err) {
    log.warn(`could not copy the connector to ${copy}: ${String(err)}`);
  }
  return copy;
}

export function serverEntry(ctx: AppContext): ServerEntry {
  return connectorEntry({
    exe: appImage() ?? process.execPath,
    script: stableConnectorScript(ctx),
    home: ctx.paths.root,
    appPath: app.isPackaged ? null : app.getAppPath(),
    appImage: !!appImage()
  });
}

export function registerClaudeIpc(ctx: AppContext): void {
  stableConnectorScript(ctx);
  ipcMain.handle(IPC.claudeSetup, () => setupSnippets(serverEntry(ctx), existsSync(stableConnectorScript(ctx))));
  ipcMain.handle(IPC.claudeAddToDesktop, async (e): Promise<DesktopConfigResult> => {
    const files = await findDesktopConfigs(process.env.APPDATA, process.env.LOCALAPPDATA, linuxConfigHome());
    if (!files.length) return { files: [], notFound: true, cancelled: false };
    const backupDir = join(ctx.paths.backups, 'claude-config');
    const answer = await confirm(
      BrowserWindow.fromWebContents(e.sender),
      'Add Mosaic to Claude Desktop',
      'Add Mosaic to Claude Desktop’s settings?',
      `Mosaic adds one entry (“mosaic”) to:\n${files.map((f) => `  ${f}`).join('\n')}\n\nEverything else in the file stays as it is. A copy of the file is kept first in:\n  ${backupDir}\n\nRestart Claude Desktop afterwards.`,
      ['Add', 'Cancel']
    );
    if (answer !== 0) return { files: [], notFound: false, cancelled: true };
    const res = await addToConfigs(files, serverEntry(ctx), backupDir);
    for (const r of res) log.info(`${r.error ? 'could not update' : 'updated'} ${r.path}${r.backup ? ` (backup ${r.backup})` : ''}${r.error ? `: ${r.error}` : ''}`);
    return { files: res, notFound: false, cancelled: false };
  });
}
