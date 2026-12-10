import { mkdtempSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

/** Unit tests write only inside the repo's git-ignored test-output folder. */
export function tmpDir(prefix: string): string {
  const base = resolve(__dirname, '../../test-output/unit');
  mkdirSync(base, { recursive: true });
  return mkdtempSync(join(base, `${prefix}-`));
}
