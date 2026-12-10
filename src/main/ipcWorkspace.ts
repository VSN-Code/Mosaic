/** Settings → Workspace: move the workspace folder elsewhere, or use one from another PC. Mosaic restarts afterwards. */
import { app, BrowserWindow, ipcMain, shell } from 'electron';
import { basename, join, resolve } from 'node:path';
import { IPC, type WorkspaceMoveResult } from '@shared/api';
import type { AppContext } from './context';
import { confirm } from './fileOps';
import { pickFolder } from './dialogs';
import { createLogger } from './logger';
import { checkWorkspaceFolder, moveWorkspace, planMove } from './workspaceMove';

const log = createLogger('workspace-move');

/** Starts Mosaic again (tests of the unpackaged app can ask it not to, MOSAIC_E2E_NO_RESTART). */
function restartSoon(): boolean {
  if (!app.isPackaged && process.env.MOSAIC_E2E_NO_RESTART === '1') return false;
  setTimeout(() => {
    app.relaunch();
    app.quit();
  }, 600);
  return true;
}

export function registerWorkspaceIpc(ctx: AppContext): void {
  const name = () => ctx.settings.get().activeWorkspace;
  const defaultDir = () => join(ctx.paths.workspaces, basename(ctx.workspace().dir));

  /** Remembers where the workspace lives (nothing stored when it's the usual place inside Mosaic's folder). */
  const setLocation = async (dir: string) => {
    const locations = { ...ctx.settings.get().workspaceLocations };
    if (resolve(dir).toLowerCase() === resolve(defaultDir()).toLowerCase()) delete locations[name()];
    else locations[name()] = resolve(dir);
    await ctx.settings.update({ workspaceLocations: locations });
  };

  ipcMain.handle(IPC.workspaceShowFolder, () => shell.openPath(ctx.workspace().dir));

  ipcMain.handle(IPC.workspaceMove, async (e): Promise<WorkspaceMoveResult> => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const src = ctx.workspace().dir;
    const parent = await pickFolder(win, 'Where should the workspace folder go?');
    if (!parent) return { done: false, message: null, restarting: false };
    const plan = await planMove(src, parent);
    if ('error' in plan) return { done: false, message: plan.error, restarting: false };
    const answer = await confirm(
      win,
      'Move the workspace',
      'Move your boards to a new folder?',
      `Mosaic copies every board, picture and setting of this workspace\nfrom:  ${src}\nto:  ${plan.dest}\n\nIt checks the copy, then renames the old folder to “… (moved <date>)” — nothing is deleted. Mosaic restarts afterwards.`,
      ['Move', 'Cancel']
    );
    if (answer !== 0) return { done: false, message: null, restarting: false };
    try {
      const res = await moveWorkspace(src, plan.dest);
      await setLocation(plan.dest);
      log.info(`moved workspace ${src} -> ${plan.dest} (${res.stats.files} files); old folder ${res.oldKeptAs ?? 'left in place'}`);
      const old = res.oldKeptAs ? `The old folder was renamed to:\n${res.oldKeptAs}\nYou can delete it once you’re happy.` : `The old folder is still at ${src} (Windows didn’t let Mosaic rename it); it isn’t used any more.`;
      return { done: true, message: `Your boards are now in ${plan.dest}. ${old}`, restarting: restartSoon() };
    } catch (err) {
      log.error('workspace move failed', err);
      return { done: false, message: `Moving didn’t work, so nothing changed: ${String((err as Error)?.message ?? err)}`, restarting: false };
    }
  });

  ipcMain.handle(IPC.workspaceUseFolder, async (e): Promise<WorkspaceMoveResult> => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const dir = await pickFolder(win, 'Pick a Mosaic workspace folder (the one with workspace.json in it)');
    if (!dir) return { done: false, message: null, restarting: false };
    const check = await checkWorkspaceFolder(dir);
    if ('error' in check) return { done: false, message: check.error, restarting: false };
    const answer = await confirm(
      win,
      'Use another workspace folder',
      `Use the workspace “${check.name}”?`,
      `Mosaic will show the boards in:\n${dir}\n\nYour current workspace stays where it is:\n${ctx.workspace().dir}\nand you can switch back the same way. Mosaic restarts afterwards.`,
      ['Use it', 'Cancel']
    );
    if (answer !== 0) return { done: false, message: null, restarting: false };
    await setLocation(dir);
    log.info(`now using workspace folder ${dir}`);
    return { done: true, message: `Mosaic now uses the boards in ${dir}.`, restarting: restartSoon() };
  });
}
