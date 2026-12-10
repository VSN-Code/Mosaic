/**
 * The Mosaic connector for Claude: a small MCP server Claude Desktop (or Claude Code) starts over stdio.
 *
 * It holds no data and no rules of its own. Every tool call is passed to the running Mosaic app through
 * its local API (127.0.0.1, random port, token in <home>/data/runtime/api.json), which checks the
 * permissions from Settings → Claude and makes every change in the window, live and undoable.
 * If Mosaic isn't running, the connector starts it in the tray and waits for it.
 *
 * Started as:  <Mosaic.exe> mosaic-mcp.cjs --home <Mosaic folder> [--app-path <dev project>]
 * with ELECTRON_RUN_AS_NODE=1, so it is plain Node inside Mosaic's own program.
 */
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema, type CallToolResult, type Tool } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { CLAUDE_API_VERSION, CLAUDE_TOOLS } from '@shared/claudeTools';

declare const __MOSAIC_VERSION__: string;

const START_WAIT_MS = 30_000;
const CALL_TIMEOUT_MS = 10 * 60_000; // a call may wait for the user to answer a question in Mosaic

interface Runtime {
  api: number;
  port: number;
  token: string;
  pid: number;
}

function argValue(name: string): string | null {
  const i = process.argv.indexOf(name);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1]! : null;
}

const home = resolve(argValue('--home') ?? process.env.MOSAIC_HOME ?? process.cwd());
const appPath = argValue('--app-path');
const runtimeFile = join(home, 'data', 'runtime', 'api.json');

/** Messages for Claude (stdout belongs to the MCP protocol, so this goes to stderr, which Claude logs). */
const note = (msg: string) => process.stderr.write(`[mosaic] ${msg}\n`);

class Unavailable extends Error {}

function readRuntime(): Runtime | null {
  try {
    const r = JSON.parse(readFileSync(runtimeFile, 'utf8')) as Partial<Runtime>;
    if (typeof r.port === 'number' && typeof r.token === 'string' && r.token.length >= 32) return r as Runtime;
  } catch {
    /* not running, or Claude access is off */
  }
  return null;
}

async function ping(rt: Runtime): Promise<boolean> {
  try {
    const res = await fetch(`http://127.0.0.1:${rt.port}/v1/ping`, {
      headers: { Authorization: `Bearer ${rt.token}` },
      signal: AbortSignal.timeout(2000)
    });
    if (!res.ok) return false;
    const body = (await res.json()) as { ok?: boolean; app?: string };
    return body.ok === true && body.app === 'mosaic';
  } catch {
    return false;
  }
}

/** Starts Mosaic in the tray (no window), for this same Mosaic folder. */
function launchMosaic(): void {
  const env: NodeJS.ProcessEnv = { ...process.env, MOSAIC_HOME: home };
  delete env.ELECTRON_RUN_AS_NODE;
  const args = [...(appPath ? [appPath] : []), '--background'];
  // in a Linux AppImage, start the AppImage file: the folder this runs from goes away when the connector ends
  const exe = process.platform === 'linux' && process.env.APPIMAGE ? process.env.APPIMAGE : process.execPath;
  note(`starting Mosaic in the tray: ${exe} ${args.join(' ')}`);
  const child = spawn(exe, args, { env, detached: true, stdio: 'ignore', windowsHide: false });
  child.on('error', (err) => note(`could not start Mosaic: ${err.message}`));
  child.unref();
}

let connecting: Promise<Runtime> | null = null;

/** The running Mosaic, starting it if needed. */
async function connect(): Promise<Runtime> {
  const now = readRuntime();
  if (now && (await ping(now))) return now;
  connecting ??= (async () => {
    launchMosaic();
    const until = Date.now() + START_WAIT_MS;
    while (Date.now() < until) {
      await new Promise((r) => setTimeout(r, 400));
      const rt = readRuntime();
      if (rt && (await ping(rt))) return rt;
    }
    throw new Unavailable(
      'Mosaic didn’t answer. Open Mosaic on this PC and check Settings → Claude → “Let Claude use Mosaic” is on, then try again.'
    );
  })().finally(() => {
    connecting = null;
  });
  return connecting;
}

