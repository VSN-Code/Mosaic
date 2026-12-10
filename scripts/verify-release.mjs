// Checks the finished release start to finish (npm run verify:release, after npm run dist):
//  1. a fresh copy of release/Mosaic-portable in an empty folder
//  2. release/Mosaic-Setup.exe installed silently into a test folder, used, installed again (update),
//     then uninstalled — the user's data must survive both.
// Each copy is driven the way Claude Desktop drives it: its own Mosaic.exe runs the bundled connector,
// which starts Mosaic in the tray; then a board is built, read and undone through it.
// Everything happens under test-output/release. The installer adds (and the uninstaller removes) the usual
// per-user entries: Start menu and desktop shortcuts, the uninstall entry and the Mosaic file types.
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'test-output', 'release');
const portableSrc = join(root, 'release', 'Mosaic-portable');
const setup = join(root, 'release', 'Mosaic-Setup.exe');
let failures = 0;

const ok = (cond, what) => {
  console.log(`${cond ? '  ok  ' : '  FAIL'} ${what}`);
  if (!cond) failures++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const appDataEntries = () =>
  [process.env.APPDATA, process.env.LOCALAPPDATA].flatMap((d) => readdirSync(d).filter((n) => /mosaic/i.test(n)).map((n) => join(d, n)));
const reg = (key) => spawnSync('reg.exe', ['query', key, '/ve'], { encoding: 'utf8' });

function stopMosaic(folder) {
  const rt = join(folder, 'data', 'runtime', 'api.json');
  if (!existsSync(rt)) return;
  const { pid } = JSON.parse(readFileSync(rt, 'utf8'));
  try {
    execFileSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
  } catch {
    /* already gone */
  }
}

/** Uses one Mosaic folder through its connector, like Claude Desktop would. */
async function useThroughClaude(folder, label) {
  const exe = join(folder, 'Mosaic.exe');
  const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1' };
  delete env.MOSAIC_HOME;
  const transport = new StdioClientTransport({ command: exe, args: [join(folder, 'resources', 'connector', 'mosaic-mcp.cjs'), '--home', folder], env, stderr: 'pipe' });
  const client = new Client({ name: 'verify-release', version: '1.0.0' });
  await client.connect(transport);
  const call = async (name, args = {}) => {
    const r = await client.callTool({ name, arguments: args });
    return { isError: !!r.isError, text: r.content.map((c) => c.text).join('\n') };
  };
  try {
    const { tools } = await client.listTools();
    ok(tools.length >= 20, `${label}: the connector lists ${tools.length} tools`);
    const started = Date.now();
    const boards = await call('list_boards');
    ok(!boards.isError && boards.text.includes('Home'), `${label}: Mosaic started in the tray and answered (${Date.now() - started} ms)`);
    const made = await call('create_board', {
      title: `Release check (${label})`,
      structure: { columns: [{ title: 'To do', cards: [{ type: 'note', text: 'Packaged and working' }, { type: 'todo', title: 'Ship', items: ['Portable', 'Installer'] }] }] }
    });
    ok(!made.isError, `${label}: built a board through the window (${made.isError ? made.text : 'live'})`);
    const id = made.isError ? null : JSON.parse(made.text).boardId;
    if (id) {
      const board = await call('get_board', { id });
      ok(board.text.includes('Packaged and working'), `${label}: read the board back`);
      await call('add_cards', { boardId: id, cards: [{ type: 'note', text: 'to be undone' }] });
      const undo = await call('undo_last_claude_action');
      const after = await call('get_board', { id });
      ok(!undo.isError && !after.text.includes('to be undone'), `${label}: undo worked`);
      await sleep(1500); // autosave
      ok(existsSync(join(folder, 'data', 'workspaces')) && readdirSync(join(folder, 'data', 'workspaces')).length > 0, `${label}: boards are saved inside its own folder`);
    }
    const file = await call('read_text_file', { path: 'C:\\Windows\\win.ini' });
    ok(file.isError, `${label}: file access outside ticked folders is refused`);
  } finally {
    await client.close();
    stopMosaic(folder);
    await sleep(800);
  }
}

function boardFiles(folder) {
  const ws = join(folder, 'data', 'workspaces');
  if (!existsSync(ws)) return 0;
  let n = 0;
  for (const w of readdirSync(ws)) {
    const b = join(ws, w, 'boards');
    if (existsSync(b)) n += readdirSync(b).filter((f) => f.endsWith('.json')).length;
  }
  return n;
}

async function main() {
  if (!existsSync(join(portableSrc, 'Mosaic.exe')) || !existsSync(setup)) throw new Error('Run npm run dist first.');
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const before = appDataEntries();

  console.log('\nPortable folder');
  const portable = join(out, 'Portable Mosaic'); // a space in the path on purpose
  mkdirSync(portable);
  for (const name of readdirSync(portableSrc)) {
    if (!['data', 'logs', 'electron-data', 'temp'].includes(name)) cpSync(join(portableSrc, name), join(portable, name), { recursive: true });
  }
  await useThroughClaude(portable, 'portable');
  ok(existsSync(join(portable, 'electron-data')) && existsSync(join(portable, 'logs')), 'portable: browser data and logs stay in the folder');

  console.log('\nInstaller');
  const dir = join(out, 'Installed', 'Mosaic');
  const install = () => spawnSync(setup, ['/S', `/D=${dir}`], { stdio: 'ignore', timeout: 180_000 }).status;
  ok(install() === 0 && existsSync(join(dir, 'Mosaic.exe')), 'installer: silent install into the chosen folder');
  ok(existsSync(join(dir, 'resources', 'connector', 'mosaic-mcp.cjs')), 'installer: the Claude connector is installed');
  ok(reg('HKCU\\Software\\Classes\\Mosaic.Preset\\shell\\open\\command').stdout.includes(join(dir, 'Mosaic.exe')), 'installer: .mosaicpreset files open with Mosaic');
  try {
    await useThroughClaude(dir, 'installed');
    const boards = boardFiles(dir);
    ok(boards >= 2, `installed: ${boards} board files saved`);

    ok(install() === 0, 'installer: installing again over it (update) works');
    ok(boardFiles(dir) === boards, 'update: every board is still there');
    ok(existsSync(join(dir, 'Mosaic.exe')), 'update: Mosaic.exe is back');
  } finally {
    const un = join(dir, 'Uninstall Mosaic.exe');
    if (existsSync(un)) {
      const before = boardFiles(dir);
      const status = spawnSync(un, ['/S', `_?=${dir}`], { stdio: 'ignore', timeout: 180_000 }).status;
      rmSync(un, { force: true }); // with _?= the uninstaller leaves itself behind
      ok(status === 0, 'uninstall: ran');
      ok(!existsSync(join(dir, 'Mosaic.exe')) && !existsSync(join(dir, 'resources')), 'uninstall: the program is removed');
      ok(before > 0 && boardFiles(dir) === before, `uninstall: the user's ${before} board files are kept`);
      ok(existsSync(join(dir, 'data', 'settings.json')), 'uninstall: settings are kept');
      ok(reg('HKCU\\Software\\Classes\\Mosaic.Preset').status !== 0, 'uninstall: the file types are removed');
    }
  }

  const after = appDataEntries().filter((p) => !before.includes(p));
  ok(after.length === 0, `nothing was written to AppData${after.length ? `: ${after.join(', ')}` : ''}`);
  const size = (p) => (statSync(p).isDirectory() ? readdirSync(p).reduce((s, n) => s + size(join(p, n)), 0) : statSync(p).size);
  console.log(`\nSizes: installer ${(statSync(setup).size / 1e6).toFixed(0)} MB, portable folder ${(size(portableSrc) / 1e6).toFixed(0)} MB`);
  console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll release checks passed.');
  process.exit(failures ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
