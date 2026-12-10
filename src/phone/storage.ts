/**
 * Where the phone version keeps everything. On Android the app's own Java code (MosaicAndroid) writes real
 * files in the app's private storage, in the same layout as a workspace folder on the PC:
 *   workspace.json, boards/<id>.json, assets/<picture>, trash/…, versions/…, settings.json, themes/, presets/.
 * In an ordinary browser (tests, previews) the same calls work on an in-memory copy.
 */

/** Relative path inside the phone's Mosaic folder: plain names, no "..", forward slashes. */
const SAFE_PATH = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,120}(\/[A-Za-z0-9_-][A-Za-z0-9._-]{0,120}){0,6}$/;

export function checkPath(p: string): string {
  if (!SAFE_PATH.test(p) || p.split('/').some((part) => part === '.' || part === '..')) throw new Error(`Invalid storage path: ${p}`);
  return p;
}

export interface PhoneStorage {
  readonly kind: 'android' | 'memory';
  readText(path: string): Promise<string | null>;
  /** Crash-safe: the old copy is kept as <file>.bak and the new one replaces it in one step. */
  writeText(path: string, text: string): Promise<void>;
  readBytes(path: string): Promise<Uint8Array | null>;
  writeBytes(path: string, bytes: Uint8Array): Promise<void>;
  /** File names (not folders) directly inside a folder; [] when it doesn't exist. */
  list(dir: string): Promise<string[]>;
  exists(path: string): Promise<boolean>;
  move(from: string, to: string): Promise<void>;
  /** Only for Mosaic's own housekeeping (trash older than the chosen days, old versions, temp files). */
  remove(path: string): Promise<void>;
  /** Address a picture in assets/ can be shown from. */
  pictureUrl(name: string): string;
  /** "Save a copy" of a file somewhere the person picks (Downloads, Drive…). False when they cancel. */
  saveCopy(fileName: string, mime: string, bytes: Uint8Array): Promise<boolean>;
}

// ---------- base64 (the Java bridge only passes text) ----------

export function toBase64(bytes: Uint8Array): string {
  let s = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) s += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  return btoa(s);
}

export function fromBase64(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

// ---------- Android ----------

/** What the app's Java code offers (see android/src/…/MainActivity.java). Every call is synchronous. */
export interface AndroidBridge {
  readText(path: string): string | null;
  writeText(path: string, text: string): boolean;
  readBase64(path: string): string | null;
  writeBase64(path: string, b64: string): boolean;
  list(dir: string): string;
  exists(path: string): boolean;
  move(from: string, to: string): boolean;
  remove(path: string): boolean;
  /** Opens Android's "save to" screen; the answer comes back through window.__mosaicDone(id, ok). */
  saveCopy(requestId: string, fileName: string, mime: string, b64: string): void;
  version(): string;
}

declare global {
  interface Window {
    MosaicAndroid?: AndroidBridge;
    __mosaicDone?: (id: string, ok: boolean) => void;
  }
}

const waiting = new Map<string, (ok: boolean) => void>();

class AndroidStorage implements PhoneStorage {
  readonly kind = 'android' as const;
  constructor(private readonly b: AndroidBridge) {
    window.__mosaicDone = (id, ok) => {
      waiting.get(id)?.(ok);
      waiting.delete(id);
    };
  }
  private ok(done: boolean, what: string, path: string): void {
    if (!done) throw new Error(`Couldn’t ${what} ${path} on the phone (is it full?)`);
  }
  async readText(path: string) {
    return this.b.readText(checkPath(path)) ?? null;
  }
  async writeText(path: string, text: string) {
    this.ok(this.b.writeText(checkPath(path), text), 'save', path);
  }
  async readBytes(path: string) {
    const b64 = this.b.readBase64(checkPath(path));
    return b64 == null ? null : fromBase64(b64);
  }
  async writeBytes(path: string, bytes: Uint8Array) {
    this.ok(this.b.writeBase64(checkPath(path), toBase64(bytes)), 'save', path);
  }
  async list(dir: string) {
    return (JSON.parse(this.b.list(checkPath(dir))) as unknown[]).filter((n): n is string => typeof n === 'string');
  }
  async exists(path: string) {
    return this.b.exists(checkPath(path));
  }
  async move(from: string, to: string) {
    this.ok(this.b.move(checkPath(from), checkPath(to)), 'move', from);
  }
  async remove(path: string) {
    this.b.remove(checkPath(path));
  }
  pictureUrl(name: string) {
    return `/ws/assets/${encodeURIComponent(name)}`;
  }
  saveCopy(fileName: string, mime: string, bytes: Uint8Array) {
    const id = Math.random().toString(36).slice(2);
    return new Promise<boolean>((resolve) => {
      waiting.set(id, resolve);
      this.b.saveCopy(id, fileName, mime, toBase64(bytes));
    });
  }
}

// ---------- in-memory (ordinary browsers: tests and previews) ----------

export class MemoryStorage implements PhoneStorage {
  readonly kind = 'memory' as const;
  readonly files = new Map<string, Uint8Array>();
  private urls = new Map<string, string>();
  /** What saveCopy was given (tests read it). */
  readonly saved: { fileName: string; mime: string; bytes: Uint8Array }[] = [];

  async readText(path: string) {
    const b = this.files.get(checkPath(path));
    return b ? new TextDecoder().decode(b) : null;
  }
  async writeText(path: string, text: string) {
    await this.writeBytes(path, new TextEncoder().encode(text));
  }
  async readBytes(path: string) {
    return this.files.get(checkPath(path)) ?? null;
  }
  async writeBytes(path: string, bytes: Uint8Array) {
    const p = checkPath(path);
    const old = this.files.get(p);
    if (old && !p.startsWith('assets/')) this.files.set(`${p}.bak`, old);
    this.files.set(p, bytes.slice());
  }
  async list(dir: string) {
    const prefix = `${checkPath(dir)}/`;
    return [...this.files.keys()].filter((k) => k.startsWith(prefix) && !k.slice(prefix.length).includes('/')).map((k) => k.slice(prefix.length));
  }
  async exists(path: string) {
    return this.files.has(checkPath(path));
  }
  async move(from: string, to: string) {
    const b = this.files.get(checkPath(from));
    if (!b) throw new Error(`Not found: ${from}`);
    this.files.set(checkPath(to), b);
    this.files.delete(from);
  }
  async remove(path: string) {
    this.files.delete(checkPath(path));
  }
  pictureUrl(name: string) {
    let url = this.urls.get(name);
    const bytes = this.files.get(`assets/${name}`);
    if (!url && bytes) {
      const ext = name.slice(name.lastIndexOf('.') + 1);
      url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: ext === 'svg' ? 'image/svg+xml' : `image/${ext === 'jpg' ? 'jpeg' : ext}` }));
      this.urls.set(name, url);
    }
    return url ?? 'data:,';
  }
  async saveCopy(fileName: string, mime: string, bytes: Uint8Array) {
    this.saved.push({ fileName, mime, bytes });
    return true;
  }
}

export function openStorage(): PhoneStorage {
  return window.MosaicAndroid ? new AndroidStorage(window.MosaicAndroid) : new MemoryStorage();
}
