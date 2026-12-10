/**
 * Fingers on a phone: a double-tap is spotted here (and passed on as a double-click), because a touch
 * screen's own double-tap isn't reliable. The real double-click the browser may send as well is then ignored.
 */
let lastTap: { key: string; t: number; x: number; y: number } | null = null;
let ignoreNativeUntil = 0;

/** Records a tap; true when it is the second tap of a double-tap on the same thing. */
export function isDoubleTap(key: string, x: number, y: number): boolean {
  const now = Date.now();
  const hit = !!lastTap && lastTap.key === key && now - lastTap.t < 380 && Math.hypot(x - lastTap.x, y - lastTap.y) < 30;
  lastTap = hit ? null : { key, t: now, x, y };
  if (hit) ignoreNativeUntil = now + 700;
  return hit;
}

/** A browser-made double-click right after a double-tap we handled ourselves. */
export const nativeDoubleAfterTap = (e: { nativeEvent: Event }): boolean => e.nativeEvent.isTrusted && Date.now() < ignoreNativeUntil;

/** Sends a double-click to an element (for a double-tap). */
export function sendDoubleClick(target: EventTarget | null, x: number, y: number): void {
  target?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, clientX: x, clientY: y }));
}
