/**
 * "Use this cover everywhere for this path": a small map from a file/folder (stored the portable way,
 * e.g. {CREATIVE}\Renders\shot.mp4) to a cover picture in the workspace's assets.
 */
import { z } from 'zod';
import { readJsonWithRecovery, writeJsonAtomic } from './fsutil';
import { ASSET_NAME } from './assets';

const coverRef = z.object({ asset: z.string().regex(ASSET_NAME), fit: z.enum(['cover', 'contain']) });
const fileSchema = z.object({ schemaVersion: z.literal(1), covers: z.record(z.string().max(4000), coverRef) });
export type CoverMapData = Record<string, z.infer<typeof coverRef>>;

export class CoverMap {
  private data: CoverMapData = {};
  private loaded = false;

  constructor(private readonly file: string) {}

  /** Reads the file again next time (after a restore). */
  forget(): void {
    this.loaded = false;
  }

  async all(): Promise<CoverMapData> {
    if (!this.loaded) {
      const res = await readJsonWithRecovery(this.file);
      const parsed = res.ok ? fileSchema.safeParse(res.value) : null;
      this.data = parsed?.success ? parsed.data.covers : {};
      this.loaded = true;
    }
    return this.data;
  }

  async set(key: string, cover: unknown): Promise<CoverMapData> {
    await this.all();
    const k = z.string().min(1).max(4000).parse(key).toLowerCase();
    const next = { ...this.data };
    if (cover === null) delete next[k];
    else next[k] = coverRef.parse(cover);
    await writeJsonAtomic(this.file, { schemaVersion: 1, covers: next });
    this.data = next;
    return next;
  }
}
