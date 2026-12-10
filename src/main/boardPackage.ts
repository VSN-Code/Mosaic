/**
 * Sharing a board as a .mosaicboard file:
 * - "reference" keeps file cards pointing at paths (through path roots), so the file stays small;
 * - "embed" copies the files of file cards into the package (after showing how big that will be).
 * Zip layout: manifest.json, content.json ({ boards }), assets/<pictures>, files/<n>/<name>.
 */
import { caseKey } from '@shared/osPath';
import type { BrowserWindow } from 'electron';
import { existsSync, mkdirSync, promises as fs } from 'node:fs';
import { join } from 'node:path';
import { newId } from '@shared/ids';
import { ASSET_NAME, type PackageImportResult } from '@shared/api';
import { makeElement } from '@shared/boardOps';
import type { Board, BoardElement, BoardSummary, FileContent } from '@shared/model';
import { baseName, cardPath, normPath, toAlias } from '@shared/pathRoots';
import {
  BOARD_PACKAGE_EXT, BOARD_PACKAGE_SCHEMA_VERSION, boardPackageContentSchema, boardPackageManifestSchema, collectAssets,
  copyBoards, fileSafeName, referencedBoards, renameAssets, type BoardPackageManifest
} from '@shared/presets';
import type { PathRoot } from '@shared/settings';
import { migrateBoard } from '@shared/schema/documents';
import { saveAssetBuffer } from './assets';
import { isCloudOnly } from './cloud';
import { confirm, nameProblem } from './fileOps';
import { createLogger } from './logger';
import { readAssets } from './presetStore';
import type { WorkspaceStore } from './workspaceStore';
import { bytesOf, readZip, textOf, writeZip, type ZipEntry } from './zipio';

const log = createLogger('packages');

