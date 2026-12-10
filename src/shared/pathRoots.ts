/** Path roots: named folders (e.g. PROJECTS = D:\Projects) that make stored paths portable between PCs. */
import type { PathRoot } from './settings';
import { caseKey, isPosix, sep, slashes, trimSep } from './osPath';

export const ROOT_NAME = /^[A-Z0-9_]{1,32}$/;
const ALIAS = /^\{([A-Z0-9_]{1,32})\}(?:[\\/](.*))?$/;

/** One slash style and no trailing separator (Windows paths also compare without case: see caseKey). */
export function normPath(p: string): string {
  return trimSep(slashes(p.trim()));
}

function samePrefix(path: string, root: string): boolean {
  const p = caseKey(normPath(path));
  const r = caseKey(normPath(root));
  if (p === r) return true;
  return p.startsWith(r.endsWith(sep()) ? r : `${r}${sep()}`);
}

/** "{ROOT}\\rest" for the longest matching root, or the plain path when no root matches. */
export function toAlias(path: string, roots: PathRoot[]): string {
  const p = normPath(path);
  let best: PathRoot | null = null;
  for (const r of roots) {
    if (!r.path || !ROOT_NAME.test(r.name) || !samePrefix(p, r.path)) continue;
    if (!best || normPath(r.path).length > normPath(best.path).length) best = r;
  }
  if (!best) return p;
  const rest = p.slice(normPath(best.path).length).replace(/^[\\/]+/, '');
  return rest ? `{${best.name}}${sep()}${rest}` : `{${best.name}}`;
}

export function aliasRoot(alias: string): string | null {
  return ALIAS.exec(alias)?.[1] ?? null;
}

/** Full path for an alias, or null when its root isn't known on this PC. Plain paths come back unchanged. */
export function resolveAlias(alias: string, roots: PathRoot[]): string | null {
  const m = ALIAS.exec(alias);
  if (!m) return alias ? normPath(alias) : null;
  const root = roots.find((r) => r.name === m[1]);
  if (!root?.path) return null;
  const base = normPath(root.path);
  const rest = m[2] ? slashes(m[2]) : '';
  if (!rest) return base;
  return base.endsWith(sep()) ? `${base}${rest}` : `${base}${sep()}${rest}`;
}

/** Path to use for a file/folder card: its alias if that resolves here, else the stored full path. */
export function cardPath(c: { alias?: string; path?: string }, roots: PathRoot[]): { path: string | null; unknownRoot: string | null } {
  const alias = c.alias ?? '';
  const root = aliasRoot(alias);
  if (root) {
    const resolved = resolveAlias(alias, roots);
    if (resolved) return { path: resolved, unknownRoot: null };
    return { path: c.path || null, unknownRoot: root };
  }
  return { path: c.path || alias || null, unknownRoot: null };
}

export function baseName(p: string): string {
  const s = normPath(p);
  const i = s.lastIndexOf(sep());
  return i >= 0 && i < s.length - 1 ? s.slice(i + 1) : s;
}

export function extOf(name: string): string {
  const i = name.lastIndexOf('.');
  return i > 0 ? name.slice(i + 1).toLowerCase() : '';
}

export function dirName(p: string): string {
  const s = normPath(p);
  const i = s.lastIndexOf(sep());
  if (isPosix()) return i < 0 ? s : i === 0 ? '/' : s.slice(0, i);
  if (i <= 0) return s;
  return i === 2 && s[1] === ':' ? s.slice(0, 3) : s.slice(0, i);
}

/** Wildcard match for smart folders: "*.blend; *.fbx", case-insensitive. */
export function matchesPattern(name: string, pattern: string): boolean {
  const parts = pattern.split(/[;,]/).map((p) => p.trim()).filter(Boolean);
  if (!parts.length) return true;
  const n = name.toLowerCase();
  return parts.some((p) => {
    const re = new RegExp(`^${p.toLowerCase().replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`);
    return re.test(n);
  });
}

/** Text that looks like one or more full paths (one per line, quotes allowed). */
export function parsePastedPaths(text: string): string[] {
  const lines = text.split(/\r?\n/).map((l) => l.trim().replace(/^"(.*)"$/, '$1')).filter(Boolean);
  if (!lines.length || lines.length > 200) return [];
  const isPath = (l: string) => (isPosix() && l.startsWith('/')) || /^[a-zA-Z]:[\\/]/.test(l) || /^\\\\[^\\]+\\[^\\]+/.test(l) || /^\{[A-Z0-9_]+\}([\\/]|$)/.test(l);
  return lines.every(isPath) ? lines : [];
}
