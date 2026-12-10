/**
 * Reading a Milanote export the person picked (Phase 7): a connector JSON file, a Markdown file, or a
 * zip of them with pictures. Pictures are stored in the workspace's assets; nothing in the zip is
 * written anywhere else, and a file that is only in OneDrive is not opened (that would download it).
 */
import { promises as fs } from 'node:fs';
import { basename, extname } from 'node:path';
import type { ImportSource } from '@shared/api';
import { normalizeExt, saveAssetBuffer } from './assets';
import { isCloudOnly } from './cloud';
import { readZip, textOf } from './zipio';
import { createLogger } from './logger';

const log = createLogger('milanote-import');

const TEXT_EXT = new Set(['.md', '.markdown', '.txt']);
const MAX_TEXT = 50 * 1024 * 1024;
const MAX_ZIP_MEMORY = 600 * 1024 * 1024;

export async function readMilanoteFile(path: string, assetsDir: string): Promise<ImportSource> {
  if (await isCloudOnly(path, false)) {
    throw new Error('This file is only in OneDrive. Make it available on this PC first (right-click → Always keep on this device).');
  }
  const ext = extname(path).toLowerCase();
  const name = basename(path, extname(path));
  const st = await fs.stat(path);
  if (ext === '.json' || TEXT_EXT.has(ext)) {
    if (st.size > MAX_TEXT) throw new Error('The file is too big to import (over 50 MB).');
    const text = await fs.readFile(path, 'utf8');
    return ext === '.json' ? { name, json: text, markdown: [], images: {} } : { name, markdown: [{ name, text }], images: {} };
  }
  if (ext !== '.zip') throw new Error('Choose a Milanote export: a .zip, .md, .txt or .json file.');
  const parts = await readZip(path, {
    route: (entry) => {
      const e = extname(entry).toLowerCase();
      if (entry.endsWith('/') || entry.split('/').some((p) => p === '..' || p.startsWith('__MACOSX'))) return null;
      if (TEXT_EXT.has(e) || e === '.json') return 'memory';
      return normalizeExt(e.slice(1)) ? 'memory' : null;
    },
    maxMemory: MAX_ZIP_MEMORY,
    maxEntries: 50_000
  });
  const out: ImportSource = { name, markdown: [], images: {} };
  for (const [entry, bytes] of parts) {
    const e = extname(entry).toLowerCase();
    if (TEXT_EXT.has(e)) out.markdown.push({ name: entry, text: textOf(bytes) ?? '' });
    else if (e === '.json') out.json ??= textOf(bytes) ?? undefined;
    else {
      try {
        out.images[entry] = await saveAssetBuffer(assetsDir, bytes, e.slice(1));
      } catch (err) {
        log.warn(`skipped picture ${entry}`, err);
      }
    }
  }
  out.markdown.sort((a, b) => a.name.localeCompare(b.name));
  if (!out.markdown.length && !out.json) throw new Error('No Milanote boards found in this zip.');
  log.info(`read ${path}: ${out.markdown.length} text file(s), ${Object.keys(out.images).length} picture(s)`);
  return out;
}
