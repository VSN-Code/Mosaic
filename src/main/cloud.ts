/**
 * Detects cloud-only placeholder files (OneDrive "online-only" etc.) WITHOUT opening them.
 * Opening or reading such a file makes Windows download it, which Mosaic must never cause by itself.
 * Windows file attributes tell us: RECALL_ON_DATA_ACCESS / RECALL_ON_OPEN / OFFLINE.
 */
import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import { basename, dirname } from 'node:path';

const CLOUD_BITS = 0x400000 | 0x40000 | 0x1000;
const TTL_MS = 30_000;

const SCRIPT = [
  "$ErrorActionPreference='SilentlyContinue'",
  '[Console]::OutputEncoding=[Text.Encoding]::UTF8',
  "Get-ChildItem -LiteralPath $env:MOSAIC_DIR -Force | ForEach-Object { '{0}|{1}' -f [int64]$_.Attributes.value__, $_.Name }"
].join('; ');

interface Entry { at: number; mtime: number; attrs: Map<string, number> }
const cache = new Map<string, Entry>();
const inflight = new Map<string, Promise<Map<string, number>>>();
let running = 0;
const waiting: (() => void)[] = [];

async function slot<T>(fn: () => Promise<T>): Promise<T> {
  if (running >= 2) await new Promise<void>((r) => waiting.push(r));
  running++;
  try {
    return await fn();
  } finally {
    running--;
    waiting.shift()?.();
  }
}

function readAttributes(dir: string): Promise<Map<string, number>> {
  return slot(
    () =>
      new Promise((resolve) => {
        execFile(
          'powershell.exe',
          ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', SCRIPT],
          { env: { ...process.env, MOSAIC_DIR: dir }, timeout: 20_000, windowsHide: true, maxBuffer: 64 * 1024 * 1024 },
          (_err, stdout) => {
            const map = new Map<string, number>();
            for (const line of String(stdout ?? '').split(/\r?\n/)) {
              const i = line.indexOf('|');
              if (i <= 0) continue;
              const n = Number(line.slice(0, i));
              if (Number.isFinite(n)) map.set(line.slice(i + 1).toLowerCase(), n);
            }
            resolve(map);
          }
        );
      })
  );
}

/** Attributes of everything directly inside `dir` (lower-case name -> Windows attribute bits). Cached briefly. */
export async function dirAttributes(dir: string): Promise<Map<string, number>> {
  if (process.platform !== 'win32') return new Map();
  const mtime = await fs.stat(dir).then((s) => s.mtimeMs).catch(() => 0);
  const hit = cache.get(dir);
  if (hit && hit.mtime === mtime && Date.now() - hit.at < TTL_MS) return hit.attrs;
  const pending = inflight.get(dir);
  if (pending) return pending;
  const p = readAttributes(dir).then((attrs) => {
    cache.set(dir, { at: Date.now(), mtime, attrs });
    if (cache.size > 500) cache.delete(cache.keys().next().value as string);
    inflight.delete(dir);
    return attrs;
  });
  inflight.set(dir, p);
  return p;
}

export const isCloudAttr = (attrs: number | undefined): boolean => attrs !== undefined && (attrs & CLOUD_BITS) !== 0;

/**
 * True when the file is only in the cloud. When we can't tell, `unknownMeans` decides
 * (callers that would read the file pass true, to stay on the safe side).
 */
export async function isCloudOnly(path: string, unknownMeans = true): Promise<boolean> {
  if (process.platform !== 'win32') return false;
  const attrs = await dirAttributes(dirname(path));
  const a = attrs.get(basename(path).toLowerCase());
  if (a === undefined) return unknownMeans;
  return isCloudAttr(a);
}
