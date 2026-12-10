/** Builds the phone version's page (out/phone), which the Android app carries inside it. */
import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const pkg = JSON.parse(readFileSync(resolve(__dirname, 'package.json'), 'utf8')) as { version: string };

export default defineConfig({
  root: resolve(__dirname, 'src/phone'),
  base: '/',
  plugins: [react()],
  define: { __MOSAIC_VERSION__: JSON.stringify(pkg.version) },
  resolve: {
    alias: { '@shared': resolve(__dirname, 'src/shared'), '@renderer': resolve(__dirname, 'src/renderer/src') }
  },
  build: {
    outDir: resolve(__dirname, 'out/phone'),
    emptyOutDir: true,
    // every file in one folder: the Android packaging tool on Windows writes sub-folder names with backslashes
    assetsDir: '',
    target: 'chrome110',
    // one script file: WebView loads it from the app itself
    rollupOptions: { input: resolve(__dirname, 'src/phone/index.html') }
  }
});
