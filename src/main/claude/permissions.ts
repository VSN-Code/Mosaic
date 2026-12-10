/**
 * What Claude may touch: boards when allowed, and files only inside the path roots
 * the user ticked in Settings → Claude. Paths are resolved (aliases, "..", junctions and links) before
 * they are compared, so nothing can reach outside a ticked folder by a detour.
 */
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { caseKey, examplePath, sep, slashes, trimSep } from '@shared/osPath';
import type { Settings } from '@shared/settings';
import { resolveAlias } from '@shared/pathRoots';
import type { ToolNeed } from '@shared/claudeTools';
import { isAbsolutePath } from '../files';

export class Refused extends Error {
  readonly code = 'refused';
}

const SETTINGS_HINT = 'The user can change this in Mosaic: Settings → Claude.';

/** Throws Refused when the settings don't allow this kind of tool. */
export function checkNeed(need: ToolNeed, s: Settings): void {
  if (!s.claudeEnabled) throw new Refused(`Claude is switched off in Mosaic. ${SETTINGS_HINT}`);
  if (need === 'none') return;
  if (!s.claudeBoards) throw new Refused(`Mosaic doesn’t let Claude read or change boards right now. ${SETTINGS_HINT}`);
  if (need === 'files' && !allowedRoots(s).length) {
    throw new Refused(`Mosaic doesn’t let Claude look at files yet: no folders are ticked. ${SETTINGS_HINT}`);
  }
  if (need === 'disk' && !s.claudeFileOps) {
    throw new Refused(`Mosaic doesn’t let Claude create folders on disk. ${SETTINGS_HINT}`);
  }
}

export function allowedRoots(s: Settings): { name: string; path: string }[] {
  const ticked = new Set(s.claudeReadRoots);
  return s.pathRoots.filter((r) => ticked.has(r.name) && isAbsolutePath(r.path));
}

/** True when `p` is `dir` or inside it (both already resolved; without case on Windows). */
export function isInside(dir: string, p: string): boolean {
  const d = caseKey(trimSep(path.resolve(dir)));
  const q = caseKey(path.resolve(p));
  return q === d || q.startsWith(d.endsWith(sep()) ? d : `${d}${sep()}`);
}

async function real(p: string): Promise<string> {
  try {
    return await fs.realpath(p);
  } catch {
    // not there (yet): resolve the nearest folder that is, so links in the path still count
    const parent = path.dirname(p);
    if (parent === p) return p;
    return path.join(await real(parent), path.basename(p));
  }
}

/**
 * The full path Claude means (aliases like {PROJECTS}\Videos allowed), if it is inside a ticked folder.
 * Throws Refused otherwise.
 */
export async function allowedPath(input: string, s: Settings): Promise<string> {
  const roots = allowedRoots(s);
  if (!roots.length) throw new Refused(`Mosaic doesn’t let Claude look at files yet: no folders are ticked. ${SETTINGS_HINT}`);
  const raw = slashes(input.trim());
  const expanded = raw.startsWith('{') ? resolveAlias(raw, s.pathRoots) : raw;
  if (!expanded || !isAbsolutePath(expanded)) throw new Refused(`“${input}” isn’t a full path (like ${examplePath()}) or a known path root.`);
  if (/[\0]/.test(expanded)) throw new Refused('That path has characters that aren’t allowed.');
  const resolved = path.resolve(expanded);
  const target = await real(resolved);
  for (const r of roots) {
    const root = await real(path.resolve(r.path));
    if (isInside(root, target)) return resolved;
  }
  throw new Refused(`Claude may only use files inside: ${roots.map((r) => `{${r.name}} (${r.path})`).join(', ')}. ${SETTINGS_HINT}`);
}
