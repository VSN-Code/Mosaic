/** IPC for daily workspace backups, restoring one, and reading Milanote exports (Phase 7). Every input is validated. */
import { BrowserWindow, ipcMain, shell } from 'electron';
import { mkdirSync } from 'node:fs';
import { z } from 'zod';
import { IPC, type RestoreResult } from '@shared/api';
import type { AppContext } from './context';
import { confirm } from './fileOps';
import { pickOpenPath } from './dialogs';
import { readMilanoteFile } from './milanoteFiles';

const backupName = z.string().regex(/^mosaic-\d{4}-\d{2}-\d{2}(-\d{6})?\.zip$/);

export function registerBackupIpc(ctx: AppContext): void {
  ipcMain.handle(IPC.importMilanote, async (e) => {
    const path = await pickOpenPath(BrowserWindow.fromWebContents(e.sender), 'Import from Milanote', [
      { name: 'Milanote export', extensions: ['zip', 'md', 'markdown', 'txt', 'json'] }
    ]);
    return path ? readMilanoteFile(path, ctx.workspace().assetsDir) : null;
  });
  ipcMain.handle(IPC.backupsList, () => ctx.dailyBackups.list());
  ipcMain.handle(IPC.backupsNow, async () => {
    await ctx.dailyBackups.backupNow();
    return ctx.dailyBackups.list();
  });
  ipcMain.on(IPC.backupsShowFolder, () => {
    mkdirSync(ctx.dailyBackups.dir, { recursive: true });
    void shell.openPath(ctx.dailyBackups.dir);
  });
  ipcMain.handle(IPC.backupsRestore, async (e, raw: unknown): Promise<RestoreResult> => {
    const name = backupName.parse(raw);
    const info = (await ctx.dailyBackups.list()).find((b) => b.name === name);
    if (!info) throw new Error('That backup is no longer there.');
    const ws = ctx.workspace();
    const when = new Date(info.createdAt).toLocaleString();
    const answer = await confirm(
      BrowserWindow.fromWebContents(e.sender),
      'Restore backup',
      `Put all boards back as they were on ${when}?`,
      `Boards changed since then go back to how they were in the backup.\n\nNothing is deleted: the boards as they are now are moved to\n${ws.dir}\replaced-by-restore\\nso you can get them back.`,
      ['Restore', 'Cancel']
    );
    if (answer !== 0) return { restored: false, keptIn: null };
    const keptIn = await ctx.dailyBackups.restore(name);
    ctx.covers().forget();
    ctx.search.syncBoards();
    await ctx.boardIndex.start();
    return { restored: true, keptIn };
  });
}
