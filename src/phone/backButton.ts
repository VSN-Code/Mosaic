/**
 * The phone's Back button (or back gesture): closes what is open, then goes back to the previous board.
 * Answers false when there is nothing left to go back to, so Android can leave the app.
 */
import { ui } from '../renderer/src/store/uiStore';
import { goBack } from '../renderer/src/actions';

const OPEN = '[role="dialog"], .context-menu, .search-panel, .modal-backdrop, .menu-backdrop';

/** The panel or menu on top: the last one in the page (later ones are drawn over earlier ones). */
function topmost(): HTMLElement | null {
  const all = [...document.querySelectorAll<HTMLElement>(OPEN)].filter((el) => el.getClientRects().length);
  return all[all.length - 1] ?? null;
}

export function handleBack(): boolean {
  const top = topmost();
  if (top) {
    // Escape is what closes it on a PC; send it from inside that panel so the panel's own handler hears it
    const inside = document.activeElement instanceof HTMLElement && top.contains(document.activeElement) ? document.activeElement : top;
    // anything that changes inside it counts as an answer (a panel may step back a screen instead of closing)
    let changed = false;
    const watch = new MutationObserver(() => (changed = true));
    watch.observe(top, { subtree: true, childList: true, attributes: true, characterData: true });
    const handled = !inside.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
    // a panel that doesn't listen for Escape at all: use its own Close button
    setTimeout(() => {
      watch.disconnect();
      if (handled || changed || !top.isConnected || !top.getClientRects().length) return;
      top.querySelector<HTMLElement>('[aria-label="Close"], [data-testid$="-close"]')?.click();
    }, 50);
    return true;
  }
  if (ui().editingId) {
    ui().setEditing(null);
    return true;
  }
  if (ui().selection.length) {
    ui().select([]);
    return true;
  }
  if (ui().back.length) {
    void goBack();
    return true;
  }
  return false;
}
