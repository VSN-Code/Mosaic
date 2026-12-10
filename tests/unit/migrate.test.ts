import { describe, expect, it } from 'vitest';
import { migrate, NewerSchemaError } from '@shared/schema/migrate';
import { migrateBoard, migrateSettings } from '@shared/schema/documents';

describe('migrate', () => {
  const migrations = [
    { from: 0, up: (d: Record<string, unknown>) => ({ ...d, a: 1 }) },
    { from: 1, up: (d: Record<string, unknown>) => ({ ...d, b: 2 }) }
  ];

  it('runs every step in order and stamps the version', () => {
    const r = migrate<Record<string, unknown>>('thing', { x: true }, migrations, 2);
    expect(r.doc).toEqual({ x: true, a: 1, b: 2, schemaVersion: 2 });
    expect(r.migrated).toBe(true);
    expect(r.fromVersion).toBe(0);
  });

  it('keeps unknown fields', () => {
    const r = migrate<Record<string, unknown>>('thing', { schemaVersion: 1, future: { deep: [1, 2] } }, migrations, 2);
    expect(r.doc.future).toEqual({ deep: [1, 2] });
  });

  it('does nothing when already current', () => {
    const r = migrate('thing', { schemaVersion: 2, y: 1 }, migrations, 2);
    expect(r.migrated).toBe(false);
  });

  it('refuses documents from a newer app', () => {
    expect(() => migrate('thing', { schemaVersion: 9 }, migrations, 2)).toThrow(NewerSchemaError);
  });

  it('rejects non-objects', () => {
    expect(() => migrate('thing', [1], migrations, 2)).toThrow();
    expect(() => migrate('thing', null, migrations, 2)).toThrow();
  });
});

describe('document migrations', () => {
  it('fills board defaults for version-0 files', () => {
    const { doc } = migrateBoard({ id: 'abc', title: 'Old', createdAt: 'x', updatedAt: 'x', custom: 5 });
    expect(doc.elements).toEqual({});
    expect(doc.parentId).toBeNull();
    expect(doc.schemaVersion).toBe(1);
    expect(doc.custom).toBe(5);
  });

  it('fills settings defaults', () => {
    const { doc } = migrateSettings({ themeId: 'x' });
    expect(doc.themeId).toBe('x');
    expect(doc.gridSize).toBe(20);
  });
});
