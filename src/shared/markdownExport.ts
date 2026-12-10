/**
 * A board as Markdown.
 * Cards are read top to bottom, left to right; columns become sections with their cards inside.
 * Pictures are referenced as `{{FILES}}/<asset>`; the main process copies them next to the .md file.
 */
import { canvasItems, columnChildren, unsortedItems } from './boardOps';
import type {
  Board, BoardElement, DocumentContent, FileContent, FolderContent, HeadingContent, ImageContent, LinkContent,
  NoteContent, SwatchContent, TableContent, TodoContent
} from './model';

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function decode(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, e: string) => {
    if (e[0] === '#') {
      const n = e[1]?.toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : all;
    }
    return ENTITIES[e.toLowerCase()] ?? all;
  });
}

const escapeMd = (s: string | null | undefined) => (s ?? '').replace(/([\\`*_[\]#|])/g, '\\$1');

/** Converts the editor's HTML (TipTap) into Markdown. Unknown tags keep their text. */
export function htmlToMarkdown(html: string): string {
  const out: string[] = [];
  let line = '';
  const lists: { ordered: boolean; n: number }[] = [];
  let pendingPrefix = '';
  let quote = 0;
  let pre = false;
  let link: string | null = null;
  const flush = () => {
    const prefix = '> '.repeat(quote);
    if (line.trim() || pendingPrefix) out.push(`${prefix}${pendingPrefix}${line.trimEnd()}`);
    line = '';
    pendingPrefix = '';
  };
  const block = () => {
    flush();
    if (!lists.length && out.length && out[out.length - 1] !== '') out.push('');
  };
  const re = /<(\/?)([a-zA-Z0-9]+)([^>]*)>|([^<]+)/g;
  for (const m of html.matchAll(re)) {
    if (m[4] !== undefined) {
      const text = decode(m[4]);
      line += pre ? text : escapeMd(text.replace(/\s+/g, ' '));
      continue;
    }
    const closing = m[1] === '/';
    const tag = m[2]!.toLowerCase();
    const attrs = m[3] ?? '';
    switch (tag) {
      case 'p':
      case 'div':
        if (closing) {
          if (lists.length) flush();
          else block();
        }
        break;
      case 'h1': case 'h2': case 'h3': case 'h4': case 'h5': case 'h6':
        if (!closing) {
          block();
          line = `${'#'.repeat(Math.min(6, Number(tag[1]) + 1))} `;
        } else block();
        break;
      case 'br':
        if (pre) line += '\n';
        else line += '  \n';
        break;
      case 'strong': case 'b':
        line += '**';
        break;
      case 'em': case 'i':
        line += '*';
        break;
      case 's': case 'del': case 'strike':
        line += '~~';
        break;
      case 'code':
        if (!pre) line += '`';
        break;
      case 'pre':
        if (!closing) {
          block();
          out.push('```');
          pre = true;
        } else {
          out.push(...line.replace(/\n$/, '').split('\n'));
          line = '';
          out.push('```', '');
          pre = false;
        }
        break;
      case 'a':
        if (!closing) {
          link = /href="([^"]*)"/i.exec(attrs)?.[1] ?? null;
          line += '[';
        } else {
          line += link ? `](${decode(link)})` : ']';
          link = null;
        }
        break;
      case 'ul': case 'ol':
        if (!closing) {
          if (!lists.length) block();
          else flush();
          lists.push({ ordered: tag === 'ol', n: 0 });
        } else {
          flush();
          lists.pop();
          if (!lists.length) out.push('');
        }
        break;
      case 'li':
        if (!closing) {
          flush();
          const l = lists[lists.length - 1];
          const indent = '  '.repeat(Math.max(0, lists.length - 1));
          const checked = /data-checked="(true|false)"/i.exec(attrs)?.[1];
          if (l) l.n++;
          const bullet = l?.ordered ? `${l.n}.` : '-';
          pendingPrefix = `${indent}${bullet} ${checked ? (checked === 'true' ? '[x] ' : '[ ] ') : ''}`;
        } else flush();
        break;
      case 'blockquote':
        if (!closing) {
          block();
          quote++;
        } else {
          flush();
          quote = Math.max(0, quote - 1);
          out.push('');
        }
        break;
      case 'hr':
        block();
        out.push('---', '');
        break;
      case 'label': case 'input':
        break;
      default:
        break;
    }
  }
  flush();
  while (out.length && out[out.length - 1] === '') out.pop();
  return out.join('\n').replace(/\n{3,}/g, '\n\n');
}

/** Reading order: rows top to bottom (cards whose tops are close count as one row), then left to right. */
function readingOrder(items: BoardElement[]): BoardElement[] {
  const sorted = [...items].sort((a, b) => a.location.y - b.location.y);
  const rows: BoardElement[][] = [];
  for (const e of sorted) {
    const row = rows[rows.length - 1];
    if (row && Math.abs(e.location.y - row[0]!.location.y) < 80) row.push(e);
    else rows.push([e]);
  }
  return rows.flatMap((r) => r.sort((a, b) => a.location.x - b.location.x));
}

