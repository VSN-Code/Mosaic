/**
 * Shows Mosaic's interface in the chosen language. The interface is written in English; this watches the
 * window and swaps each piece of English text (and button tips, labels and placeholders) for its
 * translation as it appears. Only what is on screen changes: nothing that is saved is ever translated.
 *
 * Boards stay exactly as written: cards, board names, search results and anything being edited are left
 * alone (YOURS below), except Mosaic's own hints and buttons inside a card (OURS).
 */
import type { Language } from '@shared/settings';
import { makeTranslator } from '@shared/i18n/translate';
import { de } from '@shared/i18n/de';

const translators: Record<Exclude<Language, 'en'>, (s: string) => string | null> = { de: makeTranslator(de) };
const ATTRS = ['title', 'aria-label', 'placeholder', 'alt', 'aria-roledescription'];

let lang: Language = 'en';
let observer: MutationObserver | null = null;
/** The English text of each text node / attribute, and what this file last wrote there. */
const english = new WeakMap<Node, string>();
const written = new WeakMap<Node, string>();
const attrEnglish = new WeakMap<Element, Map<string, string>>();
const attrWritten = new WeakMap<Element, Map<string, string>>();

export const currentLanguage = (): Language => lang;

/** Translates one piece of English text for the current language (unchanged when there's no translation). */
export function t(text: string): string {
  if (lang === 'en') return text;
  return translators[lang](text) ?? text;
}

/** Where your own words are shown (cards, board names, search results…): never translated. */
const YOURS = [
  '[translate="no"]',
  '[data-canvas-card]',
  '.in-tray',
  '.board-name',
  '.crumbs',
  '.search-title',
  '.search-sub',
  '.trash-preview',
  '.due-text',
  '.due-where'
].join(', ');
/** Mosaic's own words inside a card (hints, buttons, counts): translated. */
const OURS = [
  '[translate="yes"]',
  '.empty-hint',
  '.column-empty',
  '.column-title.placeholder',
  '.status-pill',
  '.file-problem',
  '.file-sub',
  '.folder-empty',
  '.folder-more',
  '.image-missing',
  '.link-site .muted',
  '.doc-meta',
  '.comment-text > .muted',
  '.table-tools',
  '.sketch-tools'
].join(', ');

function leftAlone(el: Element | null): boolean {
  if (!el) return true;
  if (el.closest('script, style, textarea, code, [contenteditable="true"], [contenteditable=""]')) return true;
  // an <option> without a value uses its text as its value: changing the text would change the choice
  if (el.tagName === 'OPTION' && !el.hasAttribute('value')) return true;
  const yours = el.closest(YOURS);
  if (!yours) return false;
  const ours = el.closest(OURS);
  return !(ours && yours.contains(ours));
}

function doText(n: Text): void {
  const now = n.nodeValue ?? '';
  if (written.get(n) === now) return; // what we wrote ourselves
  english.set(n, now);
  written.delete(n);
  if (lang === 'en' || leftAlone(n.parentElement)) return;
  const out = translators[lang](now);
  if (out !== null && out !== now) {
    written.set(n, out);
    n.nodeValue = out;
  }
}

function doAttr(el: Element, name: string): void {
  const now = el.getAttribute(name);
  if (now === null) return;
  const w = attrWritten.get(el);
  if (w?.get(name) === now) return;
  let e = attrEnglish.get(el);
  if (!e) attrEnglish.set(el, (e = new Map()));
  e.set(name, now);
  w?.delete(name);
  if (lang === 'en') return;
  // tips and labels are the interface's own, even on cards; only text being edited is left alone
  if (el.closest('script, style, [contenteditable="true"], [contenteditable=""]')) return;
  const out = translators[lang](now);
  if (out !== null && out !== now) {
    let map = attrWritten.get(el);
    if (!map) attrWritten.set(el, (map = new Map()));
    map.set(name, out);
    el.setAttribute(name, out);
  }
}

/** Everything under `root` (skipping whole areas that are left alone, for speed). */
function walk(root: Node): void {
  if (root.nodeType === Node.TEXT_NODE) {
    doText(root as Text);
    return;
  }
  if (!(root instanceof Element) && !(root instanceof DocumentFragment)) return;
  if (root instanceof Element) for (const a of ATTRS) if (root.hasAttribute(a)) doAttr(root, a);
  const tw = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => {
      if (n instanceof Element && (n.tagName === 'SCRIPT' || n.tagName === 'STYLE')) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    }
  });
  for (let n = tw.nextNode(); n; n = tw.nextNode()) {
    if (n.nodeType === Node.TEXT_NODE) doText(n as Text);
    else for (const a of ATTRS) if ((n as Element).hasAttribute(a)) doAttr(n as Element, a);
  }
}

/** Puts the English back everywhere (switching to English without restarting). */
function restore(root: Node): void {
  const tw = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  for (let n: Node | null = root; n; n = tw.nextNode()) {
    if (n.nodeType === Node.TEXT_NODE) {
      const en = english.get(n);
      if (en !== undefined && written.get(n) === n.nodeValue) {
        written.delete(n);
        n.nodeValue = en;
      }
    } else if (n instanceof Element) {
      const w = attrWritten.get(n);
      const e = attrEnglish.get(n);
      if (!w || !e) continue;
      for (const [name, val] of w) if (n.getAttribute(name) === val && e.has(name)) n.setAttribute(name, e.get(name)!);
      w.clear();
    }
  }
}

/** Switches the interface language; English needs nothing at all. */
export function setLanguage(next: Language): void {
  if (next === lang) return;
  lang = next;
  document.documentElement.lang = next;
  restore(document.body);
  if (next === 'en') {
    observer?.disconnect();
    observer = null;
    return;
  }
  walk(document.body);
  if (!observer) {
    observer = new MutationObserver((records) => {
      for (const r of records) {
        if (r.type === 'characterData') doText(r.target as Text);
        else if (r.type === 'attributes' && r.attributeName) doAttr(r.target as Element, r.attributeName);
        else r.addedNodes.forEach((n) => walk(n));
      }
    });
    observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  }
}

// the browser's own question boxes ("Move this to the trash?") get the same translations
const nativeConfirm = window.confirm.bind(window);
const nativeAlert = window.alert.bind(window);
window.confirm = (message?: string) => nativeConfirm(message === undefined ? message : t(String(message)));
window.alert = (message?: string) => nativeAlert(message === undefined ? message : t(String(message)));
