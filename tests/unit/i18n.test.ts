import { describe, expect, it } from 'vitest';
import { makeTranslator } from '../../src/shared/i18n/translate';
import { de } from '../../src/shared/i18n/de';

describe('interface translation', () => {
  const tr = makeTranslator({
    Settings: 'Einstellungen',
    'Moved {0} to the trash.': '{0} in den Papierkorb verschoben.',
    '{0} of {1} done': '{0} von {1} erledigt',
    'Put {0} after {1}': 'Nach {1} kommt {0}',
    'Linked from {0} card{1}': 'Verlinkt von Karten: {0}',
    '{0} cards': '{0} Karten',
    'Delete {0} cards': '{0} Karten löschen'
  });

  it('translates exact text and keeps the spaces around it', () => {
    expect(tr('Settings')).toBe('Einstellungen');
    expect(tr('  Settings ')).toBe('  Einstellungen ');
    expect(tr('Nothing like it')).toBeNull();
    expect(tr('   ')).toBeNull();
    expect(tr('42')).toBeNull();
  });

  it('fills in the changing parts, in the translation’s own order', () => {
    expect(tr('Moved 3 cards to the trash.')).toBe('3 cards in den Papierkorb verschoben.');
    expect(tr('2 of 5 done')).toBe('2 von 5 erledigt');
    expect(tr('Put A after B')).toBe('Nach B kommt A');
    expect(tr('Linked from 4 cards')).toBe('Verlinkt von Karten: 4');
  });

  it('prefers the pattern with the most fixed text', () => {
    expect(tr('Delete 4 cards')).toBe('4 Karten löschen');
    expect(tr('7 cards')).toBe('7 Karten');
  });

  it('translates a marked part too, when that part is on the list', () => {
    const t2 = makeTranslator({ Note: 'Notiz', 'Add {0}': '{0:t} hinzufügen' });
    expect(t2('Add Note')).toBe('Notiz hinzufügen');
    expect(t2('Add Zebra')).toBe('Zebra hinzufügen');
  });

  it('German: every translation keeps the parts it needs and is a real translation', () => {
    for (const [en, out] of Object.entries(de)) {
      expect(out.trim(), en).not.toBe('');
      // a part the English has may be left out (an English plural ending), but none may be invented
      for (const m of out.matchAll(/\{(\d)\}/g)) expect(en, `${en} → ${out}`).toContain(`{${m[1]}}`);
    }
    expect(Object.keys(de).length).toBeGreaterThan(700);
  });
});
