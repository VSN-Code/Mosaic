/**
 * User presets live as .mosaicpreset zip files in data/presets; built-in ones come from code.
 * Layout of a preset zip: manifest.json, content.json, preview.png (optional), assets/<picture files>.
 */
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { newId } from '@shared/ids';
import { ASSET_NAME, type PresetInsertResult, type SavePresetInput } from '@shared/api';
import { makeElement } from '@shared/boardOps';
import type { Board, BoardElement, BoardSummary } from '@shared/model';
import { migrateBoard } from '@shared/schema/documents';
import {
  collectAssets, fileSafeName, instantiatePreset, PRESET_EXT, PRESET_SCHEMA_VERSION, presetContentSchema, presetLayout,
  presetManifestSchema, presetVariables, referencedBoards, renameAssets,
  type PresetContent, type PresetManifest, type PresetSummary
} from '@shared/presets';
import { starterPresets } from '@shared/starterPresets';
import { saveAssetBuffer } from './assets';
import { freeName } from './fileOps';
import { createLogger } from './logger';
import { newBoard, type WorkspaceStore } from './workspaceStore';
import { bytesOf, readZip, textOf, writeZip } from './zipio';

const log = createLogger('presets');

/** Largest preset file Mosaic will open. */
export const MAX_PRESET_BYTES = 300 * 1024 * 1024;
const MAX_BOARDS = 500;

export interface LoadedPreset {
  manifest: PresetManifest;
  content: PresetContent;
  assets: Map<string, Uint8Array>;
  preview: Uint8Array | null;
  builtIn: boolean;
}

/** Elements of a preset are run through board migrations, so presets from older versions keep working. */
function migrateElements(elements: BoardElement[]): BoardElement[] {
  const fake = { schemaVersion: 1, id: 'preset', title: '', elements: Object.fromEntries(elements.map((e) => [e.id, e])) };
  return Object.values(migrateBoard(fake).doc.elements);
}

/** Reads and checks a preset zip (with or without its pictures). Throws a plain-language error. */
export async function readPresetFile(file: string, withAssets: boolean): Promise<LoadedPreset> {
  const st = await fs.stat(file);
  if (st.size > MAX_PRESET_BYTES) throw new Error('That preset is too big to open (over 300 MB).');
  let parts: Map<string, Uint8Array>;
  try {
    parts = await readZip(file, {
      maxMemory: MAX_PRESET_BYTES * 2,
      maxEntries: 20_000,
      route: (name) => {
        if (name === 'manifest.json' || name === 'content.json') return 'memory';
        if (name === 'preview.png') return withAssets ? 'memory' : null;
        if (withAssets && name.startsWith('assets/') && ASSET_NAME.test(name.slice(7))) return 'memory';
        return null;
      }
    });
  } catch (err) {
    throw new Error(`That isn’t a Mosaic preset file (${String((err as Error).message ?? err)}).`, { cause: err });
  }
  const mRaw = textOf(parts.get('manifest.json'));
  const cRaw = textOf(parts.get('content.json'));
  if (!mRaw || !cRaw) throw new Error('That isn’t a Mosaic preset file.');
  const m = presetManifestSchema.safeParse(JSON.parse(mRaw));
  if (!m.success) throw new Error('That preset file is damaged or was made by a newer Mosaic.');
  if (m.data.schemaVersion > PRESET_SCHEMA_VERSION) throw new Error('That preset was made by a newer version of Mosaic. Update Mosaic to use it.');
  const c = presetContentSchema.safeParse(JSON.parse(cRaw));
  if (!c.success) throw new Error('That preset file is damaged.');
  const content: PresetContent = {
    title: c.data.title,
    elements: migrateElements(c.data.elements as BoardElement[]),
    boards: (c.data.boards as Board[]).map((b) => migrateBoard(b).doc),
    scaffold: c.data.scaffold
  };
  const assets = new Map<string, Uint8Array>();
  for (const [name, bytes] of parts) if (name.startsWith('assets/')) assets.set(name.slice(7), bytes);
  return { manifest: m.data as PresetManifest, content, assets, preview: parts.get('preview.png') ?? null, builtIn: false };
}

