/**
 * Mosaic's interface in other languages. The program is written in English; a language is a list of
 * English text → translated text. Text with changing parts uses {0}, {1}… for them ("Moved {0} cards");
 * the translation may put them in another order, or leave one out. Written {0:t} in a translation, that
 * part is translated too when it is itself on the list (card-type names inside a tip: "Add {0}" → "{0:t} hinzufügen").
 */
export type Dictionary = Readonly<Record<string, string>>;

interface Pattern {
  re: RegExp;
  out: string;
  /** How much fixed text the pattern has: the most specific pattern wins. */
  weight: number;
}

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const MARK = '\u0000';

/** Translates one piece of text: exact text first, then the patterns; null when there is no translation. */
export function makeTranslator(dict: Dictionary): (text: string) => string | null {
  const exact = new Map<string, string>();
  const patterns: Pattern[] = [];
  for (const [en, out] of Object.entries(dict)) {
    if (!/\{\d\}/.test(en)) {
      exact.set(en, out);
      continue;
    }
    const parts = en.split(/(\{\d\})/);
    const order: number[] = [];
    let weight = 0;
    const src = parts
      .map((p) => {
        const m = /^\{(\d)\}$/.exec(p);
        if (!m) {
          weight += p.length;
          return escape(p);
        }
        order.push(Number(m[1]));
        return '([\\s\\S]+?)';
      })
      .join('');
    // the captured parts are numbered by where they are in the English text
    let mapped = out;
    order.forEach((n, i) => {
      mapped = mapped.split(`{${n}:t}`).join(`${MARK}t${i}${MARK}`);
      mapped = mapped.split(`{${n}}`).join(`${MARK}${i}${MARK}`);
    });
    patterns.push({ re: new RegExp(`^${src}$`), out: mapped, weight });
  }
  patterns.sort((a, b) => b.weight - a.weight);

  return (text: string) => {
    const lead = /^\s*/.exec(text)?.[0] ?? '';
    const trail = /\s*$/.exec(text)?.[0] ?? '';
    if (lead.length === text.length) return null;
    const core = text.slice(lead.length, text.length - trail.length).replace(/\s+/g, ' ');
    if (!/[A-Za-z]/.test(core)) return null;
    const hit = exact.get(core);
    if (hit !== undefined) return lead + hit + trail;
    for (const p of patterns) {
      const m = p.re.exec(core);
      if (!m) continue;
      const filled = p.out.replace(new RegExp(`${MARK}(t?)(\\d+)${MARK}`, 'g'), (_, tr: string, i: string) => {
        const part = m[Number(i) + 1] ?? '';
        return tr ? (exact.get(part) ?? part) : part;
      });
      return lead + filled + trail;
    }
    return null;
  };
}
