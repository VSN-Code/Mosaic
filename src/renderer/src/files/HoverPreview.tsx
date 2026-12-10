/**
 * Hover previews on file cards: videos scrub with the mouse, sounds play, text files show their first lines.
 * Nothing loads until the pointer has rested on the card for a moment.
 */
import { useEffect, useRef, useState } from 'react';
import { isTextLike, WEB_AUDIO, WEB_VIDEO } from '@shared/fileTypes';
import { useUi } from '../store/uiStore';

const DELAY = 450;

type Mode = 'video' | 'audio' | 'text' | null;
const modeFor = (ext: string): Mode => (WEB_VIDEO.has(ext) ? 'video' : WEB_AUDIO.has(ext) ? 'audio' : isTextLike(ext) ? 'text' : null);

export function HoverPreview({ path, ext }: { path: string; ext: string }) {
  const mode = modeFor(ext);
  const host = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const [text, setText] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const media = useRef<HTMLVideoElement & HTMLAudioElement>(null);
  const dragging = useUi((s) => !!s.drag);

  // listen on the whole card, not just the cover
  useEffect(() => {
    const card = host.current?.closest('.card') as HTMLElement | null;
    if (!card || !mode) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const enter = () => {
      timer = setTimeout(() => setActive(true), DELAY);
    };
    const leave = () => {
      if (timer) clearTimeout(timer);
      setActive(false);
    };
    card.addEventListener('pointerenter', enter);
    card.addEventListener('pointerleave', leave);
    card.addEventListener('pointerdown', leave);
    return () => {
      leave();
      card.removeEventListener('pointerenter', enter);
      card.removeEventListener('pointerleave', leave);
      card.removeEventListener('pointerdown', leave);
    };
  }, [mode]);

  useEffect(() => {
    if (!active || dragging) return;
    let gone = false;
    if (mode === 'text') {
      void window.mosaic.files.textHead(path).then((t) => !gone && setText(t));
    } else if (mode) {
      void window.mosaic.files.mediaUrl(path).then((u) => !gone && setUrl(u));
    }
    return () => {
      gone = true;
      setUrl(null);
      setText(null);
      setProgress(0);
    };
  }, [active, dragging, mode, path]);

  if (!mode) return null;
  const show = active && !dragging;
  return (
    <div
      ref={host}
      className={`hover-preview ${show ? 'on' : ''} ${mode}`}
      data-testid="hover-preview"
      onPointerMove={(e) => {
        const m = media.current;
        if (mode !== 'video' || !m || !m.duration) return;
        const r = e.currentTarget.getBoundingClientRect();
        const f = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
        m.currentTime = f * m.duration;
        setProgress(f);
      }}
    >
      {show && mode === 'video' && url && (
        <video ref={media} src={url} muted autoPlay loop playsInline preload="auto" />
      )}
      {show && mode === 'audio' && url && (
        <>
          <audio
            ref={media}
            src={url}
            autoPlay
            onTimeUpdate={(e) => {
              const a = e.currentTarget;
              if (a.duration) setProgress(a.currentTime / a.duration);
            }}
            onLoadedMetadata={(e) => {
              e.currentTarget.volume = 0.6;
            }}
          />
          <div className="audio-playing" aria-label="Playing">
            <span />
            <span />
            <span />
            <span />
          </div>
        </>
      )}
      {show && mode === 'text' && text !== null && <pre className="text-peek">{text || '(empty)'}</pre>}
      {show && (mode === 'video' || mode === 'audio') && url && (
        <div className="preview-progress">
          <div style={{ width: `${progress * 100}%` }} />
        </div>
      )}
    </div>
  );
}
