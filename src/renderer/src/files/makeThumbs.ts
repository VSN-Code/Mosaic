/**
 * Thumbnails the window draws itself when Windows has none: a frame from a video, or a sound's waveform.
 * One at a time, so a board full of media files doesn't hog the computer.
 */
import { caseKey } from '@shared/osPath';
import { fileCategory, WEB_AUDIO, WEB_VIDEO } from '@shared/fileTypes';
import { coverColors } from './TypeCover';
import { setThumb } from './fileData';

const W = 320;
const H = 240;
const MAX_AUDIO_BYTES = 80 * 1024 * 1024;
const tried = new Set<string>();
let chain: Promise<unknown> = Promise.resolve();

function canvasPng(c: HTMLCanvasElement): Promise<Uint8Array> {
  return new Promise((resolve, reject) =>
    c.toBlob((b) => (b ? b.arrayBuffer().then((a) => resolve(new Uint8Array(a)), reject) : reject(new Error('no image'))), 'image/png')
  );
}

function videoFrame(url: string): Promise<HTMLCanvasElement> {
  return new Promise((resolve, reject) => {
    const v = document.createElement('video');
    v.muted = true;
    v.crossOrigin = 'anonymous'; // so the frame can be saved
    v.preload = 'metadata';
    v.src = url;
    const timer = setTimeout(() => fail(new Error('timeout')), 15_000);
    const cleanup = () => {
      clearTimeout(timer);
      v.removeAttribute('src');
      v.load();
    };
    const fail = (e: Error) => {
      cleanup();
      reject(e);
    };
    v.onerror = () => fail(new Error('cannot play'));
    v.onloadedmetadata = () => {
      v.currentTime = Math.min(Math.max(0.5, (v.duration || 10) * 0.1), 30);
    };
    v.onseeked = () => {
      const vw = v.videoWidth || W;
      const vh = v.videoHeight || H;
      const scale = Math.min(1, 480 / Math.max(vw, vh));
      const c = document.createElement('canvas');
      c.width = Math.round(vw * scale);
      c.height = Math.round(vh * scale);
      c.getContext('2d')!.drawImage(v, 0, 0, c.width, c.height);
      cleanup();
      resolve(c);
    };
  });
}

async function waveform(url: string, ext: string): Promise<HTMLCanvasElement> {
  const buf = await (await fetch(url)).arrayBuffer();
  const ctx = new OfflineAudioContext(1, 1, 44100);
  const audio = await ctx.decodeAudioData(buf);
  const data = audio.getChannelData(0);
  const bars = 64;
  const step = Math.max(1, Math.floor(data.length / bars));
  const peaks: number[] = [];
  for (let i = 0; i < bars; i++) {
    let max = 0;
    for (let j = i * step; j < Math.min(data.length, (i + 1) * step); j += 16) max = Math.max(max, Math.abs(data[j]!));
    peaks.push(max);
  }
  const top = Math.max(0.01, ...peaks);
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;
  const [a, b] = coverColors(fileCategory(ext));
  const grad = g.createLinearGradient(0, 0, W, H);
  grad.addColorStop(0, a);
  grad.addColorStop(1, b);
  g.fillStyle = grad;
  g.fillRect(0, 0, W, H);
  g.fillStyle = 'rgba(255,255,255,0.9)';
  const bw = W / bars;
  peaks.forEach((p, i) => {
    const h = Math.max(3, (p / top) * H * 0.62);
    const x = i * bw + bw * 0.2;
    const r = Math.min(3, bw * 0.3);
    g.beginPath();
    g.roundRect(x, (H - h) / 2, bw * 0.6, h, r);
    g.fill();
  });
  return c;
}

/** Makes (once) a thumbnail for a video or sound file Windows couldn't picture. */
export function makeThumb(path: string, ext: string, size: number | null): void {
  const key = caseKey(path);
  if (tried.has(key)) return;
  const isVideo = WEB_VIDEO.has(ext);
  const isAudio = WEB_AUDIO.has(ext);
  if (!isVideo && !isAudio) return;
  if (isAudio && size !== null && size > MAX_AUDIO_BYTES) return;
  tried.add(key);
  chain = chain.then(async () => {
    try {
      const url = await window.mosaic.files.mediaUrl(path);
      if (!url) return;
      const canvas = isVideo ? await videoFrame(url) : await waveform(url, ext);
      const name = await window.mosaic.thumbs.store(path, await canvasPng(canvas));
      if (name) setThumb(path, name);
    } catch (err) {
      window.mosaic.app.log('info', `no thumbnail for ${path}: ${String(err)}`);
    }
  });
}
