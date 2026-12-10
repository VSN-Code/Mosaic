/**
 * Moving the workspace folder somewhere else (e.g. into a Syncthing or OneDrive folder),
 * or using one that was copied from another PC.
 *
 * Moving never deletes anything: the workspace is copied, the copy is checked file by file, and the old
 * folder is only renamed (when Windows lets it) to "<name> (moved <date>)" so it is clearly not in use and can be removed by the
 * user later. Mosaic then restarts with the new folder.
 */
import { promises as fs } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { caseKey, sep, trimSep } from '@shared/osPath';

export interface FolderStats {
  files: number;
  bytes: number;
}

export async function folderStats(dir: string): Promise<FolderStats> {
  let files = 0;
  let bytes = 0;
  for (const e of await fs.readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) {
      const s = await folderStats(p);
      files += s.files;
      bytes += s.bytes;
    } else if (e.isFile()) {
      files++;
      bytes += (await fs.stat(p)).size;
    }
  }
  return { files, bytes };
}

const same = (a: string, b: string) => caseKey(resolve(a)) === caseKey(resolve(b));
const inside = (dir: string, p: string) => caseKey(resolve(p)).startsWith(`${caseKey(trimSep(resolve(dir))).replace(/[\\/]$/, '')}${sep()}`);

/** Where the workspace would go when the user picks `parent`, or why it can't. */
export async function planMove(src: string, parent: string): Promise<{ dest: string } | { error: string }> {
  const dest = join(resolve(parent), basename(src));
  if (same(dest, src)) return { error: 'The workspace is already in that folder.' };
  if (same(parent, src) || inside(src, parent)) return { error: 'The new place can’t be inside the workspace itself.' };
  const existing = await fs.readdir(dest).catch(() => null);
  if (existing && existing.length) return { error: `There is already a folder called “${basename(src)}” with files in it there:\n${dest}` };
  return { dest };
}

const stamp = (d: Date) => d.toISOString().slice(0, 10);

/** Copies, checks, and sets the old folder aside. Returns where the old folder went. */
export async function moveWorkspace(src: string, dest: string, now = new Date()): Promise<{ oldKeptAs: string | null; stats: FolderStats }> {
  const before = await folderStats(src);
  await fs.mkdir(dirname(dest), { recursive: true });
  try {
    await fs.cp(src, dest, { recursive: true, errorOnExist: true, force: false, preserveTimestamps: true });
    const after = await folderStats(dest);
    if (after.files !== before.files || after.bytes !== before.bytes) {
      throw new Error(`the copy has ${after.files} files (${after.bytes} bytes), the workspace ${before.files} (${before.bytes} bytes)`);
    }
  } catch (err) {
    // only our own half-made copy is removed; the workspace itself was not touched
    await fs.rm(dest, { recursive: true, force: true }).catch(() => undefined);
    throw err;
  }
  let oldKeptAs = `${src} (moved ${stamp(now)})`;
  for (let i = 2; await fs.stat(oldKeptAs).then(() => true, () => false); i++) oldKeptAs = `${src} (moved ${stamp(now)}) (${i})`;
  try {
    await fs.rename(src, oldKeptAs);
  } catch {
    // something still has a file in it open: the old folder simply stays where it is, unused
    return { oldKeptAs: null, stats: before };
  }
  return { oldKeptAs, stats: before };
}

/** A folder the user picked as an existing workspace: it must have a readable workspace.json. */
export async function checkWorkspaceFolder(dir: string): Promise<{ name: string } | { error: string }> {
  try {
    const ws = JSON.parse(await fs.readFile(join(dir, 'workspace.json'), 'utf8')) as { id?: unknown; name?: unknown; homeBoardId?: unknown };
    if (typeof ws.id !== 'string' || typeof ws.homeBoardId !== 'string') return { error: 'That folder’s workspace.json isn’t a Mosaic workspace.' };
    return { name: typeof ws.name === 'string' ? ws.name : basename(dir) };
  } catch {
    return { error: 'That folder isn’t a Mosaic workspace (it has no workspace.json). Pick the folder that has workspace.json and a “boards” folder in it.' };
  }
}
