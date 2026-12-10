import { marked } from 'marked';
import { sanitizeHtml } from './sanitize';

marked.setOptions({ gfm: true, breaks: true });

/** Heuristic: does this plain text look like Markdown worth converting? */
export function looksLikeMarkdown(text: string): boolean {
  return /(^|\n)\s{0,3}(#{1,6}\s|[-*+]\s|\d+\.\s|>\s|```|- \[[ xX]\]\s)|\*\*[^*]+\*\*|__[^_]+__|\[[^\]]+\]\([^)]+\)/.test(text);
}

/** Converts Markdown to note HTML, turning GitHub-style checkboxes into editor task lists. */
export function markdownToHtml(md: string): string {
  let html = marked.parse(md, { async: false }) as string;
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('li').forEach((li) => {
    const box = li.querySelector(':scope > input[type="checkbox"], :scope > p > input[type="checkbox"]');
    if (!box) return;
    const checked = (box as HTMLInputElement).checked || box.hasAttribute('checked');
    box.remove();
    // Rebuild in the exact structure the editor uses: <label><input><span></span></label><div>…</div>
    const content = doc.createElement('div');
    const hasBlock = [...li.childNodes].some((n) => n.nodeType === 1 && /^(P|UL|OL)$/.test((n as Element).tagName));
    if (hasBlock) content.append(...li.childNodes);
    else {
      const p = doc.createElement('p');
      p.append(...li.childNodes);
      p.innerHTML = p.innerHTML.trim();
      content.append(p);
    }
    const label = doc.createElement('label');
    const input = doc.createElement('input');
    input.type = 'checkbox';
    if (checked) input.setAttribute('checked', 'checked');
    label.append(input, doc.createElement('span'));
    li.replaceChildren(label, content);
    li.setAttribute('data-type', 'taskItem');
    li.setAttribute('data-checked', String(checked));
    li.parentElement?.setAttribute('data-type', 'taskList');
  });
  html = doc.body.innerHTML;
  return sanitizeHtml(html);
}

export function textToHtml(text: string): string {
  if (looksLikeMarkdown(text)) return markdownToHtml(text);
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return text
    .split(/\n{2,}/)
    .map((para) => `<p>${esc(para).replace(/\n/g, '<br>')}</p>`)
    .join('');
}
