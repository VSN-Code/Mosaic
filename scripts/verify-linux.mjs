// Checks the Linux release start to finish. Run by scripts/verify-linux.sh (npm run verify:linux), as an
// ordinary user on a virtual screen (Xvfb), so nothing appears on the real screen:
//  1. the AppImage starts, draws its window and keeps its data in ~/Mosaic (nothing in ~/.config)
//  2. Claude's connector, started the way Settings → Claude tells Claude to, builds and undoes a board,
//     adds file cards with Linux paths, and is refused outside the ticked folders
//  3. the installed .deb (put there by the .sh as root) finds the same boards
// No packages are needed: the few MCP messages are written by hand below.
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const [appImageSrc, outDir] = process.argv.slice(2);
if (!appImageSrc || !outDir) throw new Error('usage: node verify-linux.mjs <AppImage> <output folder>');
const home = homedir();
const mosaicHome = join(home, 'Mosaic');
const runtime = join(mosaicHome, 'data', 'runtime', 'api.json');
let failures = 0;
let checkBoard = null;

const ok = (cond, what) => {
  console.log(`${cond ? '  ok  ' : '  FAIL'} ${what}`);
  if (!cond) failures++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function readRuntime() {
  try {
    return JSON.parse(readFileSync(runtime, 'utf8'));
  } catch {
    return null;
  }
}

async function waitForMosaic(ms) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    const rt = readRuntime();
    if (rt) {
      try {
        const r = await fetch(`http://127.0.0.1:${rt.port}/v1/ping`, { headers: { Authorization: `Bearer ${rt.token}` } });
        if (r.ok) return rt;
      } catch {
        /* not yet */
      }
    }
    await sleep(300);
  }
  return null;
}

async function stopMosaic() {
  const rt = readRuntime();
  if (!rt) return;
  try {
    process.kill(rt.pid, 'SIGTERM');
  } catch {
    /* gone */
  }
  for (let i = 0; i < 40; i++) {
    try {
      process.kill(rt.pid, 0);
    } catch {
      break;
    }
    await sleep(250);
  }
  await sleep(500);
}

function screenshot(name) {
  const file = join(outDir, name);
  spawnSync('import', ['-display', process.env.DISPLAY, '-window', 'root', file]);
  return existsSync(file);
}

/** Evaluates an expression in the main window (Chromium's debugging port, test runs only). */
async function inWindow(expression) {
  const targets = await (await fetch('http://127.0.0.1:9333/json')).json();
  const page = targets.find((t) => t.type === 'page' && t.url.endsWith('index.html'));
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r, j) => {
    ws.onopen = r;
    ws.onerror = j;
  });
  const reply = await new Promise((r) => {
    ws.onmessage = (m) => r(JSON.parse(m.data));
    ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: true } }));
  });
  ws.close();
  return reply.result?.result?.value;
}

/** A tiny MCP client over stdio (newline-delimited JSON-RPC). */
function mcpClient(command, args, extraEnv = {}) {
  const child = spawn(command, args, { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', MOSAIC_HOME: '', ...extraEnv }, stdio: ['pipe', 'pipe', 'pipe'] });
  let buf = '';
  let stderr = '';
  let nextId = 1;
  const waiting = new Map();
  child.stdout.on('data', (d) => {
    buf += d.toString();
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      const msg = JSON.parse(line);
      if (msg.id && waiting.has(msg.id)) {
        waiting.get(msg.id)(msg);
        waiting.delete(msg.id);
      }
    }
  });
  child.stderr.on('data', (d) => (stderr += d.toString()));
  const request = (method, params) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      const timer = setTimeout(() => reject(new Error(`${method} timed out. Connector said:\n${stderr}`)), 60_000);
      waiting.set(id, (msg) => {
        clearTimeout(timer);
        if (msg.error) reject(new Error(`${method}: ${msg.error.message}`));
        else resolve(msg.result);
      });
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  return {
    async start() {
      await request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'verify-linux', version: '1.0.0' } });
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
    },
    tools: async () => (await request('tools/list', {})).tools,
    call: async (name, args = {}) => {
      const r = await request('tools/call', { name, arguments: args });
      return { isError: !!r.isError, text: r.content.map((c) => c.text).join('\n') };
    },
    close: () => child.kill(),
    stderr: () => stderr
  };
}

