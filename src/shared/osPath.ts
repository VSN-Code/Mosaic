/**
 * Windows and Linux write paths differently: "D:\Projects\file.txt" (either slash, any case) versus
 * "/home/me/Projects/file.txt" (forward slash, case matters). Code shared by the main process and the
 * window asks this module instead of assuming one of them. The style is set once at start: the main
 * process from process.platform, the window from what the preload reports. Windows is the default.
 */
let posix = false;

export function setPosixPaths(on: boolean): void {
  posix = on;
}

export const isPosix = (): boolean => posix;

/** This system's folder separator. */
export const sep = (): '\\' | '/' => (posix ? '/' : '\\');

/** Either slash turned into this system's one ("{ROOT}\\a\\b" from a Windows PC works on Linux too). */
export const slashes = (p: string): string => (posix ? p.replace(/\\/g, '/') : p.replace(/\//g, '\\'));

/** Key for comparing paths: Windows ignores case, Linux doesn't. */
export const caseKey = (p: string): string => (posix ? p : p.toLowerCase());

/** A full path on this system: "D:\…" or "\\server\share\…" on Windows, "/…" on Linux. */
export const isAbsolutePath = (p: string): boolean =>
  posix ? p.startsWith('/') && !p.includes('\0') : /^[a-zA-Z]:\\/.test(p) || /^\\\\[^\\]+\\[^\\]+/.test(p);

/** Length of the shortest root ("D:\" or "/"): trailing separators are only dropped above it. */
export const rootLength = (): number => (posix ? 1 : 3);

/** Trailing separators removed, keeping a root like "D:\" or "/". */
export function trimSep(p: string): string {
  let s = p;
  while (s.length > rootLength() && (s.endsWith('/') || s.endsWith('\\'))) s = s.slice(0, -1);
  return s;
}

/** Example shown in messages. */
export const examplePath = (): string => (posix ? '/home/you/Projects/file.txt' : 'D:\\Projects\\file.txt');
