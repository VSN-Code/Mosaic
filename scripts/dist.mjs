// Builds the release (npm run dist):
//   release/Mosaic-portable/   a folder; run Mosaic.exe (its data stays inside this folder)
//   release/Mosaic-Setup.exe   the installer
// Rebuilding never touches the data, logs or settings of a Mosaic-portable folder that is already in use.
import { execSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const release = join(root, 'release');
const staging = join(release, 'build');
const portable = join(release, 'Mosaic-portable');
const KEEP = new Set(['data', 'logs', 'electron-data', 'temp']);

const run = (cmd, args) => execSync([cmd, ...args].join(' '), { cwd: root, stdio: 'inherit' });

rmSync(staging, { recursive: true, force: true });
run('npm', ['run', 'build']);
run('node', ['scripts/make-icon.mjs']);
run('npx', ['electron-builder', '--win', '--config', 'electron-builder.yml', '--publish', 'never']);

const unpacked = join(staging, 'win-unpacked');
if (!existsSync(join(unpacked, 'Mosaic.exe'))) throw new Error('electron-builder made no Mosaic.exe');

// replace the program files of the portable folder, keep the user's things
mkdirSync(portable, { recursive: true });
try {
  for (const name of readdirSync(portable)) {
    if (!KEEP.has(name)) rmSync(join(portable, name), { recursive: true, force: true });
  }
  for (const name of readdirSync(unpacked)) cpSync(join(unpacked, name), join(portable, name), { recursive: true });
} catch (err) {
  // e.g. that copy of Mosaic is running, or another program has one of its files open
  console.warn(`\nThe portable folder couldn't be updated (${err.code ?? err}); close any Mosaic started from it and run this again.`);
  console.warn(`The installer is still made. A fresh copy of the program is in ${unpacked}`);
  cpSync(join(staging, 'Mosaic-Setup.exe'), join(release, 'Mosaic-Setup.exe'));
  process.exit(0);
}

cpSync(join(staging, 'Mosaic-Setup.exe'), join(release, 'Mosaic-Setup.exe'));
rmSync(staging, { recursive: true, force: true }); // the copies above are all that's needed
console.log(`\nDone:\n  ${portable}\\Mosaic.exe\n  ${join(release, 'Mosaic-Setup.exe')}`);
