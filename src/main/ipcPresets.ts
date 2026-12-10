/** IPC for presets, board packages, board exports and file types (Phase 5). Every input is validated. */
import { BrowserWindow, ipcMain, shell } from 'electron';
import { promises as fs } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { z } from 'zod';
import { ASSET_NAME, IPC, type SavePresetInput, type ScaffoldCheck, type ScaffoldOutcome } from '@shared/api';
import { fileSafeName, planScaffold, PRESET_EXT, BOARD_PACKAGE_EXT, type ScaffoldEntry } from '@shared/presets';
import { elementSchema, safeId } from '@shared/validation';
import type { AppContext } from './context';
import { exportBoardPackage, importBoardPackage } from './boardPackage';
import { pickOpenPath, pickSavePath } from './dialogs';
import { confirm } from './fileOps';
import { fileTypesStatus, setFileTypes } from './fileTypes';
import { isAbsolutePath } from './files';
import { writeFileAtomic } from './fsutil';

const presetId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const values = z.record(z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,40}$/), z.string().max(500)).refine((v) => Object.keys(v).length <= 50);
const absPath = z.string().min(1).max(4000).refine(isAbsolutePath, 'Expected a full path');
const variable = z.object({ key: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,40}$/), label: z.string().max(100), default: z.string().max(1000) });
const scaffold = z.array(z.object({ path: z.string().min(1).max(1000), kind: z.enum(['folder', 'file']), content: z.string().max(200_000).optional() })).max(500);
const saveInput = z.object({
  name: z.string().min(1).max(200),
  description: z.string().max(2000),
  author: z.string().max(200),
  insertAs: z.enum(['cards', 'board']),
  variables: z.array(variable).max(50),
  scaffold,
  title: z.string().max(500),
  elements: z.array(elementSchema).min(1).max(20_000),
  preview: z.instanceof(Uint8Array).refine((b) => b.byteLength < 8 * 1024 * 1024).nullable()
});

const exists = (p: string) => fs.lstat(p).then(() => true, () => false);

