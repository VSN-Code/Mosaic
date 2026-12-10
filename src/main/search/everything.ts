/**
 * Optional speed-up: when voidtools Everything and its command-line tool (es.exe) are installed and running,
 * file-name searches ask Everything instead of Mosaic's own index. Never required: on any problem we fall
 * back to the built-in index.
 */
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { parseEverythingCsv, queryWords, type FileHit } from '@shared/search';

const RECHECK_MS = 60_000;
const TIMEOUT_MS = 3000;

function candidates(): string[] {
  const out: string[] = [];
  for (const base of [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.ProgramW6432]) {
    if (base) out.push(join(base, 'Everything', 'es.exe'), join(base, 'Everything 1.5a', 'es.exe'));
  }
  if (process.env.LOCALAPPDATA) out.push(join(process.env.LOCALAPPDATA, 'Programs', 'Everything', 'es.exe'));
  return out;
}

function run(exe: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(exe, args, { timeout: TIMEOUT_MS, windowsHide: true, maxBuffer: 16 * 1024 * 1024, encoding: 'utf8' }, (err, out) => {
      if (err) reject(err);
      else resolve(out);
    });
  });
}

export class Everything {
  private exe: string | null = null;
  private ok = false;
  private checkedAt = 0;
  private checking: Promise<boolean> | null = null;
  /** Some older es.exe versions don't know every option; then we ask with fewer. */
  private simple = false;

  constructor(private readonly override: () => string | null = () => null) {}

  private locate(): Promise<string | null> {
    const own = this.override();
    if (own && existsSync(own)) return Promise.resolve(own);
    const found = candidates().find((p) => existsSync(p));
    if (found) return Promise.resolve(found);
    return run('where.exe', ['es.exe'])
      .then((out) => out.split(/\r?\n/).map((l) => l.trim()).find((l) => l && existsSync(l)) ?? null)
      .catch(() => null);
  }

  /** True when es.exe is there and Everything answers. Checked at most once a minute. */
  available(): Promise<boolean> {
    if (Date.now() - this.checkedAt < RECHECK_MS) return Promise.resolve(this.ok);
    if (this.checking) return this.checking;
    this.checking = (async () => {
      this.exe = await this.locate();
      this.ok = false;
      if (this.exe) {
        try {
          await run(this.exe, ['-get-everything-version']);
          this.ok = true;
        } catch {
          this.ok = false;
        }
      }
      this.checkedAt = Date.now();
      this.checking = null;
      return this.ok;
    })();
    return this.checking;
  }

  /** Files whose names contain every word, or null when Everything can't answer. */
  async search(text: string, limit = 2000): Promise<Omit<FileHit, 'score'>[] | null> {
    const words = queryWords(text);
    if (!words.length || !(await this.available()) || !this.exe) return null;
    const full = ['-csv', '-size', '-dm', '-attributes', '-date-format', '1', '-size-format', '1', '-cp', '65001'];
    const args = [...(this.simple ? ['-csv', '-size', '-dm'] : full), '-n', String(limit), ...words];
    try {
      return parseEverythingCsv(await run(this.exe, args));
    } catch {
      if (!this.simple) {
        this.simple = true;
        try {
          return parseEverythingCsv(await run(this.exe, ['-csv', '-size', '-dm', '-n', String(limit), ...words]));
        } catch {
          /* fall through */
        }
      }
      this.checkedAt = 0;
      return null;
    }
  }
}
