import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { LocalApi, RUNTIME_FILE, type RuntimeInfo } from '../../src/main/claude/localApi';
import { allowedPath, checkNeed, isInside, Refused } from '../../src/main/claude/permissions';
import { addToConfigs, connectorEntry, findDesktopConfigs, setupSnippets } from '../../src/main/claude/desktopConfig';
import { CLAUDE_TOOLS, toolByName } from '../../src/shared/claudeTools';
import { defaultSettings, type Settings } from '../../src/shared/settings';
import { emptyHistory, revertEntry, runCommand } from '../../src/shared/history';
import { tmpDir } from './helpers';

interface Reply {
  status: number;
  body: { ok: boolean; error?: string; result?: unknown };
}

/** A raw HTTP call, so tests can send any Host/Origin header. */
function call(port: number, opts: { method?: string; path: string; headers?: Record<string, string>; body?: string }): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, method: opts.method ?? 'GET', path: opts.path, headers: opts.headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) }));
    });
    req.on('error', reject);
    if (opts.body) req.write(opts.body);
    req.end();
  });
}

describe('local API for the Claude connector', () => {
  let api: LocalApi | null = null;
  afterEach(async () => {
    await api?.stop();
    api = null;
  });

  async function start() {
    const dir = tmpDir('api');
    const calls: [string, unknown][] = [];
    api = new LocalApi(dir, '9.9.9', async (tool, args) => {
      calls.push([tool, args]);
      return { ok: true, result: { echoed: tool } };
    });
    const port = await api.start();
    const info = JSON.parse(readFileSync(join(dir, RUNTIME_FILE), 'utf8')) as RuntimeInfo;
    const auth = { Authorization: `Bearer ${info.token}` };
    return { dir, port, info, auth, calls };
  }

  it('writes its port and a long random token, and answers ping', async () => {
    const { port, info, auth } = await start();
    expect(info.port).toBe(port);
    expect(info.token.length).toBeGreaterThanOrEqual(40);
    expect(info.pid).toBe(process.pid);
    const r = await call(port, { path: '/v1/ping', headers: auth });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: true, app: 'mosaic' });
  });

  it('refuses calls without the right token', async () => {
    const { port } = await start();
    expect((await call(port, { path: '/v1/ping' })).status).toBe(401);
    expect((await call(port, { path: '/v1/ping', headers: { Authorization: 'Bearer nope' } })).status).toBe(401);
  });

  it('refuses web pages (Origin) and other host names (DNS rebinding)', async () => {
    const { port, auth, calls } = await start();
    const viaPage = await call(port, {
      method: 'POST', path: '/v1/tools/list_boards', headers: { ...auth, 'Content-Type': 'application/json', Origin: 'https://example.com' }, body: '{}'
    });
    expect(viaPage.status).toBe(403);
    const otherHost = await call(port, { path: '/v1/ping', headers: { ...auth, Host: `evil.example:${port}` } });
    expect(otherHost.status).toBe(403);
    expect(calls).toEqual([]);
  });

  it('passes tool calls on, and only JSON of a sensible size', async () => {
    const { port, auth, calls } = await start();
    const ok = await call(port, { method: 'POST', path: '/v1/tools/list_boards', headers: { ...auth, 'Content-Type': 'application/json' }, body: '{"parent":"x"}' });
    expect(ok.body).toEqual({ ok: true, result: { echoed: 'list_boards' } });
    expect(calls).toEqual([['list_boards', { parent: 'x' }]]);
    const text = await call(port, { method: 'POST', path: '/v1/tools/list_boards', headers: { ...auth, 'Content-Type': 'text/plain' }, body: '{}' });
    expect(text.status).toBe(415);
    const bad = await call(port, { method: 'POST', path: '/v1/tools/list_boards', headers: { ...auth, 'Content-Type': 'application/json' }, body: '{nope' });
    expect(bad.status).toBe(400);
    const huge = await call(port, {
      method: 'POST', path: '/v1/tools/add_cards', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'x'.repeat(3 * 1024 * 1024) })
    });
    expect(huge.status).toBe(413);
    expect(calls.length).toBe(1);
  });

  it('removes api.json when it stops', async () => {
    const { dir } = await start();
    await api!.stop();
    api = null;
    expect(existsSync(join(dir, RUNTIME_FILE))).toBe(false);
  });
});