/** Writes a preset zip. */
export async function writePresetFile(dest: string, p: Omit<LoadedPreset, 'builtIn'>): Promise<void> {
  const manifest: PresetManifest = { ...p.manifest, preview: p.preview ? 'preview.png' : null };
  await writeZip(dest, [
    { name: 'manifest.json', data: bytesOf(manifest) },
    { name: 'content.json', data: bytesOf(p.content) },
    ...(p.preview ? [{ name: 'preview.png', data: p.preview, store: true }] : []),
    ...[...p.assets].map(([name, data]) => ({ name: `assets/${name}`, data, store: true }))
  ]);
}

export function summarize(p: { manifest: PresetManifest; content: PresetContent }, builtIn: boolean, file: string | null): PresetSummary {
  return {
    manifest: p.manifest,
    builtIn,
    file,
    layout: presetLayout(p.content.elements),
    cardCount: p.content.elements.length,
    boardCount: p.content.boards.length,
    scaffoldCount: p.content.scaffold.length,
    variables: presetVariables(p.manifest.variables, p.content)
  };
}

export class PresetStore {
  private cache = new Map<string, { stamp: string; summary: PresetSummary }>();

  constructor(private readonly dir: string) {}

  private async files(): Promise<string[]> {
    await fs.mkdir(this.dir, { recursive: true });
    return (await fs.readdir(this.dir)).filter((f) => f.toLowerCase().endsWith(PRESET_EXT)).sort();
  }

  async list(): Promise<PresetSummary[]> {
    const out = starterPresets().map((p) => summarize(p, true, null));
    const seen = new Set(out.map((s) => s.manifest.id));
    for (const f of await this.files()) {
      const file = join(this.dir, f);
      try {
        const st = await fs.stat(file);
        const stamp = `${st.size}:${st.mtimeMs}`;
        let summary = this.cache.get(f)?.stamp === stamp ? this.cache.get(f)!.summary : null;
        if (!summary) {
          summary = summarize(await readPresetFile(file, false), false, f);
          this.cache.set(f, { stamp, summary });
        }
        if (seen.has(summary.manifest.id)) continue;
        seen.add(summary.manifest.id);
        out.push(summary);
      } catch (err) {
        log.warn('skipping unreadable preset', f, err);
      }
    }
    return out;
  }

  /** Finds a preset by id (built-in or file). */
  async load(id: string, withAssets: boolean): Promise<LoadedPreset> {
    const builtIn = starterPresets().find((p) => p.manifest.id === id);
    if (builtIn) {
      return { manifest: builtIn.manifest, content: structuredClone(builtIn.content), assets: new Map(), preview: null, builtIn: true };
    }
    const hit = (await this.list()).find((s) => s.manifest.id === id && s.file);
    if (!hit?.file) throw new Error('That preset isn’t there any more.');
    return readPresetFile(join(this.dir, hit.file), withAssets);
  }

  async fileOf(id: string): Promise<string | null> {
    const hit = (await this.list()).find((s) => s.manifest.id === id && s.file);
    return hit?.file ? join(this.dir, hit.file) : null;
  }

