import DOMPurify from 'dompurify';

/** All HTML shown on boards goes through here: it may come from imports, presets or Claude. */
export function sanitizeHtml(html: string): string {
  return DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ['style', 'script', 'iframe', 'object', 'embed', 'form'],
    FORBID_ATTR: ['style'],
    ADD_ATTR: ['data-type', 'data-checked', 'data-color', 'target']
  });
}

/** Same, but keeps inline styles that the editor itself produces (text colour, alignment). */
export function sanitizeNoteHtml(html: string): string {
  return DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ['style', 'script', 'iframe', 'object', 'embed', 'form'],
    ADD_ATTR: ['data-type', 'data-checked', 'data-color', 'target']
  });
}

export function htmlToText(html: string): string {
  const doc = new DOMParser().parseFromString(sanitizeHtml(html), 'text/html');
  doc.querySelectorAll('p,li,h1,h2,h3,h4,br,div').forEach((n) => n.append('\n'));
  return (doc.body.textContent ?? '').replace(/\n{3,}/g, '\n\n').trim();
}

export function isHtmlEmpty(html: string): boolean {
  return htmlToText(html).length === 0 && !/<img|data-type="taskItem"/.test(html);
}