describe('what Claude may touch', () => {
  const withRoots = (dirs: Record<string, string>, ticked: string[], extra: Partial<Settings> = {}): Settings => ({
    ...defaultSettings(),
    pathRoots: Object.entries(dirs).map(([name, path]) => ({ name, path })),
    claudeReadRoots: ticked,
    ...extra
  });

  it('compares paths like Windows does', () => {
    expect(isInside('D:\\Projects', 'd:\\projects\\a\\b.txt')).toBe(true);
    expect(isInside('D:\\Projects\\', 'D:\\Projects')).toBe(true);
    expect(isInside('D:\\Projects', 'D:\\Projects2\\a.txt')).toBe(false);
    expect(isInside('D:\\Projects', 'D:\\Projects\\..\\Other\\a.txt')).toBe(false);
  });

  it('follows the switches in Settings → Claude', () => {
    const s = defaultSettings();
    expect(() => checkNeed('boards', s)).not.toThrow();
    expect(() => checkNeed('files', s)).toThrow(Refused); // no folders ticked by default
    expect(() => checkNeed('disk', s)).toThrow(Refused); // off by default
    expect(() => checkNeed('boards', { ...s, claudeBoards: false })).toThrow(Refused);
    expect(() => checkNeed('none', { ...s, claudeEnabled: false })).toThrow(Refused);
  });

  it('allows files only inside ticked folders', async () => {
    const base = tmpDir('perm');
    const open = join(base, 'Open');
    const closed = join(base, 'Closed');
    mkdirSync(join(open, 'sub'), { recursive: true });
    mkdirSync(closed, { recursive: true });
    writeFileSync(join(open, 'sub', 'a.txt'), 'hi');
    const s = withRoots({ OPEN: open, CLOSED: closed }, ['OPEN']);
    expect(await allowedPath(join(open, 'sub', 'a.txt'), s)).toBe(join(open, 'sub', 'a.txt'));
    expect(await allowedPath('{OPEN}\\sub\\a.txt', s)).toBe(join(open, 'sub', 'a.txt'));
    expect(await allowedPath(join(open, 'not-yet', 'b.txt'), s)).toBe(join(open, 'not-yet', 'b.txt'));
    await expect(allowedPath(join(closed, 'x.txt'), s)).rejects.toThrow(Refused);
    await expect(allowedPath('{CLOSED}\\x.txt', s)).rejects.toThrow(Refused);
    await expect(allowedPath(join(open, '..', 'Closed', 'x.txt'), s)).rejects.toThrow(Refused);
    await expect(allowedPath('sub\\a.txt', s)).rejects.toThrow(/full path/);
    await expect(allowedPath(join(open, 'a.txt'), withRoots({ OPEN: open }, []))).rejects.toThrow(/no folders are ticked/);
  });
});

