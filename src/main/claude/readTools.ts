/**
 * Claude's reading tools: boards as compact JSON or Markdown, search, files and presets.
 * They run in the main process on saved boards (the window saves Claude's and the user's changes
 * within a moment, and is asked to save first).
 */
import { promises as fs } from 'node:fs';
import type { Board, BoardElement, FileContent, FolderContent } from '@shared/model';
import type { Settings } from '@shared/settings';
import { READ_TEXT_LIMIT } from '@shared/claudeTools';
import { boardToMarkdown, htmlToMarkdown } from '@shared/markdownExport';
import { cardPath } from '@shared/pathRoots';
import type { AppContext } from '../context';
import { isCloudOnly } from '../cloud';
import { fileInfo, listFolder } from '../files';
import { allowedPath, allowedRoots, isInside, Refused } from './permissions';

/** Drops the byte-order mark some editors put at the start of a text file. */
const stripBom = (t: string) => (t.charCodeAt(0) === 0xfeff ? t.slice(1) : t);

type Json = Record<string, unknown>;

const clip = (s: string, n = 20_000) => (s.length > n ? `${s.slice(0, n)}…` : s);
const round = (n: number) => Math.round(n);

/** One card as compact JSON (columns include their cards). */
export function cardJson(board: Board, e: BoardElement, s: Settings, titles: Record<string, string>): Json {
  const c = e.content as Json;
  const out: Json = { id: e.id, type: e.type };
  if (e.location.section === 'canvas') Object.assign(out, { x: round(e.location.x), y: round(e.location.y), w: round(e.size.w) });
  if (e.style.color) out.color = e.style.color;
  if (e.labels.length) out.labels = e.labels;
  const due = e.due as { at?: string; done?: boolean } | undefined;
  if (due?.at) out.due = due.done ? { at: due.at, done: true } : due.at;
  switch (e.type) {
    case 'note': out.text = clip(htmlToMarkdown(String(c.html ?? ''))); break;
    case 'heading': out.text = String(c.text ?? ''); break;
    case 'document': out.title = String(c.title ?? ''); out.text = clip(htmlToMarkdown(String(c.html ?? ''))); break;
    case 'todo': {
      out.title = String(c.title ?? '');
      out.items = ((c.items as { text: string; done: boolean; due: string | null }[] | undefined) ?? []).map((i) => (i.due ? { text: i.text, done: i.done, due: i.due } : { text: i.text, done: i.done }));
      break;
    }
    case 'link': Object.assign(out, { url: c.url, title: c.title }); break;
    case 'image': out.caption = c.caption ?? ''; break;
    case 'file':
    case 'folder': {
      const p = cardPath(c as unknown as FileContent, s.pathRoots);
      Object.assign(out, { path: p.path, alias: c.alias, name: c.name });
      break;
    }
    case 'swatch': Object.assign(out, { hex: c.color, title: c.name }); break;
    case 'table': out.rows = ((c.rows as { t: string }[][] | undefined) ?? []).map((r) => r.map((cell) => cell.t)); break;
    case 'board': Object.assign(out, { boardId: c.boardId, title: titles[String(c.boardId)] ?? '' }); break;
    case 'comment': Object.assign(out, { text: c.text, on: c.targetId, resolved: c.resolved }); break;
    case 'frame': out.title = c.title ?? ''; break;
    case 'line': {
      const l = c as { from: { elementId: string | null }; to: { elementId: string | null }; label: string };
      Object.assign(out, { from: l.from.elementId, to: l.to.elementId, label: l.label });
      break;
    }
    case 'column': {
      out.title = String(c.title ?? '');
      if (c.status) out.status = c.status;
      out.cards = Object.values(board.elements)
        .filter((x) => x.location.section === 'column' && x.location.parentId === e.id)
        .sort((a, b) => a.location.index - b.location.index)
        .map((x) => cardJson(board, x, s, titles));
      break;
    }
    default: break;
  }
  return out;
}

