import { net } from 'electron';
import { extForMime, saveAssetBuffer } from './assets';

export interface LinkPreview {
  url: string;
  title: string;
  description: string;
  siteName: string;
  image: string | null;
  fetchedAt: string;
}

const PAGE_LIMIT = 1024 * 1024;
const IMAGE_LIMIT = 5 * 1024 * 1024;
const TIMEOUT_MS = 8000;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140 Safari/537.36 Mosaic';

export function isWebUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

async function readLimited(res: Response, limit: number): Promise<Uint8Array> {
  if (!res.body) return new Uint8Array();
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done || !value) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel();
      break;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(Math.min(total, limit));
  let o = 0;
  for (const c of chunks) {
    out.set(c.subarray(0, out.length - o), o);
    o += c.byteLength;
    if (o >= out.length) break;
  }
  return out;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };
export function decodeEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&([a-z0-9#]+);/gi, (m, n: string) => ENTITIES[n.toLowerCase()] ?? m);
}

/** Pulls title/description/image out of a page's <head>, preferring Open Graph tags. */
export function parseMeta(html: string): { title: string; description: string; siteName: string; image: string } {
  const head = html.slice(0, 400_000);
  const metas = new Map<string, string>();
  for (const m of head.matchAll(/<meta\b[^>]*>/gi)) {
    const tag = m[0];
    const key = /\b(?:property|name|itemprop)\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]?.toLowerCase();
    const content = /\bcontent\s*=\s*"([^"]*)"|\bcontent\s*=\s*'([^']*)'/i.exec(tag);
    const value = content?.[1] ?? content?.[2];
    if (key && value !== undefined && !metas.has(key)) metas.set(key, decodeEntities(value).trim());
  }
  const titleTag = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(head)?.[1];
  const pick = (...keys: string[]) => keys.map((k) => metas.get(k)).find((v) => v) ?? '';
  return {
    title: pick('og:title', 'twitter:title') || decodeEntities(titleTag?.replace(/\s+/g, ' ').trim() ?? ''),
    description: pick('og:description', 'twitter:description', 'description'),
    siteName: pick('og:site_name', 'application-name'),
    image: pick('og:image:secure_url', 'og:image', 'og:image:url', 'twitter:image', 'twitter:image:src', 'image')
  };
}

async function fetchWithTimeout(url: string, accept: string): Promise<Response> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    return await net.fetch(url, {
      signal: ctrl.signal,
      redirect: 'follow',
      headers: { 'User-Agent': UA, Accept: accept, 'Accept-Language': 'en,*;q=0.5' },
      credentials: 'omit'
    } as RequestInit);
  } finally {
    clearTimeout(t);
  }
}

/** Fetches a page's preview. Only ever called when link previews are switched on in Settings. */
export async function fetchLinkPreview(url: string, assetsDir: string): Promise<LinkPreview> {
  if (!isWebUrl(url)) throw new Error('Only web links can be previewed');
  const res = await fetchWithTimeout(url, 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5');
  const finalUrl = res.url || url;
  const host = new URL(finalUrl).hostname.replace(/^www\./, '');
  const type = res.headers.get('content-type') ?? '';
  let meta = { title: '', description: '', siteName: '', image: '' };
  let image: string | null = null;
  if (type.startsWith('image/')) {
    const ext = extForMime(type);
    const bytes = await readLimited(res, IMAGE_LIMIT);
    if (ext && bytes.byteLength) image = await saveAssetBuffer(assetsDir, bytes, ext);
  } else if (/html|xml/i.test(type) || !type) {
    const bytes = await readLimited(res, PAGE_LIMIT);
    const charset = /charset=([\w-]+)/i.exec(type)?.[1] ?? 'utf-8';
    let html: string;
    try {
      html = new TextDecoder(charset).decode(bytes);
    } catch {
      html = new TextDecoder().decode(bytes);
    }
    meta = parseMeta(html);
  }
  if (meta.image && !image) {
    try {
      const imgUrl = new URL(meta.image, finalUrl).toString();
      if (isWebUrl(imgUrl)) {
        const ir = await fetchWithTimeout(imgUrl, 'image/avif,image/webp,image/png,image/*;q=0.8');
        const ext = extForMime(ir.headers.get('content-type') ?? '');
        if (ir.ok && ext) {
          const bytes = await readLimited(ir, IMAGE_LIMIT);
          if (bytes.byteLength && bytes.byteLength < IMAGE_LIMIT) image = await saveAssetBuffer(assetsDir, bytes, ext);
        }
      }
    } catch {
      image = null;
    }
  }
  return {
    url: finalUrl,
    title: meta.title.slice(0, 300) || host,
    description: meta.description.slice(0, 600),
    siteName: meta.siteName.slice(0, 100) || host,
    image,
    fetchedAt: new Date().toISOString()
  };
}
