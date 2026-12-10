import { describe, expect, it } from 'vitest';
import { newBoard } from '../../src/main/workspaceStore';
import { VersionStore } from '../../src/main/versions';
import { tmpDir } from './helpers';

describe('board version history', () => {
  it('snapshots at most every 10 minutes, keeps manual saves, restores', async () => {
    const vs = new VersionStore(tmpDir('versions'));
    const b = newBoard('Plan', null);
    expect(await vs.maybeSnapshot(b)).toBe(true);
    expect(await vs.maybeSnapshot(b)).toBe(false);
    await new Promise((r) => setTimeout(r, 5));
    await vs.save(b, true);
    const list = await vs.list(b.id);
    expect(list).toHaveLength(2);
    expect(list[0]!.label).toBe('Saved by you');
    const loaded = await vs.load(b.id, list[1]!.id);
    expect(loaded.id).toBe(b.id);
    await expect(vs.load(b.id, '../../evil')).rejects.toThrow();
  });
  it('keeps only the newest 50', async () => {
    const vs = new VersionStore(tmpDir('versions-rot'));
    const b = newBoard('Plan', null);
    for (let i = 0; i < 53; i++) {
      await vs.save(b, true);
      await new Promise((r) => setTimeout(r, 2));
    }
    expect(await vs.list(b.id)).toHaveLength(50);
  });
});
