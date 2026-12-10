/**
 * "Add Mosaic to Claude Desktop". The connector is the app's own executable run as
 * Node (ELECTRON_RUN_AS_NODE), so nothing else has to be installed. Claude Desktop's config is looked
 * for in both places Windows installs keep it:
 *   %APPDATA%\Claude\claude_desktop_config.json
 *   %LOCALAPPDATA%\Packages\Claude_*\LocalCache\Roaming\Claude\claude_desktop_config.json (Microsoft Store)
 *   ~/.config/Claude/claude_desktop_config.json (Linux)
 * Each file is copied into Mosaic's own backups folder first, then only the "mosaic" server entry is
 * added or replaced; everything else in the file stays as it was. A file that isn't valid JSON is
 * left alone. This is the one thing Mosaic ever writes outside its own folder, and only on request.
 */
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import type { ConnectorSetup, DesktopConfigResult } from '@shared/claudeTools';
import { randomBytes } from 'node:crypto';

/** Drops the byte-order mark some editors put at the start of a text file. */
const stripBom = (t: string) => (t.charCodeAt(0) === 0xfeff ? t.slice(1) : t);

export const SERVER_NAME = 'mosaic';
const CONFIG = 'claude_desktop_config.json';

/** Temp file + rename in the same folder (no extra .bak there: the backup is in Mosaic's own folder). */
async function replaceFile(file: string, text: string): Promise<void> {
  const tmp = `${file}.${randomBytes(4).toString('hex')}.tmp`;
  await fs.writeFile(tmp, text, { flag: 'wx' });
  try {
    await fs.rename(tmp, file);
  } catch (err) {
    await fs.rm(tmp, { force: true });
    throw err;
  }
}

const isDir = (p: string) => fs.stat(p).then((s) => s.isDirectory(), () => false);
const isFile = (p: string) => fs.stat(p).then((s) => s.isFile(), () => false);

/** Config files of the Claude Desktop installs found on this PC (the file may not exist yet). */
export async function findDesktopConfigs(appData: string | undefined, localAppData: string | undefined, configHome?: string): Promise<string[]> {
  const out: string[] = [];
  if (configHome && (await isDir(join(configHome, 'Claude')))) out.push(join(configHome, 'Claude', CONFIG));
  if (appData && (await isDir(join(appData, 'Claude')))) out.push(join(appData, 'Claude', CONFIG));
  if (localAppData) {
    const pkgs = join(localAppData, 'Packages');
    const names = await fs.readdir(pkgs).catch(() => [] as string[]);
    for (const n of names.filter((x) => /^Claude_/i.test(x)).sort()) {
      const dir = join(pkgs, n, 'LocalCache', 'Roaming', 'Claude');
      if (await isDir(dir)) out.push(join(dir, CONFIG));
    }
  }
  return out;
}

export interface ServerEntry {
  command: string;
  args: string[];
  env: Record<string, string>;
}

/** How Claude starts the connector. */
export function connectorEntry(o: { exe: string; script: string; home: string; appPath: string | null; appImage?: boolean }): ServerEntry {
  const args = [o.script, '--home', o.home];
  if (o.appPath) args.push('--app-path', o.appPath);
  // A Linux AppImage's launcher puts "--no-sandbox" in front of everything on systems that need it, and Node
  // stops at an option it doesn't know. With the word already among the arguments the launcher adds nothing,
  // and after the script it is just an argument the connector ignores.
  if (o.appImage) args.push('--no-sandbox');
  return { command: o.exe, args, env: { ELECTRON_RUN_AS_NODE: '1' } };
}

const q = (s: string) => (/[\s"]/.test(s) ? `"${s.replace(/"/g, '\\"')}"` : s);

export function setupSnippets(entry: ServerEntry, ready: boolean): ConnectorSetup {
  const desktopJson = JSON.stringify({ mcpServers: { [SERVER_NAME]: entry } }, null, 2);
  const claudeCode = `claude mcp add ${SERVER_NAME} --scope user -e ELECTRON_RUN_AS_NODE=1 -- ${[entry.command, ...entry.args].map(q).join(' ')}`;
  return { command: entry.command, args: entry.args, env: entry.env, desktopJson, claudeCode, ready };
}

const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, '').replace('T', '-');

/** Adds (or replaces) the Mosaic entry in each file, after backing each one up into `backupDir`. */
export async function addToConfigs(files: string[], entry: ServerEntry, backupDir: string, now = new Date()): Promise<DesktopConfigResult['files']> {
  const out: DesktopConfigResult['files'] = [];
  await fs.mkdir(backupDir, { recursive: true });
  for (const [i, file] of files.entries()) {
    try {
      let doc: Record<string, unknown> = {};
      let backup: string | null = null;
      const existed = await isFile(file);
      if (existed) {
        const text = await fs.readFile(file, 'utf8');
        backup = join(backupDir, `claude_desktop_config-${stamp(now)}-${i + 1}.json`);
        await fs.writeFile(backup, text, { flag: 'wx' });
        if (text.trim()) {
          const parsed: unknown = JSON.parse(stripBom(text));
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('The file isn’t a settings object, so it was left alone.');
          doc = parsed as Record<string, unknown>;
        }
      }
      const servers = doc.mcpServers && typeof doc.mcpServers === 'object' && !Array.isArray(doc.mcpServers) ? (doc.mcpServers as Record<string, unknown>) : {};
      const replaced = SERVER_NAME in servers;
      doc.mcpServers = { ...servers, [SERVER_NAME]: entry };
      await replaceFile(file, `${JSON.stringify(doc, null, 2)}\n`);
      out.push({ path: file, backup, created: !existed, replaced });
    } catch (err) {
      const msg = err instanceof SyntaxError ? 'It isn’t valid JSON, so Mosaic left it alone. Add the snippet by hand.' : String((err as Error)?.message ?? err);
      out.push({ path: file, backup: null, created: false, replaced: false, error: msg });
    }
  }
  return out;
}