function tableMd(t: TableContent): string {
  const rows = t.rows.map((r) => r.map((c) => escapeMd(c.t).replace(/\n/g, ' ') || ' '));
  if (!rows.length) return '';
  const cols = Math.max(...rows.map((r) => r.length));
  const pad = (r: string[]) => [...r, ...Array(cols - r.length).fill(' ')];
  const head = t.header ? pad(rows[0]!) : Array(cols).fill(' ');
  const body = t.header ? rows.slice(1) : rows;
  return [`| ${head.join(' | ')} |`, `| ${Array(cols).fill('---').join(' | ')} |`, ...body.map((r) => `| ${pad(r).join(' | ')} |`)].join('\n');
}

export interface MarkdownResult {
  markdown: string;
  /** Picture files the Markdown refers to. */
  assets: string[];
}

export function boardToMarkdown(board: Board, boardTitles: Record<string, string>, pathOf: (c: FileContent | FolderContent) => string): MarkdownResult {
  const assets = new Set<string>();
  const parts: string[] = [`# ${escapeMd(board.title)}`];

  const card = (e: BoardElement, depth: number): string => {
    const c = e.content as Record<string, unknown>;
    switch (e.type) {
      case 'heading':
        return `${'#'.repeat(Math.min(6, depth + 1))} ${escapeMd((c as unknown as HeadingContent).text)}`;
      case 'note':
        return htmlToMarkdown((c as unknown as NoteContent).html);
      case 'document': {
        const d = c as unknown as DocumentContent;
        return [`${'#'.repeat(Math.min(6, depth + 1))} ${escapeMd(d.title || 'Document')}`, htmlToMarkdown(d.html)].join('\n\n');
      }
      case 'todo': {
        const t = c as unknown as TodoContent;
        const items = t.items.map((i) => `- [${i.done ? 'x' : ' '}] ${escapeMd(i.text)}${i.due ? ` (due ${i.due})` : ''}`);
        return [t.title ? `**${escapeMd(t.title)}**` : '', ...items].filter(Boolean).join('\n');
      }
      case 'column': {
        const title = typeof c.title === 'string' && c.title ? c.title : 'Column';
        const kids = columnChildren(board, e.id).map((k) => card(k, depth + 1)).filter(Boolean);
        return [`${'#'.repeat(Math.min(6, depth + 1))} ${escapeMd(title)}`, ...kids].join('\n\n');
      }
      case 'frame':
        return typeof c.title === 'string' && c.title ? `${'#'.repeat(Math.min(6, depth + 1))} ${escapeMd(c.title)}` : '';
      case 'board': {
        const id = typeof c.boardId === 'string' ? c.boardId : '';
        return `**Board:** ${escapeMd(boardTitles[id] ?? 'Board')}`;
      }
      case 'link': {
        const l = c as unknown as LinkContent;
        return [`[${escapeMd(l.title || l.url)}](${l.url})`, l.description ? escapeMd(l.description) : ''].filter(Boolean).join('  \n');
      }
      case 'image': {
        const i = c as unknown as ImageContent;
        if (!i.asset) return '';
        assets.add(i.asset);
        return `![${escapeMd(i.caption)}]({{FILES}}/${i.asset})${i.caption ? `  \n*${escapeMd(i.caption)}*` : ''}`;
      }
      case 'file':
      case 'folder': {
        const f = c as unknown as FileContent | FolderContent;
        const label = e.type === 'file' ? 'File' : 'Folder';
        return `**${label}:** ${escapeMd(f.name)} — \`${pathOf(f)}\``;
      }
      case 'table':
        return tableMd(c as unknown as TableContent);
      case 'swatch': {
        const s = c as unknown as SwatchContent;
        return `**Colour:** ${s.name ? `${escapeMd(s.name)} ` : ''}\`${s.color}\``;
      }
      case 'comment':
        return typeof c.text === 'string' && c.text ? `> **Comment:** ${escapeMd(c.text)}` : '';
      case 'line':
        return typeof c.label === 'string' && c.label ? `*→ ${escapeMd(c.label)}*` : '';
      case 'sketch':
        return '*(sketch)*';
      default:
        return '';
    }
  };

  const top = readingOrder(canvasItems(board).filter((e) => e.type !== 'line' && e.type !== 'comment'));
  for (const e of top) {
    const md = card(e, 1);
    if (md) parts.push(md);
  }
  const comments = canvasItems(board).filter((e) => e.type === 'comment').map((e) => card(e, 1)).filter(Boolean);
  if (comments.length) parts.push('## Comments', ...comments);
  const tray = unsortedItems(board).map((e) => card(e, 2)).filter(Boolean);
  if (tray.length) parts.push('## Unsorted', ...tray);
  return { markdown: `${parts.join('\n\n')}\n`, assets: [...assets] };
}