const MAX_BOARDS = 2000;
/** Embedding more than this shows an extra warning. */
const BIG_EMBED = 1024 * 1024 * 1024;
const MAX_PACKAGE_BYTES = 20 * 1024 * 1024 * 1024;

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = bytes / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${units[i]}`;
}

/** The board and every board inside it. */
export async function collectBoards(ws: WorkspaceStore, rootId: string): Promise<Board[]> {
  const out: Board[] = [];
  const queue = [rootId];
  const seen = new Set<string>();
  while (queue.length && out.length < MAX_BOARDS) {
    const id = queue.shift()!;
    if (seen.has(id)) continue;
    seen.add(id);
    try {
      const b = await ws.loadBoard(id);
      out.push(b);
      queue.push(...referencedBoards(Object.values(b.elements)));
    } catch {
      if (id === rootId) throw new Error('That board couldn’t be read.');
    }
  }
  return out;
}

interface Embed {
  path: string;
  entry: string;
  size: number;
}

export async function exportBoardPackage(
  win: BrowserWindow | null,
  ws: WorkspaceStore,
  roots: PathRoot[],
  author: string,
  boardId: string,
  mode: 'reference' | 'embed',
  pickDest: (defaultName: string) => Promise<string | null>
): Promise<string | null> {
  const boards = await collectBoards(ws, boardId);
  const root = boards[0]!;
  const embeds: Embed[] = [];
  const skipped: string[] = [];
  if (mode === 'embed') {
    const seen = new Set<string>();
    for (const b of boards) {
      for (const e of Object.values(b.elements)) {
        if (e.type !== 'file') continue;
        const { path } = cardPath(e.content as unknown as FileContent, roots);
        if (!path || seen.has(caseKey(path))) continue;
        seen.add(caseKey(path));
        const st = await fs.stat(path).catch(() => null);
        if (!st?.isFile()) {
          skipped.push(`${path} (not found)`);
          continue;
        }
        if (await isCloudOnly(path, false)) {
          skipped.push(`${path} (only in the cloud)`);
          continue;
        }
        embeds.push({ path, entry: `files/${embeds.length + 1}/${baseName(path)}`, size: st.size });
      }
    }
    const total = embeds.reduce((n, e) => n + e.size, 0);
    const lines = [
      embeds.length
        ? `${embeds.length} file${embeds.length === 1 ? '' : 's'} (${formatSize(total)}) will be copied into the package. The originals aren’t changed.`
        : 'There are no files to copy in; file cards will keep pointing at their paths.',
      ...(total > BIG_EMBED ? ['', 'That’s a big file to send. “Reference files” keeps the package small instead.'] : []),
      ...(skipped.length ? ['', 'Left out:', ...skipped.slice(0, 15).map((s) => `  ${s}`), ...(skipped.length > 15 ? [`  …and ${skipped.length - 15} more`] : [])] : [])
    ];
    const answer = await confirm(win, 'Share board', `Put the files inside the package for “${root.title}”?`, lines.join('\n'), ['Continue', 'Cancel']);
    if (answer !== 0) return null;
  }
  const dest = await pickDest(`${fileSafeName(root.title, 'Board')}${BOARD_PACKAGE_EXT}`);
  if (!dest) return null;
  const assetNames = collectAssets(boards.map((b) => [b.cover, Object.values(b.elements).map((e) => e.content)]));
  const assets = await readAssets(ws, assetNames);
  const manifest: BoardPackageManifest = {
    format: 'mosaic-board',
    schemaVersion: BOARD_PACKAGE_SCHEMA_VERSION,
    title: root.title,
    createdAt: new Date().toISOString(),
    author,
    mode,
    rootBoardId: root.id,
    embedded: embeds.map((e) => ({ path: e.path, entry: e.entry, size: e.size }))
  };
  const entries: ZipEntry[] = [
    { name: 'manifest.json', data: bytesOf(manifest) },
    { name: 'content.json', data: bytesOf({ boards }) },
    ...[...assets].map(([name, data]) => ({ name: `assets/${name}`, data, store: true })),
    ...embeds.map((e) => ({ name: e.entry, file: e.path, store: true }))
  ];
  await writeZip(dest, entries);
  log.info('exported board package', root.title, mode, dest);
  return dest;
}

const lower = (p: string) => caseKey(normPath(p));

/** Adds a .mosaicboard as new boards (fresh ids) and returns the board card to place. */
export async function importBoardPackage(file: string, parentBoardId: string, ws: WorkspaceStore, roots: PathRoot[]): Promise<PackageImportResult> {
  const st = await fs.stat(file);
  if (st.size > MAX_PACKAGE_BYTES) throw new Error('That board file is too big to open.');
  const folder = join(ws.dir, 'files', `${fileSafeName(baseName(file).replace(/\.mosaicboard$/i, ''), 'Board')}-${newId(6)}`);
  const extracted = new Map<string, string>(); // entry name -> new path
  let parts: Map<string, Uint8Array>;
  try {
    parts = await readZip(file, {
      maxMemory: 2 * 1024 * 1024 * 1024,
      maxDisk: MAX_PACKAGE_BYTES * 2,
      maxEntries: 50_000,
      route: (name) => {
        if (name === 'manifest.json' || name === 'content.json') return 'memory';
        if (name.startsWith('assets/') && ASSET_NAME.test(name.slice(7))) return 'memory';
        const m = /^files\/(\d{1,6})\/([^/]+)$/.exec(name);
        if (!m || nameProblem(m[2]!)) return null;
        // a fresh, private folder: names come from the zip but can only land inside it
        if (!existsSync(folder)) mkdirSync(folder, { recursive: true });
        let dest = join(folder, m[2]!);
        if (existsSync(dest)) {
          const dot = m[2]!.lastIndexOf('.');
          dest = join(folder, dot > 0 ? `${m[2]!.slice(0, dot)} (${m[1]})${m[2]!.slice(dot)}` : `${m[2]!} (${m[1]})`);
        }
        extracted.set(name, dest);
        return { file: dest };
      }
    });
  } catch (err) {
    throw new Error(`That isn’t a Mosaic board file (${String((err as Error).message ?? err)}).`, { cause: err });
  }
  const mRaw = textOf(parts.get('manifest.json'));
  const cRaw = textOf(parts.get('content.json'));
  if (!mRaw || !cRaw) throw new Error('That isn’t a Mosaic board file.');
  const m = boardPackageManifestSchema.safeParse(JSON.parse(mRaw));
  if (!m.success) throw new Error('That board file is damaged.');
  if (m.data.schemaVersion > BOARD_PACKAGE_SCHEMA_VERSION) throw new Error('That board was shared from a newer version of Mosaic. Update Mosaic to open it.');
  const c = boardPackageContentSchema.safeParse(JSON.parse(cRaw));
  if (!c.success) throw new Error('That board file is damaged.');
  const boards = (c.data.boards as Board[]).map((b) => migrateBoard(b).doc);

  // pictures
  const renames = new Map<string, string>();
  for (const [name, bytes] of parts) {
    if (!name.startsWith('assets/')) continue;
    const asset = name.slice(7);
    const stored = await saveAssetBuffer(join(ws.dir, 'assets'), bytes, asset.slice(asset.lastIndexOf('.') + 1));
    if (stored !== asset) renames.set(asset, stored);
  }

  // fresh ids, with the root board inside the open board
  const scratch = { elements: {} } as unknown as Board;
  const card = makeElement(scratch, { type: 'board', content: { boardId: m.data.rootBoardId, color: null } });
  const made = copyBoards([card], boards, parentBoardId);
  const newBoards = renameAssets(made.boards, renames);

  // file cards of embedded files now point at the copies inside the workspace
  const embeddedAt = new Map<string, string>();
  for (const e of m.data.embedded) {
    const to = extracted.get(e.entry);
    if (to) embeddedAt.set(lower(e.path), to);
  }
  if (embeddedAt.size) {
    for (const b of newBoards) {
      for (const el of Object.values(b.elements) as BoardElement[]) {
        if (el.type !== 'file') continue;
        const c2 = el.content as unknown as FileContent;
        const orig = [c2.path, cardPath(c2, roots).path].filter((x): x is string => !!x).map(lower);
        const to = orig.map((o) => embeddedAt.get(o)).find(Boolean);
        if (!to) continue;
        el.content = { ...el.content, path: to, alias: toAlias(to, roots) };
      }
    }
  }
  const summaries: BoardSummary[] = [];
  for (const b of newBoards) summaries.push(await ws.saveBoard(b));
  log.info('imported board package', m.data.title, file, `${newBoards.length} board(s), ${extracted.size} file(s)`);
  return { title: m.data.title, element: made.elements[0]!, boards: summaries, embeddedFiles: extracted.size };
}
