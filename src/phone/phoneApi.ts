/**
 * window.mosaic for the phone: the same interface the PC's window uses, answered on the phone itself.
 * Boards, pictures, themes, presets, trash and versions work fully. Things that only make sense on a computer
 * (files and folders on disk, file search, quick capture, the Claude connector, backups of a folder) answer
 * "nothing here", and the window hides their buttons on the phone (see renderer/src/platform.ts).
 */
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import { newId, isSafeId } from '@shared/ids';
import { ASSET_NAME, type MosaicApi, type PackageImportResult, type PresetInsertResult, type SavePresetInput } from '@shared/api';
import { makeElement } from '@shared/boardOps';
import type { Board, BoardElement, BoardSummary } from '@shared/model';
import { defaultSettings, type Settings } from '@shared/settings';
import { migrateBoard, migrateSettings } from '@shared/schema/documents';
import {
  BOARD_PACKAGE_EXT, BOARD_PACKAGE_SCHEMA_VERSION, boardPackageContentSchema, boardPackageManifestSchema, collectAssets, copyBoards,
  fileSafeName, instantiatePreset, PRESET_EXT, PRESET_SCHEMA_VERSION, presetContentSchema, presetLayout, presetManifestSchema,
  presetVariables, referencedBoards, renameAssets, type BoardPackageManifest, type PresetContent, type PresetManifest, type PresetSummary
} from '@shared/presets';
import { starterPresets } from '@shared/starterPresets';
import { builtInThemes, normalizeTheme, THEME_EXT, themeImages, type Theme, type ThemeSummary } from '@shared/themes';
import type { IndexStatus } from '@shared/search';
import { newBoard, PhoneWorkspace, readJson, writeJson } from './phoneWorkspace';
import type { PhoneStorage } from './storage';


const IMAGE_EXTS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'svg', 'ico'];
const MAX_IMAGE_BYTES = 100 * 1024 * 1024;
const MAX_PACKAGE_BYTES = 400 * 1024 * 1024;
const MIME_EXT: Record<string, string> = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/avif': 'avif',
  'image/bmp': 'bmp', 'image/svg+xml': 'svg', 'image/x-icon': 'ico', 'image/vnd.microsoft.icon': 'ico'
};
const NOT_HERE = 'That only works in Mosaic on a computer.';

/** Settings that can't apply on a phone are kept switched off. */
const PHONE_FIXED: Partial<Settings> = {
  linkPreviews: false, runInTray: false, quickCaptureHotkey: '', screenshotHotkey: '', dailyBackups: false,
  claudeEnabled: false, searchFolders: [], searchEverything: false, followSystemTheme: false, reminders: false
};

const noop = () => {};
const off = () => noop;

// ---------- pictures ----------

function normalizeExt(ext: string): string | null {
  const e = ext.replace(/^\./, '').toLowerCase();
  if (e === 'jpeg') return 'jpg';
  return IMAGE_EXTS.includes(e) ? e : null;
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as BufferSource));
  return [...d].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Stores a picture under a name made from its content (the same name the PC would give it). */
export async function saveAsset(st: PhoneStorage, bytes: Uint8Array, ext: string): Promise<string> {
  const e = normalizeExt(ext);
  if (!e) throw new Error(`Unsupported image type: ${ext}`);
  if (bytes.byteLength > MAX_IMAGE_BYTES) throw new Error('Image is too large (over 100 MB)');
  const name = `${(await sha256Hex(bytes)).slice(0, 32)}.${e}`;
  if (!(await st.exists(`assets/${name}`))) await st.writeBytes(`assets/${name}`, bytes);
  return name;
}

async function readAssets(st: PhoneStorage, names: Iterable<string>): Promise<Map<string, Uint8Array>> {
  const out = new Map<string, Uint8Array>();
  for (const n of names) {
    if (!ASSET_NAME.test(n)) continue;
    const b = await st.readBytes(`assets/${n}`);
    if (b) out.set(n, b);
  }
  return out;
}

// ---------- picking files on the phone ----------

