import { describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { SearchIndex } from '../../src/main/search/indexDb';
import { tmpDir } from './helpers';

// Phase 4 goal: "Finding any file by name across indexed drives takes under 1 second".
// One million made-up files in 50,000 folders, then a mix of typical searches.
const FILES = 1_000_000;
const WORDS = ['render', 'final', 'donut', 'scene', 'texture', 'audio', 'mix', 'project', 'backup', 'export', 'clip',
  'thumbnail', 'draft', 'old', 'new', 'test', 'shot', 'take', 'cam', 'light', 'wood', 'metal', 'sky', 'city', 'night'];
const EXTS = ['png', 'jpg', 'blend', 'mp4', 'wav', 'psd', 'txt', 'json', 'prproj', 'fbx', 'exr', 'mp3', 'pdf', 'zip'];

// Takes about a minute, so it runs with `npm run test:perf` (and before finishing each phase), not on every check.
describe.skipIf(process.env.npm_lifecycle_event !== 'test:perf' && !process.env.MOSAIC_PERF)('search speed', () => {
  it(`finds files by name in under a second with ${FILES.toLocaleString('en')} files indexed`, () => {
    const db = new SearchIndex(join(tmpDir('perf'), 'perf.sqlite'));
    let seed = 42;
    const rnd = (n: number) => {
      // xorshift: a simple generator whose numbers don't repeat in short patterns
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      return (seed >>> 0) % n;
    };
    const t0 = Date.now();
    db.begin();
    for (let d = 0; d < FILES / 20; d++) {
      const dir = `D:\\Data\\${WORDS[d % WORDS.length]}_${Math.floor(d / 25)}\\${WORDS[rnd(WORDS.length)]} ${d}`;
      db.upsert({ path: dir, name: dir.slice(dir.lastIndexOf('\\') + 1), isDir: true, size: null, mtime: 1_700_000_000_000 + d });
      for (let f = 0; f < 19; f++) {
        const name = `${WORDS[rnd(WORDS.length)]}_${WORDS[rnd(WORDS.length)]}_${rnd(10000)}.${EXTS[rnd(EXTS.length)]}`;
        db.upsert({ path: `${dir}\\${name}`, name, isDir: false, size: rnd(50_000_000), mtime: 1_700_000_000_000 + rnd(1e10) });
      }
    }
    db.upsert({ path: 'D:\\Data\\Blender\\Donut1.blend', name: 'Donut1.blend', isDir: false, size: 812_345, mtime: Date.now() });
    db.commit();
    const built = Date.now() - t0;

    const searches: [string, Parameters<SearchIndex['searchFiles']>[0]][] = [
      ['exact name', { text: 'Donut1.blend' }],
      ['start of a name', { text: 'donut1' }],
      ['common word', { text: 'render' }],
      ['two words', { text: 'final render' }],
      ['part of a word', { text: 'xtur' }],
      ['short word', { text: 'mi' }],
      ['number', { text: '4242' }],
      ['with a type filter', { text: 'night', category: 'video' }],
      ['filters only', { text: '', category: 'blend', size: 'medium' }],
      ['sorted by date', { text: 'texture', sort: 'date' }],
      ['in one folder', { text: 'sky', location: 'D:\\Data\\render_3' }],
      ['nothing found', { text: 'zzzzqqq' }]
    ];
    const times: Record<string, number> = {};
    for (const [label, q] of searches) {
      const t = performance.now();
      const hits = db.searchFiles(q);
      times[label] = Math.round(performance.now() - t);
      if (label === 'exact name' || label === 'start of a name') expect(hits[0]?.name).toBe('Donut1.blend');
      if (label === 'nothing found') expect(hits).toEqual([]);
      else expect(hits.length, label).toBeGreaterThan(0);
    }
    console.log(`built ${FILES.toLocaleString('en')} entries in ${(built / 1000).toFixed(1)} s; search times (ms):`, times);
    for (const [label, ms] of Object.entries(times)) expect(ms, label).toBeLessThan(1000);
    db.close();
  }, 600_000);
});
