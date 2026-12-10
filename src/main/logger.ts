import { appendFileSync, existsSync, renameSync, statSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

type Level = 'debug' | 'info' | 'warn' | 'error';
const MAX_BYTES = 2 * 1024 * 1024;
const KEEP = 5;

let logFile: string | null = null;

export function initLogger(logDir: string): void {
  logFile = join(logDir, 'mosaic.log');
}

function rotate(file: string): void {
  try {
    if (!existsSync(file) || statSync(file).size < MAX_BYTES) return;
    const oldest = `${file}.${KEEP}`;
    if (existsSync(oldest)) unlinkSync(oldest);
    for (let i = KEEP - 1; i >= 1; i--) {
      const f = `${file}.${i}`;
      if (existsSync(f)) renameSync(f, `${file}.${i + 1}`);
    }
    renameSync(file, `${file}.1`);
  } catch {
    // logging must never crash the app
  }
}

function fmt(v: unknown): string {
  if (v instanceof Error) return `${v.name}: ${v.message}\n${v.stack ?? ''}`;
  if (typeof v === 'string') return v;
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}

function write(level: Level, scope: string, parts: unknown[]): void {
  const line = `${new Date().toISOString()} [${level.toUpperCase()}] [${scope}] ${parts.map(fmt).join(' ')}\n`;
  if (process.env.MOSAIC_LOG_CONSOLE !== '0') {
    (level === 'error' ? console.error : console.log)(line.trimEnd());
  }
  if (!logFile) return;
  try {
    rotate(logFile);
    appendFileSync(logFile, line, 'utf8');
  } catch {
    // ignore
  }
}

export function createLogger(scope: string) {
  return {
    debug: (...p: unknown[]) => write('debug', scope, p),
    info: (...p: unknown[]) => write('info', scope, p),
    warn: (...p: unknown[]) => write('warn', scope, p),
    error: (...p: unknown[]) => write('error', scope, p)
  };
}
export type Logger = ReturnType<typeof createLogger>;
