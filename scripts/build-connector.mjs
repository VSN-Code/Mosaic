// Builds the Mosaic connector for Claude (src/connector/mosaicMcp.ts) into one file with
// everything it needs: out/connector/mosaic-mcp.cjs. It runs inside Mosaic's own program as Node.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));

await build({
  root,
  configFile: false,
  logLevel: 'warn',
  resolve: { alias: { '@shared': resolve(root, 'src/shared') } },
  define: { __MOSAIC_VERSION__: JSON.stringify(pkg.version) },
  ssr: { noExternal: true, target: 'node' },
  build: {
    ssr: resolve(root, 'src/connector/mosaicMcp.ts'),
    outDir: resolve(root, 'out/connector'),
    emptyOutDir: true,
    target: 'node22',
    minify: false,
    sourcemap: false,
    rollupOptions: { output: { format: 'cjs', entryFileNames: 'mosaic-mcp.cjs', codeSplitting: false } }
  }
});
console.log('connector built: out/connector/mosaic-mcp.cjs');
