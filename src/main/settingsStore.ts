import { defaultSettings, type Settings } from '@shared/settings';
import { migrateSettings } from '@shared/schema/documents';
import { readJsonWithRecovery, writeJsonAtomic } from './fsutil';
import { createLogger } from './logger';

const log = createLogger('settings');

export class SettingsStore {
  private current: Settings = defaultSettings();
  constructor(private readonly file: string) {}

  async load(): Promise<Settings> {
    const res = await readJsonWithRecovery(this.file);
    if (!res.ok) {
      if (!res.missing) log.warn('settings unreadable, using defaults', res.error);
      this.current = defaultSettings();
      await this.save();
      return this.current;
    }
    if (res.fromBackup) log.warn('settings.json was damaged; restored from backup');
    const { doc, migrated } = migrateSettings(res.value);
    // fill any keys added since the file was written, keep unknown keys
    this.current = { ...defaultSettings(), ...doc };
    if (migrated || res.fromBackup) await this.save();
    return this.current;
  }

  get(): Settings {
    return this.current;
  }

  async update(patch: Partial<Settings>): Promise<Settings> {
    this.current = { ...this.current, ...patch, schemaVersion: this.current.schemaVersion };
    await this.save();
    return this.current;
  }

  private async save(): Promise<void> {
    await writeJsonAtomic(this.file, this.current);
  }
}
