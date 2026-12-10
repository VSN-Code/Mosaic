/**
 * The local API the Claude connector talks to.
 *
 * - Listens on 127.0.0.1 only, on a random free port.
 * - Every request needs the random token written (with the port) to data/runtime/api.json, which
 *   only programs running as this Windows user can read.
 * - Requests from web pages are refused: a browser always sends an Origin header, and the Host
 *   header must be this address (stops DNS-rebinding tricks).
 * - Bodies are limited to 2 MB; every tool checks its own input again.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { promises as fs, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { CLAUDE_API_VERSION } from '@shared/claudeTools';
import { writeJsonAtomic } from '../fsutil';
import { createLogger } from '../logger';

const log = createLogger('claude-api');
const MAX_BODY = 2 * 1024 * 1024;

export interface RuntimeInfo {
  api: number;
  port: number;
  token: string;
  pid: number;
  version: string;
  startedAt: string;
}

export type ToolAnswer = { ok: true; result: unknown } | { ok: false; error: string; code?: string };
export type ToolHandler = (tool: string, args: unknown) => Promise<ToolAnswer>;

export const RUNTIME_FILE = 'api.json';

export class LocalApi {
  private server: Server | null = null;
  private token = '';
  private port = 0;

  constructor(
    private readonly runtimeDir: string,
    private readonly appVersion: string,
    private readonly handle: ToolHandler
  ) {}

  get running(): boolean {
    return !!this.server;
  }

  get address(): number | null {
    return this.server ? this.port : null;
  }

  async start(): Promise<number> {
    if (this.server) return this.port;
    this.token = randomBytes(32).toString('base64url');
    const server = createServer((req, res) => void this.onRequest(req, res));
    server.keepAliveTimeout = 5000;
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('The local API has no address');
    this.server = server;
    this.port = addr.port;
    const info: RuntimeInfo = {
      api: CLAUDE_API_VERSION,
      port: this.port,
      token: this.token,
      pid: process.pid,
      version: this.appVersion,
      startedAt: new Date().toISOString()
    };
    await fs.mkdir(this.runtimeDir, { recursive: true });
    await writeJsonAtomic(join(this.runtimeDir, RUNTIME_FILE), info);
    log.info(`listening on 127.0.0.1:${this.port}`);
    return this.port;
  }

  async stop(): Promise<void> {
    const server = this.server;
    if (!server) return;
    this.server = null;
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    // remove api.json, unless another copy of Mosaic has written its own since
    const file = join(this.runtimeDir, RUNTIME_FILE);
    try {
      const cur = JSON.parse(await fs.readFile(file, 'utf8')) as Partial<RuntimeInfo>;
      if (cur.token === this.token) await fs.rm(file, { force: true });
    } catch {
      /* already gone */
    }
    log.info('stopped');
  }

  /** Same as stop(), for app exit (synchronous enough: only removes the file). */
  stopSync(): void {
    if (!this.server) return;
    this.server.close();
    this.server = null;
    try {
      const file = join(this.runtimeDir, RUNTIME_FILE);
      const cur = JSON.parse(readFileSync(file, 'utf8')) as Partial<RuntimeInfo>;
      if (cur.token === this.token) rmSync(file, { force: true });
    } catch {
      /* already gone */
    }
  }

  private authorised(req: IncomingMessage): string | null {
    const remote = req.socket.remoteAddress ?? '';
    if (remote !== '127.0.0.1' && remote !== '::ffff:127.0.0.1') return 'Only this PC may connect.';
    if (req.headers.origin !== undefined) return 'Web pages may not use this.';
    const host = String(req.headers.host ?? '').toLowerCase();
    if (host !== `127.0.0.1:${this.port}` && host !== `localhost:${this.port}`) return 'Wrong host.';
    const m = /^Bearer\s+(\S+)$/.exec(String(req.headers.authorization ?? ''));
    if (!m) return 'Missing token.';
    const given = Buffer.from(m[1]!);
    const want = Buffer.from(this.token);
    if (given.length !== want.length || !timingSafeEqual(given, want)) return 'Wrong token.';
    return null;
  }

  private async onRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const send = (status: number, body: unknown) => {
      const text = JSON.stringify(body);
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      res.end(text);
    };
    try {
      const refused = this.authorised(req);
      if (refused) {
        log.warn(`refused a request: ${refused}`);
        req.resume();
        return send(refused === 'Wrong host.' || refused.startsWith('Web') || refused.startsWith('Only') ? 403 : 401, { ok: false, error: refused });
      }
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (req.method === 'GET' && url.pathname === '/v1/ping') {
        req.resume();
        return send(200, { ok: true, app: 'mosaic', api: CLAUDE_API_VERSION, pid: process.pid });
      }
      const m = /^\/v1\/tools\/([a-z_]{1,64})$/.exec(url.pathname);
      if (req.method !== 'POST' || !m) {
        req.resume();
        return send(404, { ok: false, error: 'Not found.' });
      }
      if (!/^application\/json\b/i.test(String(req.headers['content-type'] ?? ''))) {
        req.resume();
        return send(415, { ok: false, error: 'Send JSON.' });
      }
      const body = await readBody(req);
      if (body === null) return send(413, { ok: false, error: 'Too much data in one call.' });
      let args: unknown;
      try {
        args = body.length ? JSON.parse(body) : {};
      } catch {
        return send(400, { ok: false, error: 'That isn’t valid JSON.' });
      }
      send(200, await this.handle(m[1]!, args));
    } catch (err) {
      log.error('request failed', err);
      if (!res.headersSent) send(500, { ok: false, error: 'Mosaic had a problem with that request.' });
    }
  }
}

function readBody(req: IncomingMessage): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let tooBig = false;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) tooBig = true;
      else chunks.push(c);
    });
    req.on('end', () => resolve(tooBig ? null : Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}
