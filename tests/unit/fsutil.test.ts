import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cleanupTempFiles, readJsonWithRecovery, writeJsonAtomic } from '../../src/main/fsutil';
import { tmpDir } from './helpers';

describe('atomic JSON files', () => {
  it('writes and reads back', async () => {
    const f = join(tmpDir('fs'), 'a.json');
    await writeJsonAtomic(f, { n: 1 });
    expect(await readJsonWithRecovery(f)).toEqual({ ok: true, value: { n: 1 }, fromBackup: false });
  });

  it('keeps the previous version as .bak and leaves no temp files', async () => {
    const dir = tmpDir('fs');
    const f = join(dir, 'a.json');
    await writeJsonAtomic(f, { n: 1 });
    await writeJsonAtomic(f, { n: 2 });
    expect(JSON.parse(readFileSync(`${f}.bak`, 'utf8'))).toEqual({ n: 1 });
    expect(readdirSync(dir).filter((x) => x.endsWith('.tmp'))).toEqual([]);
  });

  it('recovers from a corrupted (half-written) file using the backup', async () => {
    const f = join(tmpDir('fs'), 'a.json');
    await writeJsonAtomic(f, { n: 1 });
    await writeJsonAtomic(f, { n: 2 });
    writeFileSync(f, '{"n": 3, "trunc');
    const r = await readJsonWithRecovery(f);
    expect(r).toEqual({ ok: true, value: { n: 1 }, fromBackup: true });
  });

  it('reports missing files', async () => {
    const r = await readJsonWithRecovery(join(tmpDir('fs'), 'nope.json'));
    expect(r).toMatchObject({ ok: false, missing: true });
  });

  it('a crash before rename leaves the old file intact; leftovers are cleaned', async () => {
    const dir = tmpDir('fs');
    const f = join(dir, 'a.json');
    await writeJsonAtomic(f, { n: 1 });
    // simulate a crash mid-save: a partial temp file exists, target untouched
    writeFileSync(join(dir, 'a.json.deadbeef.tmp'), '{"n": 2, "par');
    expect(await readJsonWithRecovery(f)).toMatchObject({ ok: true, value: { n: 1 } });
    expect(await cleanupTempFiles(dir)).toBe(1);
    expect(existsSync(join(dir, 'a.json.deadbeef.tmp'))).toBe(false);
  });
});