type Answer = { ok: true; result: unknown } | { ok: false; error: string; code?: string };

async function callMosaic(tool: string, args: unknown): Promise<Answer> {
  for (let attempt = 0; ; attempt++) {
    const rt = await connect();
    try {
      const res = await fetch(`http://127.0.0.1:${rt.port}/v1/tools/${tool}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${rt.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(args ?? {}),
        signal: AbortSignal.timeout(CALL_TIMEOUT_MS)
      });
      return (await res.json()) as Answer;
    } catch (err) {
      // Mosaic was closed between calls: start it again once.
      if (attempt === 0 && !(err instanceof DOMException && err.name === 'TimeoutError')) continue;
      throw err;
    }
  }
}

function asText(result: unknown): string {
  if (typeof result === 'string') return result;
  if (result && typeof result === 'object' && 'markdown' in result && typeof (result as { markdown: unknown }).markdown === 'string') {
    return (result as { markdown: string }).markdown;
  }
  return JSON.stringify(result);
}

const tools: Tool[] = CLAUDE_TOOLS.map((t) => {
  const schema = z.toJSONSchema(t.input, { io: 'input', target: 'draft-7' }) as Record<string, unknown>;
  delete schema.$schema;
  return {
    name: t.name,
    title: t.title,
    description: t.description,
    inputSchema: { type: 'object', ...schema } as Tool['inputSchema'],
    annotations: {
      title: t.title,
      readOnlyHint: !t.changes,
      destructiveHint: false,
      idempotentHint: !t.changes,
      openWorldHint: false
    }
  };
});
const known = new Set(tools.map((t) => t.name));

const INSTRUCTIONS = `Mosaic is the user's local visual board app (boards with notes, to-dos, links, files, columns and lines, like a moodboard or project board).
Changes you make appear live in the Mosaic window, are marked "by Claude" in its activity list, and the user can undo them.
Start with list_boards or search to find the right board; get_board shows its cards and their ids.
To build a board in one go use create_board with a structure (columns with cards); use add_cards for more.
File access only works inside the folders the user ticked in Mosaic's Settings → Claude. Mosaic never deletes files.`;

async function main(): Promise<void> {
  const server = new Server(
    { name: 'mosaic', title: 'Mosaic', version: typeof __MOSAIC_VERSION__ === 'string' ? __MOSAIC_VERSION__ : '0.0.0' },
    { capabilities: { tools: {} }, instructions: INSTRUCTIONS }
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));

  server.setRequestHandler(CallToolRequestSchema, async (req): Promise<CallToolResult> => {
    const { name, arguments: args } = req.params;
    if (!known.has(name)) return { isError: true, content: [{ type: 'text', text: `Mosaic has no tool called “${name}”.` }] };
    try {
      const answer = await callMosaic(name, args ?? {});
      if (!answer.ok) {
        const prefix = answer.code === 'refused' ? 'Not allowed: ' : '';
        return { isError: true, content: [{ type: 'text', text: `${prefix}${answer.error}` }] };
      }
      return { content: [{ type: 'text', text: asText(answer.result) }] };
    } catch (err) {
      const text = err instanceof Unavailable ? err.message : `Mosaic couldn’t be reached: ${(err as Error)?.message ?? String(err)}`;
      return { isError: true, content: [{ type: 'text', text }] };
    }
  });

  await server.connect(new StdioServerTransport());
  note(`connector ready (api ${CLAUDE_API_VERSION}) for ${home}`);
}

main().catch((err) => {
  note(`connector failed: ${(err as Error)?.stack ?? String(err)}`);
  process.exit(1);
});
