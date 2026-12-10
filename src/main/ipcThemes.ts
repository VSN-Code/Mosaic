/** IPC for themes and installed fonts (Phase 6). Every input is validated. */
import { BrowserWindow, ipcMain, shell } from 'electron';
import { promises as fs } from 'node:fs';
import { z } from 'zod';
import { IPC } from '@shared/api';
import { fileSafeName } from '@shared/presets';
import { normalizeTheme, THEME_EXT } from '@shared/themes';
import type { AppContext } from './context';
import { pickOpenPath, pickSavePath } from './dialogs';
import { confirm } from './fileOps';
import { isAbsolutePath } from './files';
import { systemFonts } from './systemFonts';
import { THEME_IMAGE_EXTS } from './themeStore';

const themeId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const absPath = z.string().min(1).max(4000).refine(isAbsolutePath, 'Expected a full path');
/** Themes are checked field by field by normalizeTheme; here only the outline and size. */
const themeInput = z.looseObject({ format: z.literal('mosaic-theme'), id: themeId, name: z.string().min(1).max(200) }).refine((t) => JSON.stringify(t).length < 200_000);
const MAX_PICTURE = 60 * 1024 * 1024;

export function registerThemeIpc(ctx: AppContext): void {
  const winOf = (e: Electron.IpcMainInvokeEvent) => BrowserWindow.fromWebContents(e.sender);
  const filters = [{ name: 'Mosaic theme', extensions: [THEME_EXT.slice(1)] }];

  ipcMain.handle(IPC.themesList, () => ctx.themes.list());
  ipcMain.handle(IPC.themesSave, (_e, theme: unknown) => ctx.themes.save(normalizeTheme(themeInput.parse(theme))));
  ipcMain.handle(IPC.themesImport, async (e, path: unknown) => {
    const file = absPath.nullable().parse(path) ?? (await pickOpenPath(winOf(e), 'Add a theme', filters));
    if (!file) return null;
    return ctx.themes.importFile(file);
  });
  ipcMain.handle(IPC.themesExport, async (e, id: unknown) => {
    const tid = themeId.parse(id);
    const s = await ctx.themes.get(tid);
    if (!s) throw new Error('That theme doesn’t exist any more.');
    const dest = await pickSavePath(winOf(e), `${fileSafeName(s.theme.name, 'Theme')}${THEME_EXT}`, filters);
    if (!dest) return null;
    await ctx.themes.exportTo(tid, dest);
    return dest;
  });
  ipcMain.handle(IPC.themesRemove, async (e, id: unknown) => {
    const tid = themeId.parse(id);
    const file = await ctx.themes.fileOf(tid);
    if (!file) throw new Error('Built-in themes can’t be removed.');
    const s = await ctx.themes.get(tid);
    const ok = await confirm(winOf(e), 'Remove theme', `Send the theme “${s?.theme.name ?? ''}” to the Recycle Bin?`, file, ['Remove', 'Cancel']);
    if (ok !== 0) return false;
    await shell.trashItem(file);
    return true;
  });
  ipcMain.handle(IPC.themesPickImage, async (e) => {
    const file = await pickOpenPath(winOf(e), 'Choose a background picture', [{ name: 'Pictures', extensions: THEME_IMAGE_EXTS }]);
    if (!file) return null;
    const st = await fs.stat(file);
    if (st.size > MAX_PICTURE) throw new Error('That picture is too big (over 60 MB).');
    return ctx.themes.addImage(await fs.readFile(file), file.slice(file.lastIndexOf('.') + 1));
  });
  ipcMain.on(IPC.themesShowFolder, () => {
    void fs.mkdir(ctx.paths.themes, { recursive: true }).then(() => shell.openPath(ctx.paths.themes));
  });
  ipcMain.handle(IPC.systemFonts, () => systemFonts());
}
