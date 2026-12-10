/**
 * Real changes to the user's files: rename, copy, move and new folder. Rules (never destroy user files):
 * - only ever because the user asked, and only after a Windows confirmation box showing the exact paths
 *   (shown here in the main process, so nothing in the window can skip it);
 * - never overwrite, never delete: undoing a copy sends the copy to the Recycle Bin;
 * - every operation is written to an operations log and can be undone.
 */
import { app, BrowserWindow, dialog, shell } from 'electron';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { FileOp, ScaffoldResult } from '@shared/api';
import type { ScaffoldItem } from '@shared/presets';
import { caseKey, sep } from '@shared/osPath';
import { baseName, dirName, normPath } from '@shared/pathRoots';
import { isCloudOnly } from './cloud';
import { createLogger } from './logger';

const log = createLogger('fileops');

const BAD_CHARS = /[<>:"/\\|?*]/;
const hasControlChar = (s: string) => [...s].some((ch) => ch.charCodeAt(0) < 32);
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

/** Why a file name can't be used, or null when it's fine. */
export function nameProblem(name: string): string | null {
  if (!name.trim()) return 'The name can’t be empty.';
  if (name !== name.trim()) return 'The name can’t start or end with a space.';
  if (BAD_CHARS.test(name) || hasControlChar(name)) return 'A name can’t contain any of these: \\ / : * ? " < > |';
  if (RESERVED.test(name)) return `Windows doesn’t allow “${name}” as a name.`;
  if (name.endsWith('.')) return 'The name can’t end with a full stop.';
  if (name.length > 240) return 'The name is too long.';
  return null;
}

async function exists(p: string): Promise<boolean> {
  return fs.lstat(p).then(() => true, () => false);
}

/** "name (2).ext", "name (3).ext"… the first that's free. Never overwrites. */
export async function freeName(dir: string, name: string): Promise<string> {
  if (!(await exists(join(dir, name)))) return join(dir, name);
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  for (let i = 2; i < 1000; i++) {
    const candidate = join(dir, `${stem} (${i})${ext}`);
    if (!(await exists(candidate))) return candidate;
  }
  throw new Error('Too many files with that name');
}

const samePath = (a: string, b: string) => caseKey(normPath(a)) === caseKey(normPath(b));
const isInside = (child: string, parent: string) => caseKey(normPath(child)).startsWith(`${caseKey(normPath(parent)).replace(/[\\/]$/, '')}${sep()}`);

/** A Windows question box (answered by MOSAIC_E2E_ANSWER in tests of the unpackaged app). Returns the button index. */
export async function confirm(win: BrowserWindow | null, title: string, message: string, detail: string, buttons: string[]): Promise<number> {
  // automated tests of the unpackaged app answer for the user; a packaged app always asks
  const scripted = !app.isPackaged ? process.env.MOSAIC_E2E_ANSWER : undefined;
  if (scripted) {
    log.info(`[test] asked: ${message} | ${detail.split(String.fromCharCode(10)).join(' | ')}`);
    const wanted = scripted.split(',');
    const i = buttons.findIndex((b) => wanted.includes(b));
    return i >= 0 ? i : buttons.length - 1;
  }
  const opts: Electron.MessageBoxOptions = { type: 'question', title, message, detail, buttons, defaultId: 0, cancelId: buttons.length - 1, noLink: true };
  const res = win ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts);
  return res.response;
}

/** Copies without ever replacing anything that's already there. */
async function copyInto(src: string, dest: string): Promise<void> {
  await fs.cp(src, dest, { recursive: true, errorOnExist: true, force: false, preserveTimestamps: true });
}

export class FileOps {
  constructor(private readonly logFile: string) {}

  private async record(op: FileOp): Promise<void> {
    await fs.appendFile(this.logFile, `${JSON.stringify(op)}\n`, 'utf8');
    log.info(`${op.undone ? 'undo ' : ''}${op.kind}: ${op.from ?? ''} -> ${op.to}`);
  }

