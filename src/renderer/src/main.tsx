import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { ExportView } from './exporter/ExportView';
import { CaptureView } from './capture/CaptureView';
import { SnipView } from './capture/SnipView';
import './styles/base.css';
import { builtInThemes } from '@shared/themes';
import { applyToDocument } from './themes/themeState';
import { setPosixPaths } from '@shared/osPath';

// Linux paths (/home/…) instead of Windows ones (D:…) everywhere in the window
setPosixPaths((window.mosaic?.platform ?? 'win32') !== 'win32');

// the standard look straight away; the chosen theme follows once settings have loaded
applyToDocument(builtInThemes()[0]!);

window.addEventListener('error', (e) => window.mosaic?.app.log('error', `${e.message} @ ${e.filename}:${e.lineno}`));
window.addEventListener('unhandledrejection', (e) => window.mosaic?.app.log('error', `unhandled rejection: ${String(e.reason)}`));

const root = document.getElementById('root');
if (!root) throw new Error('missing #root');
createRoot(root).render(
  <StrictMode>
    {location.hash === '#export' ? <ExportView /> : location.hash === '#capture' ? <CaptureView /> : location.hash === '#snip' ? <SnipView /> : <App />}
  </StrictMode>
);