export function boardJson(board: Board, s: Settings, titles: Record<string, string>): Json {
  const els = Object.values(board.elements);
  const canvas = els.filter((e) => e.location.section === 'canvas' && e.type !== 'line' && e.type !== 'comment')
    .sort((a, b) => a.location.y - b.location.y || a.location.x - b.location.x);
  const unsorted = els.filter((e) => e.location.section === 'unsorted').sort((a, b) => a.location.index - b.location.index);
  const lines = els.filter((e) => e.type === 'line');
  const comments = els.filter((e) => e.type === 'comment');
  const out: Json = {
    id: board.id,
    title: board.title,
    parentId: board.parentId,
    cards: canvas.map((e) => cardJson(board, e, s, titles))
  };
  if (unsorted.length) out.unsorted = unsorted.map((e) => cardJson(board, e, s, titles));
  if (lines.length) out.lines = lines.map((e) => cardJson(board, e, s, titles));
  if (comments.length) out.comments = comments.map((e) => cardJson(board, e, s, titles));
  return out;
}

export class ReadTools {
  constructor(private readonly ctx: AppContext) {}

  private titles(): Record<string, string> {
    return Object.fromEntries(this.ctx.workspace().listBoards().map((b) => [b.id, b.title]));
  }

  private async board(id: string): Promise<Board> {
    const ws = this.ctx.workspace();
    if (!ws.listBoards().some((b) => b.id === id)) throw new Refused(`There is no board with the id “${id}”. Use list_boards to find it.`);
    return ws.loadBoard(id);
  }

  listWorkspaces(): unknown {
    const ws = this.ctx.workspace();
    return [{ id: ws.workspace.id, name: ws.workspace.name, open: true, homeBoardId: ws.workspace.homeBoardId, boards: ws.listBoards().length }];
  }

  listBoards(parent?: string): unknown {
    const ws = this.ctx.workspace();
    const all = ws.listBoards();
    const kids = new Map<string, number>();
    for (const b of all) if (b.parentId) kids.set(b.parentId, (kids.get(b.parentId) ?? 0) + 1);
    return all
      .filter((b) => parent === undefined || b.parentId === parent)
      .map((b) => ({ id: b.id, title: b.title, parentId: b.parentId, home: b.id === ws.workspace.homeBoardId || undefined, boardsInside: kids.get(b.id) || undefined, updatedAt: b.updatedAt }));
  }

  async getBoard(id: string, depth: number): Promise<unknown> {
    const s = this.ctx.settings.get();
    const titles = this.titles();
    const seen = new Set<string>();
    const walk = async (bid: string, d: number): Promise<Json> => {
      seen.add(bid);
      const b = await this.board(bid);
      const out = boardJson(b, s, titles);
      if (d > 1) {
        const inner = Object.values(b.elements).filter((e) => e.type === 'board').map((e) => String((e.content as Json).boardId));
        const boards: Json[] = [];
        for (const sub of inner) if (!seen.has(sub) && titles[sub] !== undefined) boards.push(await walk(sub, d - 1));
        if (boards.length) out.boards = boards;
      }
      return out;
    };
    return walk(id, depth);
  }

  async markdown(id: string): Promise<unknown> {
    const s = this.ctx.settings.get();
    const b = await this.board(id);
    const md = boardToMarkdown(b, this.titles(), (c: FileContent | FolderContent) => cardPath(c, s.pathRoots).path ?? c.path);
    return { id, title: b.title, markdown: md.markdown };
  }

  async search(args: { query: string; scope: 'boards' | 'files' | 'all'; filters: { type?: string; ext?: string; limit?: number } }): Promise<unknown> {
    const s = this.ctx.settings.get();
    const limit = args.filters.limit ?? 30;
    const out: Json = {};
    if (args.scope !== 'files') {
      const [cards, boards] = await Promise.all([this.ctx.search.searchCards(args.query, limit), this.ctx.search.searchBoards(args.query, Math.min(limit, 20))]);
      out.boards = boards.map((b) => ({ id: b.boardId, title: b.title }));
      out.cards = cards.map((c) => ({ boardId: c.boardId, boardTitle: c.boardTitle, id: c.elementId, type: c.type, title: c.title, snippet: c.snippet.replaceAll('\u0001', '').replaceAll('\u0002', '') }));
    }
    if (args.scope !== 'boards') {
      const roots = allowedRoots(s);
      if (!roots.length) {
        out.files = [];
        out.filesNote = 'File search is off for Claude: no folders are ticked in Mosaic → Settings → Claude.';
      } else {
        const res = await this.ctx.search.searchFiles({
          text: args.query,
          category: (args.filters.type as never) ?? 'any',
          ext: args.filters.ext,
          limit: Math.min(500, limit * 4)
        });
        out.files = res.hits
          .filter((h) => roots.some((r) => isInside(r.path, h.path)))
          .slice(0, limit)
          .map((h) => ({ path: h.path, name: h.name, kind: h.kind, size: h.size, modified: h.mtime ? new Date(h.mtime).toISOString() : null }));
      }
    }
    return out;
  }

