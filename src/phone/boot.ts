/** Starts the phone version: sets up window.mosaic on the phone's own storage, then the same window as on the PC. */
import { setPictureUrl } from '@shared/api';
import { createPhoneApi } from './phoneApi';
import { openStorage } from './storage';

async function start(): Promise<void> {
  const storage = openStorage();
  setPictureUrl((name) => storage.pictureUrl(name));
  const backend = await createPhoneApi(storage);
  window.mosaic = backend.api;
  // tests in an ordinary browser look at what was saved
  if (storage.kind === 'memory') (window as unknown as { __mosaicPhone: unknown }).__mosaicPhone = backend;
  // the Unsorted tray would cover most of a phone screen: it starts closed (the tray button opens it)
  const { useUi } = await import('../renderer/src/store/uiStore');
  useUi.setState({ unsortedOpen: false });
  await import('../renderer/src/main');
  const { handleBack } = await import('./backButton');
  const { useBoardStore } = await import('../renderer/src/store/boardStore');
  const flush = () => void useBoardStore.getState().flush();
  (window as unknown as { __mosaicFlush: () => void }).__mosaicFlush = flush;
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && flush());
  (window as unknown as { __mosaicBack: () => boolean }).__mosaicBack = handleBack;
}

start().catch((err: unknown) => {
  document.body.innerHTML = '';
  const box = document.createElement('div');
  box.className = 'fatal';
  box.innerHTML = '<h1>Mosaic couldn’t start</h1><p></p><p class="muted">Your boards have not been changed.</p>';
  box.querySelector('p')!.textContent = String(err);
  document.body.appendChild(box);
});