async function useThroughClaude(command, args, label, extraEnv) {
  const c = mcpClient(command, args, extraEnv);
  try {
    await c.start();
    const tools = await c.tools();
    ok(tools.length >= 20, `${label}: the connector lists ${tools.length} tools`);
    const t0 = Date.now();
    const boards = await c.call('list_boards');
    ok(!boards.isError && boards.text.includes('Home'), `${label}: Mosaic started in the tray and answered (${Date.now() - t0} ms)`);
    return { c, boards: boards.text };
  } catch (err) {
    ok(false, `${label}: ${err.message}`);
    c.close();
    return null;
  }
}

async function main() {
  mkdirSync(outDir, { recursive: true });
  console.log('\nAppImage');
  const apps = join(home, 'Apps');
  mkdirSync(apps, { recursive: true });
  const appImage = join(apps, 'Mosaic.AppImage');
  copyFileSync(appImageSrc, appImage);
  chmodSync(appImage, 0o755);

  const child = spawn(appImage, [], { detached: true, stdio: 'ignore', env: { ...process.env, MOSAIC_HOME: '' } });
  child.unref();
  const rt = await waitForMosaic(45_000);
  ok(!!rt, 'AppImage: Mosaic starts');
  await sleep(4000);
  ok(screenshot('linux-appimage-first-start.png'), 'AppImage: window drawn (screenshot of the virtual screen saved)');
  ok(existsSync(join(mosaicHome, 'data', 'settings.json')), 'AppImage: data is kept in ~/Mosaic');
  ok(existsSync(join(mosaicHome, 'data', 'runtime', 'mosaic-mcp.cjs')), 'AppImage: the Claude connector is copied next to the data');
  const configDirs = existsSync(join(home, '.config')) ? readdirSync(join(home, '.config')).filter((n) => /mosaic/i.test(n)) : [];
  ok(configDirs.length === 0, `AppImage: nothing written to ~/.config${configDirs.length ? `: ${configDirs.join(', ')}` : ''}`);
  await stopMosaic();

  // tick a folder for Claude, the way Settings → Claude does
  const stuff = join(home, 'Stuff');
  mkdirSync(join(stuff, 'Pictures'), { recursive: true });
  writeFileSync(join(stuff, 'notes.txt'), 'Hello from Linux\n');
  const settingsFile = join(mosaicHome, 'data', 'settings.json');
  const settings = JSON.parse(readFileSync(settingsFile, 'utf8'));
  settings.pathRoots = [{ name: 'STUFF', path: stuff }];
  settings.claudeReadRoots = ['STUFF'];
  writeFileSync(settingsFile, JSON.stringify(settings, null, 2));

  // what Settings → Claude gives Claude to start, on an AppImage: the AppImage file and the copied connector.
  // A fake `unshare` that fails makes the AppImage launcher behave as on Ubuntu 24.04+ desktops, where it adds
  // --no-sandbox (which the connector's arguments must survive).
  const fakeBin = join(home, 'fake-bin');
  mkdirSync(fakeBin, { recursive: true });
  writeFileSync(join(fakeBin, 'unshare'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const used = await useThroughClaude(
    appImage,
    [join(mosaicHome, 'data', 'runtime', 'mosaic-mcp.cjs'), '--home', mosaicHome, '--no-sandbox'],
    'AppImage (as on Ubuntu 24.04)',
    { PATH: `${fakeBin}:${process.env.PATH}` }
  );
  if (used) {
    const { c } = used;
    const made = await c.call('create_board', {
      title: 'Linux check',
      structure: { columns: [{ title: 'To do', cards: [{ type: 'note', text: 'Works on Linux' }, { type: 'todo', title: 'Ship', items: ['AppImage', 'deb'] }] }] }
    });
    ok(!made.isError, `AppImage: built a board through the window${made.isError ? `: ${made.text}` : ''}`);
    const id = made.isError ? null : JSON.parse(made.text).boardId;
    if (id) {
      const board = await c.call('get_board', { id });
      ok(board.text.includes('Works on Linux'), 'AppImage: read the board back');
      await c.call('add_cards', { boardId: id, cards: [{ type: 'note', text: 'to be undone' }] });
      const undo = await c.call('undo_last_claude_action');
      const after = await c.call('get_board', { id });
      ok(!undo.isError && !after.text.includes('to be undone'), 'AppImage: undo worked');
      const files = await c.call('add_file_cards', { boardId: id, paths: [join(stuff, 'notes.txt'), '{STUFF}/Pictures'] });
      ok(!files.isError, `AppImage: file and folder cards with Linux paths${files.isError ? `: ${files.text}` : ''}`);
      const withFiles = await c.call('get_board', { id });
      ok(withFiles.text.includes('notes.txt') && withFiles.text.includes('Pictures'), 'AppImage: the file cards are on the board');
      checkBoard = id;
    }
    const text = await c.call('read_text_file', { path: join(stuff, 'notes.txt') });
    ok(!text.isError && text.text.includes('Hello from Linux'), 'AppImage: reads a file in a ticked folder');
    const refused = await c.call('read_text_file', { path: '/etc/hostname' });
    ok(refused.isError, 'AppImage: file access outside ticked folders is refused');
    const listed = await c.call('list_folder', { path: stuff });
    ok(!listed.isError && listed.text.includes('notes.txt'), 'AppImage: lists a ticked folder');
    c.close();
    await sleep(1500);
    await stopMosaic();
  }

  console.log('\nInstalled .deb');
  ok(existsSync('/opt/Mosaic/mosaic'), '.deb: program installed in /opt/Mosaic');
  ok(existsSync('/usr/share/applications/mosaic.desktop'), '.deb: in the applications menu');
  ok(spawnSync('which', ['mosaic']).status === 0, '.deb: "mosaic" command available');
  const deb = await useThroughClaude('/opt/Mosaic/mosaic', ['/opt/Mosaic/resources/connector/mosaic-mcp.cjs', '--home', mosaicHome], '.deb');
  if (deb) {
    ok(deb.boards.includes('Linux check'), '.deb: the boards made with the AppImage are there');
    deb.c.close();
    await sleep(1000);
    await stopMosaic();
  }
  // started from the menu: the window, with the board Claude made open
  const shown = spawn('mosaic', ['--remote-debugging-port=9333'], { detached: true, stdio: 'ignore', env: { ...process.env, MOSAIC_HOME: '' } });
  shown.unref();
  ok(!!(await waitForMosaic(45_000)), '.deb: starts like from the applications menu');
  if (checkBoard) {
    const rt = readRuntime();
    // the same local API the connector uses: show the board in the window
    await fetch(`http://127.0.0.1:${rt.port}/v1/tools/open_board`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${rt.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: checkBoard })
    }).catch(() => null);
  }
  await sleep(4000);
  ok(screenshot('linux-deb-board.png'), '.deb: window drawn (screenshot of the virtual screen saved)');
  if (checkBoard) {
    const cards = await inWindow(
      "({ files: document.querySelectorAll('.file-card, .folder-card').length, missing: document.querySelectorAll('.file-card.missing, .folder-card.missing').length })"
    ).catch((err) => ({ error: String(err) }));
    ok(cards.files >= 2 && cards.missing === 0, `.deb: the window finds the files behind the cards (${JSON.stringify(cards)})`);
  }
  await stopMosaic();

  console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll Linux checks passed.');
  process.exit(failures ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
