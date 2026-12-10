import { promises as fs } from 'node:fs';
import { dirname } from 'node:path';
import { randomBytes } from 'node:crypto';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Windows can briefly lock files (antivirus, indexer). Retry renames a few times. */
async function renameWithRetry(from: string, to: string): Promise<void> {
  let lastErr: unknown;
  for (let i = 0; i < 8; i++) {
    try {
      await fs.rename(from, to);
      return;
    } catch (err) {
      lastErr = err;
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES') throw err;
      await sleep(25 * (i + 1));
    }
  }
  throw lastErr;
}

/**
 * Crash-safe write (hard rule 5):
 * 1. write to a temp file next to the target and flush it to disk,
 * 2. keep the previous good version as <file>.bak,
 * 3. atomically rename temp -> target.
 * A crash at any point leaves either the old file or the new file, never half of one.
 */
export async function writeFileAtomic(file: string, data: string | Uint8Array): Promise<void> {
  await fs.mkdir(dirname(file), { recursive: true });
  const tmp = `${file}.${randomBytes(4).toString('hex')}.tmp`;
  const handle = await fs.open(tmp, 'w');
  try {
    await handle.writeFile(data);
    await handle.sync();
  } finally {
    await handle.close();
  }
  try {
    await fs.copyFile(file, `${file}.bak`);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
  await renameWithRetry(tmp, file);
}

export async function writeJsonAtomic(file: string, value: unknown): Promise<void> {
  await writeFileAtomic(file, JSON.stringify(value, null, 2) + '\n');
}

export type ReadJsonResult = { ok: true; value: unknown; fromBackup: boolean } | { ok: false; missing: boolean; error?: string };

/** Reads JSON; if the main file is damaged or missing, falls back to <file>.bak. */
export async function readJsonWithRecovery(file: string): Promise<ReadJsonResult> {
  const tryRead = async (f: string): Promise<{ value?: unknown; missing: boolean; error?: string }> => {
    try {
      const text = await fs.readFile(f, 'utf8');
      return { value: JSON.parse(text.replace(/^\uFEFF/, '')), missing: false };
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      return { missing: code === 'ENOENT', error: (err as Error).message };
    }
  };
  const main = await tryRead(file);
  if (main.value !== undefined) return { ok: true, value: main.value, fromBackup: false };
  const bak = await tryRead(`${file}.bak`);
  if (bak.value !== undefined) return { ok: true, value: bak.value, fromBackup: true };
  return { ok: false, missing: main.missing && bak.missing, error: main.error };
}

export async function exists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

/** Removes leftover *.tmp files from interrupted saves. Only touches our own .tmp pattern. */
export async function cleanupTempFiles(dir: string): Promise<number> {
  let n = 0;
  let entries: string[];
  try {
    entries = await fs.readdir(dir);
  } catch {
    return 0;
  }
  for (const e of entries) {
    if (/\.[0-9a-f]{8}\.tmp$/.test(e)) {
      await fs.rm(`${dir}/${e}`, { force: true });
      n++;
    }
  }
  return n;
}
