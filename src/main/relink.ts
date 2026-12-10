/**
 * Finding a file that was moved: look in the path roots and around where it used to be
 * for something with the same name (and ideally the same size and date). Read-only and time-limited.
 */
import { caseKey } from '@shared/osPath';
import { promises as fs, type Dirent } from 'node:fs';
import { join } from 'node:path';
import type { MovedCandidate } from '@shared/api';
import { dirName, normPath } from '@shared/pathRoots';

const SKIP = new Set(['$recycle.bin', 'system volume information', 'node_modules', '.git', 'windows', 'program files', 'program files (x86)', 'programdata', 'appdata']);
const MAX_ENTRIES = 200_000;
const MAX_MS = 20_000;

async function nearestExisting(p: string | null): Promise<string | null> {
  let cur = p ? normPath(p) : null;
  while (cur) {
    const st = await fs.stat(cur).catch(() => null);
    if (st?.isDirectory()) return cur;
    const up = dirName(cur);
    if (up === cur) return null;
    cur = up;
  }
  return null;
}

export async function findMoved(name: string, size: number | null, mtime: string | null, near: string | null, roots: string[]): Promise<MovedCandidate[]> {
  const want = name.toLowerCase();
  const wantTime = mtime ? Date.parse(mtime) : NaN;
  const start = await nearestExisting(near);
  // look near the old place first (two folders up), then in each path root
  const bases: string[] = [];
  if (start) bases.push(dirName(dirName(start)));
  for (const r of roots) if (r) bases.push(normPath(r));
  const seenBase = new Set<string>();
  const seenDir = new Set<string>();
  const found = new Map<string, MovedCandidate>();
  const began = Date.now();
  let count = 0;

  for (const base of bases) {
    const key = caseKey(base);
    if (seenBase.has(key)) continue;
    seenBase.add(key);
    const queue = [base];
    while (queue.length) {
      if (count > MAX_ENTRIES || Date.now() - began > MAX_MS) break;
      const dir = queue.shift()!;
      const dk = caseKey(dir);
      if (seenDir.has(dk)) continue;
      seenDir.add(dk);
      let items: Dirent[];
      try {
        items = await fs.readdir(dir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const d of items) {
        count++;
        if (d.isSymbolicLink()) continue;
        if (d.isDirectory()) {
          if (!SKIP.has(d.name.toLowerCase())) queue.push(join(dir, d.name));
          continue;
        }
        if (d.name.toLowerCase() !== want) continue;
        const path = join(dir, d.name);
        const st = await fs.stat(path).catch(() => null);
        if (!st) continue;
        let score = 1;
        if (size !== null && st.size === size) score++;
        if (!Number.isNaN(wantTime) && Math.abs(st.mtimeMs - wantTime) < 2000) score++;
        found.set(caseKey(path), { path, size: st.size, mtime: st.mtime.toISOString(), score });
      }
    }
  }
  return [...found.values()].sort((a, b) => b.score - a.score || a.path.length - b.path.length).slice(0, 20);
}
