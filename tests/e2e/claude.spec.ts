/**
 * Phase 8: Claude builds a board live through the real connector (as Claude Desktop would start it),
 * permissions hold, undo works, the connector starts Mosaic when it isn't running, and the
 * "Add Mosaic to Claude Desktop" button edits a (test) Claude config with a backup.
 */
import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { launchApp, repoRoot } from './launch';

const shots = join(repoRoot, 'test-output', 'shots');
const electronExe = join(repoRoot, 'node_modules', 'electron', 'dist', 'electron.exe');
const connector = join(repoRoot, 'out', 'connector', 'mosaic-mcp.cjs');

type ToolResult = { isError?: boolean; content: { type: string; text: string }[] };

/** Starts the connector exactly like Claude Desktop does (Mosaic's own program, run as Node). */
async function connectClaude(home: string, extraEnv: Record<string, string> = {}) {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v;
  Object.assign(env, { ELECTRON_RUN_AS_NODE: '1', MOSAIC_LOG_CONSOLE: '0', ELECTRON_RENDERER_URL: '' }, extraEnv);
  const transport = new StdioClientTransport({
    command: electronExe,
    args: [connector, '--home', home, '--app-path', repoRoot],
    env,
    stderr: 'pipe'
  });
  const client = new Client({ name: 'mosaic-e2e', version: '1.0.0' });
  await client.connect(transport);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = (await client.callTool({ name, arguments: args })) as ToolResult;
    const text = r.content.map((c) => c.text).join('\n');
    return { isError: !!r.isError, text, json: () => JSON.parse(text) as Record<string, unknown> };
  };
  return { client, call };
}