describe('Claude Desktop setup', () => {
  const entry = connectorEntry({ exe: 'C:\\Apps\\Mosaic\\Mosaic.exe', script: 'C:\\Apps\\Mosaic\\resources\\connector\\mosaic-mcp.cjs', home: 'C:\\Apps\\Mosaic', appPath: null });

  it('finds the normal and the Microsoft Store installs', async () => {
    const base = tmpDir('desk');
    const appData = join(base, 'Roaming');
    const local = join(base, 'Local');
    mkdirSync(join(appData, 'Claude'), { recursive: true });
    mkdirSync(join(local, 'Packages', 'Claude_pzs8sxrjxfjjc', 'LocalCache', 'Roaming', 'Claude'), { recursive: true });
    mkdirSync(join(local, 'Packages', 'SomethingElse_1', 'LocalCache', 'Roaming', 'Claude'), { recursive: true });
    expect(await findDesktopConfigs(appData, local)).toEqual([
      join(appData, 'Claude', 'claude_desktop_config.json'),
      join(local, 'Packages', 'Claude_pzs8sxrjxfjjc', 'LocalCache', 'Roaming', 'Claude', 'claude_desktop_config.json')
    ]);
    expect(await findDesktopConfigs(join(base, 'none'), join(base, 'none'))).toEqual([]);
  });

  it('finds the Linux config and starts a Linux AppImage safely', async () => {
    const base = tmpDir('desk-linux');
    mkdirSync(join(base, '.config', 'Claude'), { recursive: true });
    expect(await findDesktopConfigs(undefined, undefined, join(base, '.config'))).toEqual([join(base, '.config', 'Claude', 'claude_desktop_config.json')]);
    const linux = connectorEntry({ exe: '/home/sam/Apps/Mosaic.AppImage', script: '/home/sam/Mosaic/data/runtime/mosaic-mcp.cjs', home: '/home/sam/Mosaic', appPath: null, appImage: true });
    // the launcher's --no-sandbox must come after the script, where Node passes it on instead of refusing it
    expect(linux.args).toEqual(['/home/sam/Mosaic/data/runtime/mosaic-mcp.cjs', '--home', '/home/sam/Mosaic', '--no-sandbox']);
    expect(entry.args).not.toContain('--no-sandbox');
  });

  it('backs the file up, keeps everything else and adds the mosaic entry', async () => {
    const base = tmpDir('desk');
    const file = join(base, 'claude_desktop_config.json');
    const original = JSON.stringify({ theme: 'dark', mcpServers: { other: { command: 'x' }, mosaic: { command: 'old' } } });
    writeFileSync(file, `\uFEFF${original}`);
    const backups = join(base, 'backups');
    const [r] = await addToConfigs([file], entry, backups, new Date('2026-01-02T03:04:05Z'));
    expect(r).toMatchObject({ path: file, created: false, replaced: true });
    expect(readFileSync(r!.backup!, 'utf8')).toBe(`\uFEFF${original}`);
    const doc = JSON.parse(readFileSync(file, 'utf8'));
    expect(doc.theme).toBe('dark');
    expect(doc.mcpServers.other).toEqual({ command: 'x' });
    expect(doc.mcpServers.mosaic).toEqual({ command: entry.command, args: entry.args, env: { ELECTRON_RUN_AS_NODE: '1' } });
    expect(readdirSync(base).filter((n) => n.endsWith('.tmp') || n.endsWith('.bak'))).toEqual([]);
  });

  it('creates a missing file, and leaves a broken one alone', async () => {
    const base = tmpDir('desk');
    const missing = join(base, 'a', 'claude_desktop_config.json');
    mkdirSync(join(base, 'a'));
    const broken = join(base, 'b.json');
    writeFileSync(broken, '{ "mcpServers": ');
    const [made, kept] = await addToConfigs([missing, broken], entry, join(base, 'backups'));
    expect(made).toMatchObject({ created: true, backup: null });
    expect(JSON.parse(readFileSync(missing, 'utf8')).mcpServers.mosaic.command).toBe(entry.command);
    expect(kept!.error).toMatch(/valid JSON/);
    expect(readFileSync(broken, 'utf8')).toBe('{ "mcpServers": ');
  });

  it('gives copyable settings for Claude Desktop and Claude Code', () => {
    const s = setupSnippets(entry, true);
    expect(JSON.parse(s.desktopJson).mcpServers.mosaic.env).toEqual({ ELECTRON_RUN_AS_NODE: '1' });
    expect(s.claudeCode).toMatch(/^claude mcp add mosaic --scope user -e ELECTRON_RUN_AS_NODE=1 -- C:\\Apps\\Mosaic\\Mosaic\.exe /);
  });
});

describe('Claude tools', () => {
  it('has the tools from the plan, each with a description', () => {
    const names = CLAUDE_TOOLS.map((t) => t.name);
    for (const n of [
      'list_workspaces', 'list_boards', 'get_board', 'board_to_markdown', 'search', 'create_board', 'add_cards', 'update_card', 'move_cards',
      'add_todo', 'set_todo_done', 'add_link', 'add_line', 'add_file_cards', 'set_cover', 'get_file_info', 'list_folder', 'read_text_file',
      'list_presets', 'apply_preset', 'save_board_as_preset', 'undo_last_claude_action'
    ]) expect(names).toContain(n);
    expect(new Set(names).size).toBe(names.length);
    for (const t of CLAUDE_TOOLS) expect(t.description.length).toBeGreaterThan(20);
    expect(CLAUDE_TOOLS.some((t) => /delete|remove_file|trash/.test(t.name))).toBe(false);
  });

  it('checks what Claude sends', () => {
    const add = toolByName('add_cards')!;
    expect(add.input.safeParse({ boardId: 'b', cards: [{ type: 'note', text: 'hi' }] }).success).toBe(true);
    expect(add.input.safeParse({ boardId: 'b', cards: [] }).success).toBe(false);
    expect(add.input.safeParse({ boardId: 'b', cards: [{ type: 'virus' }] }).success).toBe(false);
  });
});

describe('undoing one tagged change out of order', () => {
  it('reverts only that change and leaves later ones', () => {
    let state = { a: 1, b: 1 };
    let h = emptyHistory();
    ({ state, history: h } = runCommand(state, h, 'Claude: a', (d) => void (d.a = 2), { origin: 'claude', tag: 't1' }));
    ({ state, history: h } = runCommand(state, h, 'b', (d) => void (d.b = 5)));
    const entry = h.undo.find((e) => e.tag === 't1')!;
    const r = revertEntry(state, h, entry);
    expect(r.state).toEqual({ a: 1, b: 5 });
    expect(r.history.undo.map((e) => e.label)).toEqual(['b']);
  });
});