  async list(): Promise<FileOp[]> {
    const text = await fs.readFile(this.logFile, 'utf8').catch(() => '');
    const byId = new Map<string, FileOp>();
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      try {
        const op = JSON.parse(line) as FileOp;
        byId.set(op.id, { ...byId.get(op.id), ...op });
      } catch {
        // skip a damaged line
      }
    }
    return [...byId.values()].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 200);
  }

  private async find(id: string): Promise<FileOp | null> {
    return (await this.list()).find((o) => o.id === id) ?? null;
  }

  async rename(win: BrowserWindow | null, path: string, newName: string): Promise<FileOp | null> {
    const from = normPath(path);
    const problem = nameProblem(newName);
    if (problem) throw new Error(problem);
    if (!(await exists(from))) throw new Error('It isn’t there any more.');
    const to = join(dirName(from), newName);
    if (samePath(from, to) && baseName(from) === newName) return null;
    if (!samePath(from, to) && (await exists(to))) throw new Error(`There’s already something called “${newName}” there.`);
    const ok = await confirm(win, 'Rename', `Rename “${baseName(from)}” to “${newName}”?`, `From:  ${from}\nTo:      ${to}\n\nYou can undo this.`, ['Rename', 'Cancel']);
    if (ok !== 0) return null;
    await fs.rename(from, to);
    const op: FileOp = { id: randomUUID(), at: new Date().toISOString(), kind: 'rename', from, to, undone: false };
    await this.record(op);
    return op;
  }

  /** Asks Move/Copy (or only the one given), then does it into `destDir`. */
  async transfer(win: BrowserWindow | null, paths: string[], destDir: string, only?: 'copy' | 'move'): Promise<FileOp[]> {
    const dest = normPath(destDir);
    const st = await fs.stat(dest).catch(() => null);
    if (!st?.isDirectory()) throw new Error('That folder isn’t there any more.');
    const sources: string[] = [];
    for (const raw of paths) {
      const p = normPath(raw);
      if (samePath(p, dest) || isInside(dest, p)) throw new Error(`“${baseName(p)}” can’t go inside itself.`);
      if (samePath(dirName(p), dest)) continue; // already there
      if (!(await exists(p))) throw new Error(`“${baseName(p)}” isn’t there any more.`);
      sources.push(p);
    }
    if (!sources.length) return [];
    const list = sources.map((s) => `  ${s}`).join('\n');
    const what = sources.length === 1 ? `“${baseName(sources[0]!)}”` : `${sources.length} items`;
    let mode: 'copy' | 'move';
    if (only) {
      const label = only === 'copy' ? 'Copy' : 'Move';
      const r = await confirm(win, label, `${label} ${what} into “${baseName(dest)}”?`, `${list}\n\ninto:\n  ${dest}\n\nNothing is replaced. You can undo this.`, [label, 'Cancel']);
      if (r !== 0) return [];
      mode = only;
    } else {
      const r = await confirm(
        win,
        'Move or copy',
        `Move or copy ${what} into “${baseName(dest)}”?`,
        `${list}\n\ninto:\n  ${dest}\n\nNothing is replaced. You can undo this.`,
        ['Move', 'Copy', 'Cancel']
      );
      if (r === 2) return [];
      mode = r === 0 ? 'move' : 'copy';
    }
    const done: FileOp[] = [];
    for (const from of sources) {
      const to = await freeName(dest, baseName(from));
      if (mode === 'copy') {
        // copying an online-only file would download it
        if (await isCloudOnly(from, false)) throw new Error(`“${baseName(from)}” is only in the cloud. Make it available offline first.`);
        await copyInto(from, to);
      } else {
        try {
          await fs.rename(from, to);
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code !== 'EXDEV') throw err;
          // another drive: copy, then put the original in the Recycle Bin
          if (await isCloudOnly(from, false)) throw new Error(`“${baseName(from)}” is only in the cloud. Make it available offline first.`, { cause: err });
          await copyInto(from, to);
          await shell.trashItem(from);
        }
      }
      const op: FileOp = { id: randomUUID(), at: new Date().toISOString(), kind: mode, from, to, undone: false };
      await this.record(op);
      done.push(op);
    }
    return done;
  }

  async newFolder(win: BrowserWindow | null, parent: string, name: string): Promise<FileOp | null> {
    const problem = nameProblem(name);
    if (problem) throw new Error(problem);
    const dir = normPath(parent);
    const to = join(dir, name);
    if (await exists(to)) throw new Error(`There’s already something called “${name}” there.`);
    const ok = await confirm(win, 'New folder', `Make a new folder “${name}”?`, `In:  ${dir}\n\nYou can undo this.`, ['Make folder', 'Cancel']);
    if (ok !== 0) return null;
    await fs.mkdir(to);
    const op: FileOp = { id: randomUUID(), at: new Date().toISOString(), kind: 'mkdir', from: null, to, undone: false };
    await this.record(op);
    return op;
  }

  /**
   * Creates the folders and files of a preset's folder structure, after one confirmation that lists every
   * path. Anything already there is left exactly as it is. Each new top-level item is logged for Undo.
   */
  async scaffold(win: BrowserWindow | null, items: ScaffoldItem[], opts: { ask?: boolean; who?: string } = {}): Promise<ScaffoldResult> {
    const folders = new Map<string, string>(); // lower-case key -> path, folders to make (with missing parents)
    const files: ScaffoldItem[] = [];
    const existing: string[] = [];
    const addFolderChain = async (path: string) => {
      const chain: string[] = [];
      let p = normPath(path);
      while (!(await exists(p))) {
        chain.unshift(p);
        const up = dirName(p);
        if (up === p) break;
        p = up;
      }
      for (const c of chain) folders.set(caseKey(c), c);
    };
    for (const it of items) {
      const p = normPath(it.path);
      if (await exists(p)) {
        existing.push(p);
        continue;
      }
      if (it.kind === 'folder') await addFolderChain(p);
      else {
        await addFolderChain(dirName(p));
        files.push({ ...it, path: p });
      }
    }
    const newFolders = [...folders.values()].sort((a, b) => a.length - b.length);
    if (!newFolders.length && !files.length) return { ops: [], folders: 0, files: 0, existing: existing.length, cancelled: false };
    const cap = (list: string[]) => (list.length > 30 ? [...list.slice(0, 30), `…and ${list.length - 30} more`] : list);
    const lines = cap([...newFolders.map((f) => `  ${f}${sep()}`), ...files.map((f) => `  ${f.path}`)]);
    const kept = existing.length ? `\n\nAlready there, left as they are:\n${cap(existing.map((e) => `  ${e}`)).join('\n')}` : '';
    const what = [
      newFolders.length ? `${newFolders.length} folder${newFolders.length === 1 ? '' : 's'}` : '',
      files.length ? `${files.length} file${files.length === 1 ? '' : 's'}` : ''
    ].filter(Boolean).join(' and ');
    // "trust for this session" (Claude connector) skips the question; everything is still logged with Undo
    const ok = opts.ask === false ? 0 : await confirm(win, 'Create folders', `${opts.who ? `${opts.who} wants to create` : 'Create'} ${what}?`, `${lines.join('\n')}${kept}\n\nNothing is replaced. You can undo this.`, ['Create', 'Cancel']);
    if (ok !== 0) return { ops: [], folders: 0, files: 0, existing: existing.length, cancelled: true };
    const made = new Set<string>();
    const ops: FileOp[] = [];
    const at = new Date().toISOString();
    const log1 = async (kind: 'mkdir' | 'create', to: string) => {
      // only the outermost new item is logged: undoing it takes everything inside with it
      if (made.has(caseKey(dirName(to)))) return;
      const op: FileOp = { id: randomUUID(), at, kind, from: null, to, undone: false };
      await this.record(op);
      ops.push(op);
    };
    let nFolders = 0;
    let nFiles = 0;
    for (const f of newFolders) {
      try {
        await fs.mkdir(f);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'EEXIST') continue;
        throw err;
      }
      nFolders++;
      await log1('mkdir', f);
      made.add(caseKey(f));
    }
    for (const f of files) {
      try {
        await fs.writeFile(f.path, f.content, { flag: 'wx' });
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'EEXIST') continue;
        throw err;
      }
      nFiles++;
      await log1('create', f.path);
    }
    return { ops, folders: nFolders, files: nFiles, existing: existing.length, cancelled: false };
  }

  /** Reverses an operation. Anything that would be lost goes to the Recycle Bin, never deleted. */
  async undo(win: BrowserWindow | null, id: string): Promise<FileOp | null> {
    const op = await this.find(id);
    if (!op || op.undone) throw new Error('That can’t be undone any more.');
    if (!(await exists(op.to))) throw new Error(`“${baseName(op.to)}” isn’t where Mosaic put it any more, so it can’t be undone.`);
    if (op.from && op.kind !== 'copy' && (await exists(op.from))) throw new Error(`Something new is already at ${op.from}, so it can’t be undone.`);
    const describe: Record<FileOp['kind'], string> = {
      rename: `Rename “${baseName(op.to)}” back to “${baseName(op.from ?? '')}”?`,
      move: `Move “${baseName(op.to)}” back?`,
      copy: `Send the copy “${baseName(op.to)}” to the Recycle Bin?`,
      mkdir: `Send the new folder “${baseName(op.to)}” to the Recycle Bin?`,
      create: `Send the new file “${baseName(op.to)}” to the Recycle Bin?`
    };
    const detail = op.from ? `From:  ${op.to}\nTo:      ${op.from}` : `${op.to}`;
    const ok = await confirm(win, 'Undo', describe[op.kind], detail, ['Undo', 'Cancel']);
    if (ok !== 0) return null;
    if (op.kind === 'copy' || op.kind === 'mkdir' || op.kind === 'create') {
      await shell.trashItem(op.to);
    } else {
      try {
        await fs.rename(op.to, op.from!);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'EXDEV') throw err;
        await copyInto(op.to, op.from!);
        await shell.trashItem(op.to);
      }
    }
    const undone: FileOp = { ...op, undone: true, undoneAt: new Date().toISOString() };
    await this.record(undone);
    return undone;
  }
}