  /** Saves cards from a board (plus every board inside them, and their pictures) as a new preset. */
  async save(input: SavePresetInput, ws: WorkspaceStore): Promise<PresetSummary> {
    const boards: Board[] = [];
    const queue = referencedBoards(input.elements);
    const seen = new Set<string>();
    while (queue.length && boards.length < MAX_BOARDS) {
      const id = queue.shift()!;
      if (seen.has(id)) continue;
      seen.add(id);
      try {
        const b = await ws.loadBoard(id);
        boards.push(b);
        queue.push(...referencedBoards(Object.values(b.elements)));
      } catch {
        // a board card whose board is gone: inserted later as an empty board
      }
    }
    const content: PresetContent = { title: input.title, elements: input.elements, boards, scaffold: input.scaffold };
    const assets = await readAssets(ws, collectAssets([content.elements.map((e) => e.content), boards.map((b) => [b.cover, Object.values(b.elements).map((e) => e.content)])]));
    const manifest: PresetManifest = {
      format: 'mosaic-preset',
      schemaVersion: PRESET_SCHEMA_VERSION,
      id: newId(),
      name: input.name.trim() || 'Untitled preset',
      description: input.description,
      author: input.author,
      version: '1',
      createdAt: new Date().toISOString(),
      preview: null,
      variables: input.variables,
      tags: [],
      insertAs: input.insertAs
    };
    const parsed = presetContentSchema.safeParse(content);
    if (!parsed.success) throw new Error('Those cards couldn’t be saved as a preset.');
    await fs.mkdir(this.dir, { recursive: true });
    const dest = await freeName(this.dir, `${fileSafeName(manifest.name, 'Preset')}${PRESET_EXT}`);
    await writePresetFile(dest, { manifest, content, assets, preview: input.preview });
    log.info('saved preset', manifest.name, dest);
    return summarize({ manifest, content }, false, dest.slice(this.dir.length + 1));
  }

  /** Copies a preset file into the presets folder (checked and rewritten, so only known parts are kept). */
  async importFile(path: string): Promise<PresetSummary> {
    const p = await readPresetFile(path, true);
    const ids = new Set((await this.list()).map((s) => s.manifest.id));
    const manifest = ids.has(p.manifest.id) ? { ...p.manifest, id: newId() } : p.manifest;
    await fs.mkdir(this.dir, { recursive: true });
    const dest = await freeName(this.dir, `${fileSafeName(manifest.name, 'Preset')}${PRESET_EXT}`);
    await writePresetFile(dest, { ...p, manifest });
    log.info('imported preset', manifest.name, 'from', path);
    return summarize({ manifest, content: p.content }, false, dest.slice(this.dir.length + 1));
  }

  async exportTo(id: string, dest: string): Promise<void> {
    const p = await this.load(id, true);
    await writePresetFile(dest, p);
  }

  /**
   * Fresh cards from a preset: placeholders filled, pictures copied into the workspace, nested boards
   * created and saved. In 'board' mode everything goes onto one new board and a single card points at it.
   */
  async insert(id: string, values: Record<string, string>, mode: 'cards' | 'board', parentBoardId: string, ws: WorkspaceStore): Promise<PresetInsertResult> {
    const p = await this.load(id, true);
    const renames = new Map<string, string>();
    const assetsDir = join(ws.dir, 'assets');
    for (const [name, bytes] of p.assets) {
      const stored = await saveAssetBuffer(assetsDir, bytes, name.slice(name.lastIndexOf('.') + 1));
      if (stored !== name) renames.set(name, stored);
    }
    const holderId = mode === 'board' ? newId() : parentBoardId;
    const made = instantiatePreset(p.content, values, holderId);
    let elements = renameAssets(made.elements, renames);
    const boards = renameAssets(made.boards, renames);
    if (mode === 'board') {
      const holder = newBoard(made.title || p.manifest.name, parentBoardId, holderId);
      for (const e of elements) holder.elements[e.id] = e;
      boards.unshift(holder);
      const scratch = { elements: {} } as unknown as Board;
      elements = [makeElement(scratch, { type: 'board', content: { boardId: holder.id, color: null } })];
    }
    const summaries: BoardSummary[] = [];
    for (const b of boards) summaries.push(await ws.saveBoard(b));
    return { title: made.title, elements, boards: summaries };
  }
}

/** Reads picture files from the workspace (missing ones are skipped). */
export async function readAssets(ws: WorkspaceStore, names: Iterable<string>): Promise<Map<string, Uint8Array>> {
  const out = new Map<string, Uint8Array>();
  for (const name of names) {
    if (!ASSET_NAME.test(name)) continue;
    try {
      out.set(name, await fs.readFile(join(ws.dir, 'assets', name)));
    } catch {
      // picture no longer there
    }
  }
  return out;
}