  async fileInfo(path: string): Promise<unknown> {
    const p = await allowedPath(path, this.ctx.settings.get());
    const info = await fileInfo(p);
    if (info.kind === 'missing') throw new Refused(`Nothing is at ${p}.`);
    return { ...info, onlineOnly: info.cloud || undefined, cloud: undefined };
  }

  async listFolder(path: string, limit: number): Promise<unknown> {
    const p = await allowedPath(path, this.ctx.settings.get());
    const info = await fileInfo(p);
    if (info.kind !== 'folder') throw new Refused(info.kind === 'missing' ? `There is no folder at ${p}.` : `${p} is a file, not a folder.`);
    const l = await listFolder(p, null, limit);
    return {
      path: l.path,
      total: l.total,
      truncated: l.truncated || undefined,
      entries: l.entries.map((e) => ({ name: e.name, kind: e.kind, size: e.size, modified: e.mtime, onlineOnly: e.cloud || undefined }))
    };
  }

  async readText(path: string, offset: number): Promise<unknown> {
    const p = await allowedPath(path, this.ctx.settings.get());
    const info = await fileInfo(p);
    if (info.kind !== 'file') throw new Refused(info.kind === 'missing' ? `There is no file at ${p}.` : `${p} is a folder; use list_folder.`);
    // reading an online-only OneDrive file would download it
    if (info.cloud || (await isCloudOnly(p, false))) throw new Refused(`${p} is only stored online (OneDrive); Mosaic doesn’t download files.`);
    const size = info.size ?? 0;
    if (offset >= size && size > 0) return { path: p, size, offset, text: '', more: false };
    const fh = await fs.open(p, 'r');
    try {
      const buf = Buffer.alloc(Math.min(READ_TEXT_LIMIT, Math.max(0, size - offset)));
      const { bytesRead } = await fh.read(buf, 0, buf.length, offset);
      let bytes = buf.subarray(0, bytesRead);
      const utf16 = offset === 0 && bytes[0] === 0xff && bytes[1] === 0xfe;
      if (!utf16 && bytes.subarray(0, 8192).includes(0)) throw new Refused(`${p} doesn’t look like a text file.`);
      let text: string;
      if (utf16) {
        text = bytes.subarray(2).toString('utf16le');
      } else {
        // don't cut a character in half at the end
        let end = bytes.length;
        if (offset + end < size) {
          let back = 0;
          while (back < 4 && end - back - 1 >= 0 && (bytes[end - back - 1]! & 0xc0) === 0x80) back++;
          if (back < 4 && end - back - 1 >= 0 && bytes[end - back - 1]! >= 0xc0) end = end - back - 1;
        }
        bytes = bytes.subarray(0, end);
        text = stripBom(bytes.toString('utf8'));
      }
      const next = offset + (utf16 ? bytesRead : bytes.length);
      return { path: p, size, offset, text, more: next < size, nextOffset: next < size ? next : undefined };
    } finally {
      await fh.close();
    }
  }

  async listPresets(): Promise<unknown> {
    const list = await this.ctx.presets.list();
    return list.map((p) => ({
      id: p.manifest.id,
      name: p.manifest.name,
      description: p.manifest.description,
      builtIn: p.builtIn,
      insertAs: p.manifest.insertAs,
      cards: p.cardCount,
      boards: p.boardCount,
      folders: p.scaffoldCount,
      variables: p.variables.map((v) => ({ key: v.key, label: v.label, default: v.default || undefined }))
    }));
  }
}