test('Claude builds a board live, stays inside the allowed folders, and every change can be undone', async () => {
  test.setTimeout(150_000);
  const base = join(repoRoot, 'test-output', 'e2e', 'claude-env');
  rmSync(base, { recursive: true, force: true });
  // a pretend Claude Desktop install, so the setup button never touches the real one
  const appData = join(base, 'Roaming');
  mkdirSync(join(appData, 'Claude'), { recursive: true });
  const desktopConfig = join(appData, 'Claude', 'claude_desktop_config.json');
  writeFileSync(desktopConfig, JSON.stringify({ mcpServers: { other: { command: 'other.exe' } }, keep: true }, null, 2));
  const projects = join(base, 'Projects');
  const secret = join(base, 'Private');
  mkdirSync(projects, { recursive: true });
  mkdirSync(secret, { recursive: true });
  writeFileSync(join(projects, 'brief.txt'), 'Launch film brief: three shots, upbeat music.');
  writeFileSync(join(secret, 'diary.txt'), 'not for Claude');

  const { app, page, home } = await launchApp('claude', {
    env: { APPDATA: appData, LOCALAPPDATA: join(base, 'Local'), MOSAIC_E2E_ANSWER: 'Add' }
  });
  await expect(page.getByTestId('board-title')).toHaveText('Home', { timeout: 20_000 });
  await page.evaluate(
    ([p, s]) => window.mosaic.settings.update({ pathRoots: [{ name: 'PROJECTS', path: p as string }, { name: 'PRIVATE', path: s as string }] }),
    [projects, secret]
  );
  // the window reads settings when it starts
  await page.reload();
  await expect(page.getByTestId('board-title')).toHaveText('Home', { timeout: 20_000 });

  // Settings → Claude: tick only PROJECTS, then add Mosaic to (the pretend) Claude Desktop
  await page.getByTestId('open-settings').click();
  const section = page.getByTestId('claude-settings');
  await section.scrollIntoViewIfNeeded();
  await expect(section.getByTestId('claude-status')).toContainText('Ready');
  await section.getByTestId('claude-root-PROJECTS').click();
  await expect(section.getByTestId('claude-root-PROJECTS')).toBeChecked();
  await expect(section.getByTestId('claude-root-PRIVATE')).not.toBeChecked();
  await section.getByTestId('claude-add-desktop').click();
  await expect(page.locator('.toast')).toContainText('Added Mosaic to Claude Desktop');
  const cfg = JSON.parse(readFileSync(desktopConfig, 'utf8'));
  expect(cfg.keep).toBe(true);
  expect(cfg.mcpServers.other).toEqual({ command: 'other.exe' });
  expect(cfg.mcpServers.mosaic.env).toEqual({ ELECTRON_RUN_AS_NODE: '1' });
  expect(cfg.mcpServers.mosaic.args).toContain('--home');
  const backups = readdirSync(join(home, 'data', 'backups', 'claude-config'));
  expect(backups.length).toBe(1);
  await section.getByTestId('claude-show-manual').click();
  await expect(section.getByTestId('claude-code-command')).toHaveValue(/^claude mcp add mosaic/);
  await section.scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(shots, 'phase8-settings.png') });
  await page.keyboard.press('Escape');

  // Claude connects the way Claude Desktop does
  const claude = await connectClaude(home);
  try {
    const { tools } = await claude.client.listTools();
    const names = tools.map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(['list_boards', 'create_board', 'add_cards', 'get_board', 'read_text_file', 'undo_last_claude_action']));
    expect(tools.find((t) => t.name === 'get_board')!.annotations?.readOnlyHint).toBe(true);

    const boards = (await claude.call('list_boards')).json();
    expect(JSON.stringify(boards)).toContain('Home');

    // a whole board in one call: it opens on screen
    const made = await claude.call('create_board', {
      title: 'Launch film',
      structure: {
        cards: [{ type: 'heading', text: 'Launch film' }, { type: 'link', url: 'https://example.com/moodboard' }],
        columns: [
          { title: 'To do', status: 'todo', cards: [{ type: 'note', text: 'Write the **script**' }, { type: 'todo', title: 'Shots', items: ['Wide', 'Close-up', { text: 'Drone', done: true }] }] },
          { title: 'Done', status: 'done', cards: [{ type: 'note', text: 'Pick the music' }] }
        ]
      }
    });
    expect(made.isError, made.text).toBe(false);
    const boardId = made.json().boardId as string;
    await expect(page.getByTestId('board-title')).toHaveText('Launch film', { timeout: 15_000 });
    await expect(page.locator('.card-column')).toHaveCount(2);
    await expect(page.locator('.card-note', { hasText: 'Write the script' })).toHaveCount(1);
    await expect(page.locator('.card-todo', { hasText: 'Close-up' })).toHaveCount(1);

    const added = await claude.call('add_cards', { boardId, cards: [{ type: 'note', text: 'Added by Claude later' }, { type: 'swatch', hex: '#ff8800', title: 'Orange' }] });
    expect(added.isError, added.text).toBe(false);
    await expect(page.locator('.card-note', { hasText: 'Added by Claude later' })).toHaveCount(1);

    const board = await claude.call('get_board', { id: boardId });
    expect(board.text).toContain('Write the **script**');
    expect(board.text).toContain('Added by Claude later');
    const md = await claude.call('board_to_markdown', { id: boardId });
    expect(md.text).toContain('Close-up');

    // files: only inside the ticked folder, never outside
    const brief = await claude.call('read_text_file', { path: join(projects, 'brief.txt') });
    expect(brief.isError, brief.text).toBe(false);
    expect(brief.text).toContain('three shots');
    const viaAlias = await claude.call('list_folder', { path: '{PROJECTS}' });
    expect(viaAlias.text).toContain('brief.txt');
    const diary = await claude.call('read_text_file', { path: join(secret, 'diary.txt') });
    expect(diary.isError).toBe(true);
    expect(diary.text).toMatch(/^Not allowed/);
    expect(diary.text).not.toContain('not for Claude');
    const sneaky = await claude.call('read_text_file', { path: join(projects, '..', 'Private', 'diary.txt') });
    expect(sneaky.isError).toBe(true);
    const scaffold = await claude.call('apply_preset', { name: 'anything', boardId, scaffoldFolders: true });
    expect(scaffold.isError).toBe(true);
    expect(scaffold.text).toMatch(/folders on disk/);

    // the activity list shows each change, marked as Claude's
    await page.getByTestId('open-claude').click();
    const rows = page.getByTestId('claude-row');
    await expect(rows.first()).toContainText('by Claude');
    await expect(page.getByTestId('claude-list')).toContainText('Launch film');
    await expect(page.getByTestId('claude-list')).toContainText('Not allowed');
    await page.waitForTimeout(400);
    await page.screenshot({ path: join(shots, 'phase8-activity.png') });

    // "Undo Claude's last change" takes away the last two cards
    await page.getByTestId('claude-undo-last').click();
    await expect(page.locator('.card-note', { hasText: 'Added by Claude later' })).toHaveCount(0);
    await expect(page.locator('.card-swatch')).toHaveCount(0);
    await expect(page.locator('.card-note', { hasText: 'Write the script' })).toHaveCount(1);
    await page.keyboard.press('Escape');

    // Claude's own undo tool, and plain Ctrl+Z, work too
    await claude.call('add_cards', { boardId, cards: [{ type: 'note', text: 'Second try' }] });
    await expect(page.locator('.card-note', { hasText: 'Second try' })).toHaveCount(1);
    const undone = await claude.call('undo_last_claude_action');
    expect(undone.isError, undone.text).toBe(false);
    await expect(page.locator('.card-note', { hasText: 'Second try' })).toHaveCount(0);
    await claude.call('add_cards', { boardId, cards: [{ type: 'note', text: 'Third try' }] });
    await expect(page.locator('.card-note', { hasText: 'Third try' })).toHaveCount(1);
    await page.getByTestId('canvas').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('Control+z');
    await expect(page.locator('.card-note', { hasText: 'Third try' })).toHaveCount(0);
    await page.waitForTimeout(300);
    await page.screenshot({ path: join(shots, 'phase8-board.png') });

    // Claude switched off: calls are refused politely
    await page.evaluate(() => window.mosaic.settings.update({ claudeBoards: false }));
    const refused = await claude.call('list_boards');
    expect(refused.isError).toBe(true);
    expect(refused.text).toMatch(/Settings → Claude/);
  } finally {
    await claude.client.close();
    await app.close();
  }
});

test('the connector starts Mosaic in the tray when it isn’t running', async () => {
  test.setTimeout(120_000);
  const home = join(repoRoot, 'test-output', 'e2e', 'claude-autostart');
  rmSync(home, { recursive: true, force: true });
  mkdirSync(home, { recursive: true });
  const claude = await connectClaude(home, { MOSAIC_SKIP_WELCOME: '1', MOSAIC_NO_HOTKEYS: '1' });
  const runtime = join(home, 'data', 'runtime', 'api.json');
  let pid: number | null = null;
  try {
    expect(existsSync(runtime)).toBe(false);
    const boards = await claude.call('list_boards');
    expect(boards.isError, boards.text).toBe(false);
    expect(boards.text).toContain('Home');
    pid = (JSON.parse(readFileSync(runtime, 'utf8')) as { pid: number }).pid;
    const made = await claude.call('create_board', { title: 'Made while hidden', open: false });
    expect(made.isError, made.text).toBe(false);
    const again = await claude.call('list_boards');
    expect(again.text).toContain('Made while hidden');
  } finally {
    await claude.client.close();
    if (pid) {
      try {
        execFileSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
      } catch {
        /* already gone */
      }
    }
  }
});