/** Opens Android's file picker (an ordinary file input; the app's Java code shows the picker). */
export function pickFiles(accept: string, multiple: boolean): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.multiple = multiple;
    input.style.display = 'none';
    let done = false;
    const finish = (files: File[]) => {
      if (done) return;
      done = true;
      input.remove();
      resolve(files);
    };
    input.addEventListener('change', () => finish(Array.from(input.files ?? [])));
    input.addEventListener('cancel', () => finish([]));
    document.body.appendChild(input);
    input.click();
  });
}

const bytesOf = (value: unknown) => strToU8(JSON.stringify(value, null, 2));
const zip = (entries: Record<string, Uint8Array>, packed: string[] = []): Uint8Array => {
  const z: Zippable = {};
  for (const [name, data] of Object.entries(entries)) z[name] = packed.includes(name) ? data : [data, { level: 0 }];
  return zipSync(z);
};
function unzip(bytes: Uint8Array, keep: (name: string) => boolean, what: string): Record<string, Uint8Array> {
  if (bytes.byteLength > MAX_PACKAGE_BYTES) throw new Error(`That ${what} is too big to open on the phone.`);
  try {
    return unzipSync(bytes, { filter: (f) => keep(f.name) });
  } catch (err) {
    throw new Error(`That isn’t a Mosaic ${what} (${String((err as Error).message ?? err)}).`, { cause: err });
  }
}
const textIn = (parts: Record<string, Uint8Array>, name: string) => (parts[name] ? strFromU8(parts[name]) : null);
const parseJson = (text: string | null, what: string): unknown => {
  if (!text) throw new Error(`That isn’t a Mosaic ${what}.`);
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`That ${what} is damaged.`);
  }
};

// ---------- the API ----------

export interface PhoneBackend {
  api: MosaicApi;
  ws: PhoneWorkspace;
  storage: PhoneStorage;
}

