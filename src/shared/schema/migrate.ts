/**
 * Generic schema migration runner.
 * - Each migration moves a document from version N to N+1.
 * - Unknown fields must be kept: migrations receive the whole object and should spread it.
 * - A document from a newer app version is never touched (we refuse rather than corrupt).
 */
export type Doc = Record<string, unknown>;

export interface Migration {
  from: number;
  up: (doc: Doc) => Doc;
}

export class NewerSchemaError extends Error {
  constructor(kind: string, found: number, supported: number) {
    super(`This ${kind} was saved by a newer version of Mosaic (format ${found}, this app understands up to ${supported}).`);
    this.name = 'NewerSchemaError';
  }
}

export interface MigrateResult<T> {
  doc: T;
  migrated: boolean;
  fromVersion: number;
}

export function migrate<T>(kind: string, input: unknown, migrations: Migration[], current: number): MigrateResult<T> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new Error(`Invalid ${kind}: expected an object`);
  }
  let doc = input as Doc;
  const raw = doc.schemaVersion;
  const fromVersion = typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 ? raw : 0;
  if (fromVersion > current) throw new NewerSchemaError(kind, fromVersion, current);
  let v = fromVersion;
  while (v < current) {
    const m = migrations.find((x) => x.from === v);
    if (!m) throw new Error(`No migration for ${kind} from version ${v}`);
    doc = { ...m.up(doc), schemaVersion: v + 1 };
    v += 1;
  }
  return { doc: doc as T, migrated: v !== fromVersion, fromVersion };
}
