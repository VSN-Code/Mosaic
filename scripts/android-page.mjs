/**
 * Driving the Android app from a script: adb, screenshots, the app's files, and a minimal connection to the page
 * inside the app (the WebView's inspector protocol, which only the --debuggable build allows).
 * Used by verify-android.mjs.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

export const root = resolve(import.meta.dirname, '..');
const win = process.platform === 'win32';
const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || (win ? join(process.env.LOCALAPPDATA ?? '', 'Android', 'Sdk') : join(homedir(), 'Android', 'Sdk'));
const adbPath = join(sdk, 'platform-tools', win ? 'adb.exe' : 'adb');
export const APP = 'app.mosaic.board';
export const outDir = join(root, 'test-output', 'android');
mkdirSync(outDir, { recursive: true });

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const adb = (...args) => execFileSync(adbPath, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
export const adbBytes = (...args) => execFileSync(adbPath, args, { maxBuffer: 64 * 1024 * 1024 });

export const shot = (name) => writeFileSync(join(outDir, `${name}.png`), adbBytes('exec-out', 'screencap', '-p'));
export const appFile = (rel) => {
  try {
    return adb('exec-out', 'run-as', APP, 'cat', `files/mosaic/${rel}`);
  } catch {
    return null;
  }
};
export const appList = (rel) => {
  try {
    return adb('exec-out', 'run-as', APP, 'ls', `files/mosaic/${rel}`).split(/\s+/).filter(Boolean);
  } catch {
    return [];
  }
};

/** A minimal connection to the page inside the app (the WebView's inspector protocol). */
export class Page {
  constructor(ws) {
    this.ws = ws;
    this.seq = 0;
    this.waiting = new Map();
    ws.addEventListener('message', (m) => {
      const msg = JSON.parse(m.data);
      const w = msg.id && this.waiting.get(msg.id);
      if (!w) return;
      this.waiting.delete(msg.id);
      if (msg.error) w.reject(new Error(msg.error.message));
      else w.resolve(msg.result);
    });
  }
  send(method, params = {}) {
    const id = ++this.seq;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => this.waiting.set(id, { resolve, reject }));
  }
  /** Runs a function in the page and returns its (JSON) result. */
  async eval(fn, arg) {
    const r = await this.send('Runtime.evaluate', { expression: `(${fn})(${JSON.stringify(arg ?? null)})`, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  }
  async waitFor(selector, timeout = 15000) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      if (await this.eval((s) => !!document.querySelector(s), selector)) return true;
      await sleep(200);
    }
    throw new Error(`not found on the page: ${selector}`);
  }
  count(selector) {
    return this.eval((s) => document.querySelectorAll(s).length, selector);
  }
  text(selector) {
    return this.eval((s) => document.querySelector(s)?.textContent ?? null, selector);
  }
  hasText(t) {
    return this.eval((t) => document.body.innerText.includes(t), t);
  }
  box(selector) {
    return this.eval((s) => {
      const r = document.querySelector(s)?.getBoundingClientRect();
      return r ? { x: r.x, y: r.y, width: r.width, height: r.height } : null;
    }, selector);
  }
  close() {
    this.ws.close();
  }
}

/** Starts the app and connects to its page. */
export async function open() {
  adb('shell', 'am', 'start', '-W', '-n', `${APP}/.MainActivity`);
  let pid = '';
  for (let i = 0; i < 40 && !pid; i++) {
    await sleep(250);
    pid = adb('shell', 'pidof', APP).trim();
  }
  if (!pid) throw new Error('the app did not start');
  adb('forward', '--remove-all');
  adb('forward', 'tcp:9555', `localabstract:webview_devtools_remote_${pid}`);
  let target;
  for (let i = 0; i < 60 && !target; i++) {
    try {
      const list = await (await fetch('http://127.0.0.1:9555/json/list')).json();
      target = list.find((t) => t.type === 'page' && t.url.includes('appassets.androidplatform.net'));
    } catch {
      // not ready yet
    }
    if (!target) await sleep(500);
  }
  if (!target) throw new Error('could not look inside the app (is this the --debuggable build?)');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.addEventListener('open', res, { once: true });
    ws.addEventListener('error', rej, { once: true });
  });
  const page = new Page(ws);
  await page.waitFor('.app', 20000);
  return page;
}

/** Real touch input through the browser engine: one or more fingers moving from → to. */
export async function touch(page, fingers, steps = 8) {
  const pts = (k) => fingers.map((f, id) => ({ x: f.from.x + ((f.to?.x ?? f.from.x) - f.from.x) * k, y: f.from.y + ((f.to?.y ?? f.from.y) - f.from.y) * k, id }));
  await page.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pts(0) });
  if (fingers.some((f) => f.to)) {
    for (let i = 1; i <= steps; i++) {
      await page.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pts(i / steps) });
      await sleep(16);
    }
  }
  await page.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}
export const tap = (page, p) => touch(page, [{ from: p }]);
export async function tapOn(page, selector) {
  const box = await page.box(selector);
  if (!box) throw new Error(`nothing to tap: ${selector}`);
  await tap(page, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
}
export const viewport = (page) =>
  page.eval(() => {
    const m = /translate\(([-\d.]+)px, ([-\d.]+)px\) scale\(([-\d.]+)\)/.exec(document.querySelector('.canvas-layer')?.style.transform ?? '');
    return m ? { x: +m[1], y: +m[2], zoom: +m[3] } : null;
  });