export async function createPhoneApi(st: PhoneStorage): Promise<PhoneBackend> {
  const logLines: string[] = [];
  const log = (level: string, message: string) => {
    const line = `${new Date().toISOString()} ${level} ${message}`;
    logLines.push(line);
    if (logLines.length > 300) logLines.shift();
    (level === 'error' ? console.error : console.log)(line);
  };

  // settings
  let settings: Settings;
  {
    const r = await readJson(st, 'settings.json');
    settings = { ...defaultSettings(), ...(r.ok ? migrateSettings(r.value).doc : {}), ...PHONE_FIXED } as Settings;
    await writeJson(st, 'settings.json', settings);
  }

  const ws = new PhoneWorkspace(st);
  await ws.open(settings.trashRetentionDays);

  // ---------- themes: themes/<id>.json, pictures with the other pictures ----------
  const themeFile = (id: string) => `themes/${isSafeId(id) ? id : (newId())}.json`;
  const userThemes = async (): Promise<ThemeSummary[]> => {
    const out: ThemeSummary[] = [];
    for (const f of await st.list('themes')) {
      if (!f.endsWith('.json')) continue;
      const r = await readJson(st, `themes/${f}`);
      if (r.ok) out.push({ theme: normalizeTheme(r.value), builtIn: false, file: f });
    }
    return out;
  };
  const listThemes = async (): Promise<ThemeSummary[]> => {
    const out: ThemeSummary[] = builtInThemes().map((theme) => ({ theme, builtIn: true, file: null }));
    const seen = new Set(out.map((s) => s.theme.id));
    for (const s of await userThemes()) {
      if (seen.has(s.theme.id)) continue;
      seen.add(s.theme.id);
      out.push(s);
    }
    return out;
  };
  const storeTheme = async (theme: Theme, file: string | null): Promise<ThemeSummary> => {
    const name = file ?? themeFile(theme.id).slice('themes/'.length);
    await writeJson(st, `themes/${name}`, theme);
    return { theme, builtIn: false, file: name };
  };

  // ---------- presets: presets/<id>.json = { manifest, content } ----------
  const summarizePreset = (p: { manifest: PresetManifest; content: PresetContent }, builtIn: boolean, file: string | null): PresetSummary => ({
    manifest: p.manifest, builtIn, file, layout: presetLayout(p.content.elements), cardCount: p.content.elements.length,
    boardCount: p.content.boards.length, scaffoldCount: p.content.scaffold.length, variables: presetVariables(p.manifest.variables, p.content)
  });
  const userPresets = async () => {
    const out: { manifest: PresetManifest; content: PresetContent; file: string }[] = [];
    for (const f of await st.list('presets')) {
      if (!f.endsWith('.json')) continue;
      const r = await readJson(st, `presets/${f}`);
      if (!r.ok) continue;
      const v = r.value as { manifest: unknown; content: unknown };
      const m = presetManifestSchema.safeParse(v.manifest);
      const c = presetContentSchema.safeParse(v.content);
      if (m.success && c.success) out.push({ manifest: m.data as PresetManifest, content: c.data as PresetContent, file: f });
    }
    return out;
  };
  const loadPreset = async (id: string): Promise<{ manifest: PresetManifest; content: PresetContent; builtIn: boolean }> => {
    const b = starterPresets().find((p) => p.manifest.id === id);
    if (b) return { manifest: b.manifest, content: structuredClone(b.content), builtIn: true };
    const u = (await userPresets()).find((p) => p.manifest.id === id);
    if (!u) throw new Error('That preset isn’t there any more.');
    return { ...u, builtIn: false };
  };
  const collectBoards = async (rootIds: string[]): Promise<Board[]> => {
    const out: Board[] = [];
    const queue = [...rootIds];
    const seen = new Set<string>();
    while (queue.length && out.length < 2000) {
      const id = queue.shift()!;
      if (seen.has(id)) continue;
      seen.add(id);
      try {
        const b = await ws.loadBoard(id);
        out.push(b);
        queue.push(...referencedBoards(Object.values(b.elements)));
      } catch {
        // a board card whose board is gone
      }
    }
    return out;
  };
  const migrateElements = (elements: BoardElement[]): BoardElement[] => {
    const fake = { schemaVersion: 1, id: 'preset', title: '', elements: Object.fromEntries(elements.map((e) => [e.id, e])) };
    return Object.values(migrateBoard(fake).doc.elements);
  };

  const indexStatus: IndexStatus = { state: 'off', files: 0, folders: 0, current: null, queued: 0, lastScanAt: null, everything: false, message: null };

  const api: MosaicApi = {
    platform: 'android',
    app: {
      info: async () => ({ version: __MOSAIC_VERSION__, root: '', dataDir: '', isPackaged: true, platform: 'android' }),
      log: (level, message) => log(level, message),
      diagnostics: async () => {
        const text = [
          `Mosaic ${__MOSAIC_VERSION__} (Android${st.kind === 'memory' ? ', preview' : ''})`,
          navigator.userAgent,
          `${ws.listBoards().length} boards`,
          '',
          ...logLines.slice(-80)
        ].join('\n');
        await navigator.clipboard?.writeText(text).catch(noop);
        return text;
      },
      openLogs: noop,
      onCommand: off
    },
    capture: {
      open: noop, close: noop,
      submit: async () => ({ ok: false, boardTitle: '', count: 0, message: NOT_HERE }),
      snip: async () => null,
      onShown: off, onIncoming: off, screenshotToBoard: noop, onScreenshot: off
    },
    snip: { job: async () => null, done: noop },
    settings: {
      get: async () => structuredClone(settings),
      update: async (patch) => {
        settings = { ...settings, ...patch, ...PHONE_FIXED, schemaVersion: settings.schemaVersion };
        await writeJson(st, 'settings.json', settings);
        return structuredClone(settings);
      }
    },
    workspace: {
      current: async () => ({ workspace: structuredClone(ws.workspace), dir: '' }),
      listBoards: async () => ws.listBoards(),
      loadBoard: (id) => ws.loadBoard(id),
      saveBoard: async (board) => {
        const s = await ws.saveBoard(board);
        ws.maybeSnapshot(board).catch((err: unknown) => log('warn', `version snapshot failed: ${String(err)}`));
        return s;
      },
      createBoard: (title, parentId) => ws.createBoard(title, parentId),
      trashBoard: (id) => ws.trashBoard(id),
      renameBoard: (id, title) => ws.renameBoard(id, title),
      move: async () => ({ done: false, message: NOT_HERE, restarting: false }),
      useFolder: async () => ({ done: false, message: NOT_HERE, restarting: false }),
      showFolder: noop
    },
    index: {
      get: async () => ws.snapshot(),
      onChanged: (cb) => ws.onChange(cb)
    },
    importer: { pickMilanote: async () => null },
    claude: {
      status: () => Promise.reject(new Error(NOT_HERE)),
      onStatus: off,
      activity: async () => [],
      onActivity: off,
      clearActivity: async () => {},
      undoLast: async () => ({ ok: false, error: NOT_HERE }),
      trustSession: () => Promise.reject(new Error(NOT_HERE)),
      setup: () => Promise.reject(new Error(NOT_HERE)),
      addToDesktop: () => Promise.reject(new Error(NOT_HERE)),
      findCard: async () => null,
      onRun: off,
      ready: noop
    },
    backups: {
      list: async () => [],
      backupNow: async () => [],
      restore: () => Promise.reject(new Error(NOT_HERE)),
      showFolder: noop
    },
    trash: {
      list: () => ws.listTrash(),
      putElements: (boardId, elements) => ws.trashElements(boardId, elements),
      take: (id) => ws.takeTrashEntry(id),
      restoreToClosedBoard: (boardId, elements) => ws.addElementsToBoard(boardId, elements)
    },
    assets: {
      saveImage: (bytes, ext) => saveAsset(st, bytes, ext),
      importImages: async (paths) => paths.map((path) => ({ path, skipped: 'error' as const })),
      pickImages: async () => {
        const files = await pickFiles('image/*', true);
        const out = [];
        for (const f of files) {
          const ext = MIME_EXT[f.type] ?? normalizeExt(f.name.slice(f.name.lastIndexOf('.') + 1));
          if (!ext) {
            out.push({ path: f.name, skipped: 'type' as const });
            continue;
          }
          if (f.size > MAX_IMAGE_BYTES) {
            out.push({ path: f.name, skipped: 'size' as const });
            continue;
          }
          try {
            out.push({ path: f.name, asset: await saveAsset(st, new Uint8Array(await f.arrayBuffer()), ext) });
          } catch {
            out.push({ path: f.name, skipped: 'error' as const });
          }
        }
        return out;
      }
    },
    links: { preview: () => Promise.reject(new Error('Link previews are off on the phone.')) },
    versions: {
      list: (boardId) => ws.listVersions(boardId),
      load: (boardId, versionId) => ws.loadVersion(boardId, versionId),
      saveNow: (board) => ws.saveVersion(board, true)
    },
    files: {
      pathFor: () => '',
      info: async (paths) => paths.map((path) => ({ path, name: path.split(/[\\/]/).pop() ?? path, ext: '', kind: 'missing' as const, size: null, mtime: null, cloud: false })),
      shortcutTarget: async () => null,
      list: async (dir) => ({ path: dir, entries: [], total: 0, truncated: false }),
      peek: async () => [],
      summary: async (dir) => ({ path: dir, files: 0, folders: 0, bytes: 0, partial: false, computedAt: new Date().toISOString() }),
      watch: noop, unwatch: noop, onFolderChanged: off,
      pickFiles: async () => [],
      pickFolder: async () => null,
      open: () => Promise.reject(new Error('Files on a computer can’t be opened from the phone.')),
      openWith: async () => {},
      showInFolder: noop,
      mediaUrl: async () => null,
      textHead: async () => '',
      clipboardPaths: async () => [],
      findMoved: async () => [],
      copyPath: async (path) => {
        await navigator.clipboard?.writeText(path).catch(noop);
      }
    },
    fileOps: {
      rename: async () => null, transfer: async () => [], newFolder: async () => null, undo: async () => null, list: async () => []
    },
    covers: { all: async () => ({}), set: async () => ({}) },
    thumbs: { get: async () => null, store: async () => null },
    search: {
      cards: async (text, limit) => ws.searchCards(text, limit),
      boards: async (text) => ws.searchBoards(text),
      files: async () => ({ hits: [], source: 'none', tookMs: 0 }),
      status: async () => indexStatus,
      onStatus: off, pause: noop, resume: noop, rescan: noop
    },
    presets: {
      list: async () => {
        const out = starterPresets().map((p) => summarizePreset(p, true, null));
        const seen = new Set(out.map((s) => s.manifest.id));
        for (const p of await userPresets()) {
          if (seen.has(p.manifest.id)) continue;
          seen.add(p.manifest.id);
          out.push(summarizePreset(p, false, p.file));
        }
        return out;
      },
      save: async (input: SavePresetInput) => {
        const boards = await collectBoards(referencedBoards(input.elements));
        const content: PresetContent = { title: input.title, elements: input.elements, boards, scaffold: input.scaffold };
        const manifest: PresetManifest = {
          format: 'mosaic-preset', schemaVersion: PRESET_SCHEMA_VERSION, id: newId(), name: input.name.trim() || 'Untitled preset',
          description: input.description, author: input.author, version: '1', createdAt: new Date().toISOString(), preview: null,
          variables: input.variables, tags: [], insertAs: input.insertAs
        };
        if (!presetContentSchema.safeParse(content).success) throw new Error('Those cards couldn’t be saved as a preset.');
        const file = `${manifest.id}.json`;
        await writeJson(st, `presets/${file}`, { manifest, content });
        return summarizePreset({ manifest, content }, false, file);
      },
      insert: async (id, values, mode, parentBoardId): Promise<PresetInsertResult> => {
        const p = await loadPreset(id);
        const holderId = mode === 'board' ? newId() : parentBoardId;
        const made = instantiatePreset(p.content, values, holderId);
        let elements = made.elements;
        const boards = made.boards;
        if (mode === 'board') {
          const holder = newBoard(made.title || p.manifest.name, parentBoardId, holderId);
          for (const e of elements) holder.elements[e.id] = e;
          boards.unshift(holder);
          elements = [makeElement({ elements: {} } as unknown as Board, { type: 'board', content: { boardId: holder.id, color: null } })];
        }
        const summaries: BoardSummary[] = [];
        for (const b of boards) summaries.push(await ws.saveBoard(b));
        return { title: made.title, elements, boards: summaries };
      },
      checkScaffold: async () => ({ plan: { items: [], unknownRoots: [], needsBase: false, problems: [NOT_HERE] }, exists: [] }),
      scaffold: async () => ({ kind: 'problems', problems: ['Folders can only be made in Mosaic on a computer. The cards were added.'] }),
      importFile: async () => {
        const [f] = await pickFiles('*/*', false);
        if (!f) return null;
        const parts = unzip(new Uint8Array(await f.arrayBuffer()), (n) => n === 'manifest.json' || n === 'content.json' || n.startsWith('assets/'), 'preset file');
        const m = presetManifestSchema.safeParse(parseJson(textIn(parts, 'manifest.json'), 'preset file'));
        if (!m.success) throw new Error('That preset file is damaged or was made by a newer Mosaic.');
        if (m.data.schemaVersion > PRESET_SCHEMA_VERSION) throw new Error('That preset was made by a newer version of Mosaic. Update Mosaic to use it.');
        const c = presetContentSchema.safeParse(parseJson(textIn(parts, 'content.json'), 'preset file'));
        if (!c.success) throw new Error('That preset file is damaged.');
        const renames = new Map<string, string>();
        for (const [name, bytes] of Object.entries(parts)) {
          const a = name.slice(7);
          if (!name.startsWith('assets/') || !ASSET_NAME.test(a)) continue;
          const stored = await saveAsset(st, bytes, a.slice(a.lastIndexOf('.') + 1));
          if (stored !== a) renames.set(a, stored);
        }
        const content = renameAssets<PresetContent>({
          title: c.data.title,
          elements: migrateElements(c.data.elements as BoardElement[]),
          boards: (c.data.boards as Board[]).map((b) => migrateBoard(b).doc),
          scaffold: c.data.scaffold
        }, renames);
        const ids = new Set((await api.presets.list()).map((s) => s.manifest.id));
        const manifest = { ...(m.data as PresetManifest), preview: null, ...(ids.has(m.data.id) ? { id: newId() } : {}) };
        const file = `${isSafeId(manifest.id) ? manifest.id : newId()}.json`;
        await writeJson(st, `presets/${file}`, { manifest, content });
        return summarizePreset({ manifest, content }, false, file);
      },
      exportFile: async (id) => {
        const p = await loadPreset(id);
        const assets = await readAssets(st, collectAssets([p.content.elements.map((e) => e.content), p.content.boards.map((b) => [b.cover, Object.values(b.elements).map((e) => e.content)])]));
        const entries: Record<string, Uint8Array> = {
          'manifest.json': bytesOf({ ...p.manifest, preview: null }),
          'content.json': bytesOf(p.content)
        };
        for (const [n, b] of assets) entries[`assets/${n}`] = b;
        const name = `${fileSafeName(p.manifest.name, 'Preset')}${PRESET_EXT}`;
        return (await st.saveCopy(name, 'application/zip', zip(entries, ['manifest.json', 'content.json']))) ? name : null;
      },
      remove: async (id) => {
        const u = (await userPresets()).find((p) => p.manifest.id === id);
        if (!u) return false;
        if (!confirm(`Remove the preset “${u.manifest.name}” from this phone?`)) return false;
        await st.move(`presets/${u.file}`, `trash/preset-${u.file.replace(/\.json$/, '')}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
        return true;
      },
      showFolder: noop
    },
    packages: {
      exportBoard: async (boardId) => {
        const boards = await collectBoards([boardId]);
        const root = boards[0];
        if (!root) throw new Error('That board couldn’t be read.');
        const assets = await readAssets(st, collectAssets(boards.map((b) => [b.cover, Object.values(b.elements).map((e) => e.content)])));
        const manifest: BoardPackageManifest = {
          format: 'mosaic-board', schemaVersion: BOARD_PACKAGE_SCHEMA_VERSION, title: root.title, createdAt: new Date().toISOString(),
          author: settings.authorName, mode: 'reference', rootBoardId: root.id, embedded: []
        };
        const entries: Record<string, Uint8Array> = { 'manifest.json': bytesOf(manifest), 'content.json': bytesOf({ boards }) };
        for (const [n, b] of assets) entries[`assets/${n}`] = b;
        const name = `${fileSafeName(root.title, 'Board')}${BOARD_PACKAGE_EXT}`;
        return (await st.saveCopy(name, 'application/zip', zip(entries, ['manifest.json', 'content.json']))) ? name : null;
      },
      importBoard: async (_path, parentBoardId): Promise<PackageImportResult | null> => {
        const [f] = await pickFiles('*/*', false);
        if (!f) return null;
        return importBoardBytes(new Uint8Array(await f.arrayBuffer()), parentBoardId);
      }
    },
    exports: {
      image: () => Promise.reject(new Error('Pictures and PDFs of a board can be made in Mosaic on a computer.')),
      markdown: async (title, markdown, assets) => {
        const base = fileSafeName(title, 'Board');
        const pics = await readAssets(st, assets);
        if (!pics.size) return (await st.saveCopy(`${base}.md`, 'text/markdown', strToU8(markdown))) ? `${base}.md` : null;
        const entries: Record<string, Uint8Array> = { [`${base}.md`]: strToU8(markdown) };
        for (const [n, b] of pics) entries[n] = b;
        return (await st.saveCopy(`${base}.zip`, 'application/zip', zip(entries, [`${base}.md`]))) ? `${base}.zip` : null;
      }
    },
    themes: {
      list: listThemes,
      save: async (input) => {
        const all = await listThemes();
        const existing = all.find((s) => s.theme.id === input.id);
        const theme = normalizeTheme({ ...input, id: !existing || existing.builtIn ? newId() : input.id });
        return storeTheme(theme, existing && !existing.builtIn ? existing.file : null);
      },
      importFile: async () => {
        const [f] = await pickFiles('*/*', false);
        if (!f) return null;
        const parts = unzip(new Uint8Array(await f.arrayBuffer()), (n) => n === 'theme.json' || n.startsWith('images/'), 'theme file');
        const json = parseJson(textIn(parts, 'theme.json'), 'theme file') as Record<string, unknown>;
        if (json.format !== 'mosaic-theme') throw new Error('That isn’t a Mosaic theme file.');
        const theme = normalizeTheme(json);
        for (const [name, bytes] of Object.entries(parts)) {
          if (!name.startsWith('images/')) continue;
          const img = name.slice(7);
          const stored = await saveAsset(st, bytes, img.slice(img.lastIndexOf('.') + 1)).catch(() => null);
          if (stored && stored !== img && theme.canvas.image.asset === img) theme.canvas.image.asset = stored;
        }
        const ids = new Set((await listThemes()).map((s) => s.theme.id));
        return storeTheme(ids.has(theme.id) ? { ...theme, id: newId() } : theme, null);
      },
      exportFile: async (id) => {
        const s = (await listThemes()).find((t) => t.theme.id === id);
        if (!s) throw new Error('That theme doesn’t exist any more.');
        const entries: Record<string, Uint8Array> = { 'theme.json': bytesOf(s.theme) };
        for (const img of themeImages(s.theme)) {
          const b = await st.readBytes(`assets/${img}`);
          if (!b) throw new Error('A picture this theme uses is missing. Choose the picture again.');
          entries[`images/${img}`] = b;
        }
        const name = `${fileSafeName(s.theme.name, 'Theme')}${THEME_EXT}`;
        return (await st.saveCopy(name, 'application/zip', zip(entries, ['theme.json']))) ? name : null;
      },
      remove: async (id) => {
        const s = (await userThemes()).find((t) => t.theme.id === id);
        if (!s?.file) return false;
        if (!confirm(`Remove the theme “${s.theme.name}” from this phone?`)) return false;
        await st.move(`themes/${s.file}`, `trash/theme-${s.file.replace(/\.json$/, '')}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
        return true;
      },
      pickImage: async () => {
        const [f] = await pickFiles('image/*', false);
        if (!f) return null;
        const ext = MIME_EXT[f.type] ?? normalizeExt(f.name.slice(f.name.lastIndexOf('.') + 1));
        if (!ext || ext === 'svg' || ext === 'ico') throw new Error('Choose a PNG, JPEG, GIF, WebP, AVIF or BMP picture.');
        return saveAsset(st, new Uint8Array(await f.arrayBuffer()), ext);
      },
      showFolder: noop
    },
    system: {
      fonts: async () => [],
      hotkeys: async () => ({ quickCapture: 'off', screenshot: 'off' }),
      onOpenFile: off,
      fileTypes: async () => ({ registered: false, supported: false }),
      setFileTypes: async () => ({ registered: false, supported: false })
    },
    exportView: { job: async () => null, capture: async () => {}, finish: noop }
  };

  /** Adds a .mosaicboard as new boards (fresh ids) inside the open board, like on the PC. */
  async function importBoardBytes(bytes: Uint8Array, parentBoardId: string): Promise<PackageImportResult> {
    const parts = unzip(bytes, (n) => n === 'manifest.json' || n === 'content.json' || (n.startsWith('assets/') && ASSET_NAME.test(n.slice(7))), 'board file');
    const m = boardPackageManifestSchema.safeParse(parseJson(textIn(parts, 'manifest.json'), 'board file'));
    if (!m.success) throw new Error('That board file is damaged.');
    if (m.data.schemaVersion > BOARD_PACKAGE_SCHEMA_VERSION) throw new Error('That board was shared from a newer version of Mosaic. Update Mosaic to open it.');
    const c = boardPackageContentSchema.safeParse(parseJson(textIn(parts, 'content.json'), 'board file'));
    if (!c.success) throw new Error('That board file is damaged.');
    const boards = (c.data.boards as Board[]).map((b) => migrateBoard(b).doc);
    const renames = new Map<string, string>();
    for (const [name, data] of Object.entries(parts)) {
      if (!name.startsWith('assets/')) continue;
      const asset = name.slice(7);
      const stored = await saveAsset(st, data, asset.slice(asset.lastIndexOf('.') + 1));
      if (stored !== asset) renames.set(asset, stored);
    }
    const card = makeElement({ elements: {} } as unknown as Board, { type: 'board', content: { boardId: m.data.rootBoardId, color: null } });
    const made = copyBoards([card], boards, parentBoardId);
    const summaries: BoardSummary[] = [];
    for (const b of renameAssets(made.boards, renames)) summaries.push(await ws.saveBoard(b));
    log('info', `imported board package ${m.data.title}: ${summaries.length} board(s)`);
    return { title: m.data.title, element: made.elements[0]!, boards: summaries, embeddedFiles: 0 };
  }

  return { api, ws, storage: st };
}