export function registerPresetIpc(ctx: AppContext): void {
  const winOf = (e: Electron.IpcMainInvokeEvent) => BrowserWindow.fromWebContents(e.sender);
  const roots = () => ctx.settings.get().pathRoots;

  ipcMain.handle(IPC.presetsList, () => ctx.presets.list());
  ipcMain.handle(IPC.presetsSave, (_e, input: unknown) => ctx.presets.save(saveInput.parse(input) as SavePresetInput, ctx.workspace()));
  ipcMain.handle(IPC.presetsInsert, (_e, id: unknown, vals: unknown, mode: unknown, parent: unknown) =>
    ctx.presets.insert(presetId.parse(id), values.parse(vals), z.enum(['cards', 'board']).parse(mode), safeId.parse(parent), ctx.workspace())
  );

  const plan = async (id: unknown, vals: unknown, base: unknown) => {
    const p = await ctx.presets.load(presetId.parse(id), false);
    return planScaffold(p.content.scaffold as ScaffoldEntry[], values.parse(vals), roots(), absPath.nullable().parse(base));
  };
  ipcMain.handle(IPC.presetsCheckScaffold, async (_e, id: unknown, vals: unknown, base: unknown): Promise<ScaffoldCheck> => {
    const p = await plan(id, vals, base);
    return { plan: p, exists: await Promise.all(p.items.map((i) => exists(i.path))) };
  });
  ipcMain.handle(IPC.presetsScaffold, async (e, id: unknown, vals: unknown, base: unknown): Promise<ScaffoldOutcome> => {
    const p = await plan(id, vals, base);
    if (p.unknownRoots.length) return { kind: 'needsRoot', root: p.unknownRoots[0]! };
    if (p.needsBase) return { kind: 'needsBase' };
    if (p.problems.length) return { kind: 'problems', problems: p.problems };
    return { kind: 'done', result: await ctx.fileOps.scaffold(winOf(e), p.items) };
  });

  ipcMain.handle(IPC.presetsImport, async (e, path: unknown) => {
    const file = absPath.nullable().parse(path) ?? (await pickOpenPath(winOf(e), 'Add a preset', [{ name: 'Mosaic preset', extensions: ['mosaicpreset'] }]));
    if (!file) return null;
    return ctx.presets.importFile(file);
  });
  ipcMain.handle(IPC.presetsExport, async (e, id: unknown) => {
    const pid = presetId.parse(id);
    const p = await ctx.presets.load(pid, false);
    const dest = await pickSavePath(winOf(e), `${fileSafeName(p.manifest.name, 'Preset')}${PRESET_EXT}`, [{ name: 'Mosaic preset', extensions: ['mosaicpreset'] }]);
    if (!dest) return null;
    await ctx.presets.exportTo(pid, dest);
    return dest;
  });
  ipcMain.handle(IPC.presetsRemove, async (e, id: unknown) => {
    const pid = presetId.parse(id);
    const file = await ctx.presets.fileOf(pid);
    if (!file) throw new Error('Built-in presets can’t be removed.');
    const p = await ctx.presets.load(pid, false);
    const ok = await confirm(winOf(e), 'Remove preset', `Send the preset “${p.manifest.name}” to the Recycle Bin?`, file, ['Remove', 'Cancel']);
    if (ok !== 0) return false;
    await shell.trashItem(file);
    return true;
  });
  ipcMain.on(IPC.presetsShowFolder, () => {
    void fs.mkdir(ctx.paths.presets, { recursive: true }).then(() => shell.openPath(ctx.paths.presets));
  });

  // ---------- sharing whole boards ----------
  ipcMain.handle(IPC.packagesExport, (e, boardId: unknown, mode: unknown) => {
    const win = winOf(e);
    return exportBoardPackage(
      win, ctx.workspace(), roots(), ctx.settings.get().authorName, safeId.parse(boardId), z.enum(['reference', 'embed']).parse(mode),
      (name) => pickSavePath(win, name, [{ name: 'Mosaic board', extensions: ['mosaicboard'] }])
    );
  });
  ipcMain.handle(IPC.packagesImport, async (e, path: unknown, parent: unknown) => {
    const parentId = safeId.parse(parent);
    const file = absPath.nullable().parse(path) ?? (await pickOpenPath(winOf(e), 'Open a shared board', [{ name: 'Mosaic board', extensions: [BOARD_PACKAGE_EXT.slice(1)] }]));
    if (!file) return null;
    return importBoardPackage(file, parentId, ctx.workspace(), roots());
  });

  // ---------- pictures, PDF, print, Markdown ----------
  ipcMain.handle(IPC.exportsImage, (e, boardId: unknown, format: unknown) => {
    const id = safeId.parse(boardId);
    const title = ctx.workspace().listBoards().find((b) => b.id === id)?.title ?? 'Board';
    return ctx.exporter.image(winOf(e), id, title, z.enum(['png', 'pdf', 'print']).parse(format));
  });
  ipcMain.handle(IPC.exportsMarkdown, async (e, title: unknown, markdown: unknown, assets: unknown) => {
    const t = z.string().max(500).parse(title);
    const md = z.string().max(50_000_000).parse(markdown);
    const pics = z.array(z.string().regex(ASSET_NAME)).max(10_000).parse(assets);
    const dest = await pickSavePath(winOf(e), `${fileSafeName(t, 'Board')}.md`, [{ name: 'Markdown', extensions: ['md'] }]);
    if (!dest) return null;
    let text = md;
    if (pics.length) {
      const folderName = `${basename(dest).replace(/\.md$/i, '')}_files`;
      const folder = join(dirname(dest), folderName);
      await fs.mkdir(folder, { recursive: true });
      for (const a of pics) {
        await fs.copyFile(join(ctx.workspace().dir, 'assets', a), join(folder, a)).catch(() => undefined);
      }
      text = text.split('{{FILES}}').join(encodeURI(folderName));
    } else {
      text = text.split('{{FILES}}/').join('');
    }
    await writeFileAtomic(dest, text);
    return dest;
  });

  ipcMain.handle(IPC.systemFileTypes, () => fileTypesStatus());
  ipcMain.handle(IPC.systemSetFileTypes, (_e, on: unknown) => setFileTypes(z.boolean().parse(on)));
}

