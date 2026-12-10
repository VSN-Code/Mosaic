/**
 * MUST be the first import of the main process (hard rule 2: portable data).
 * Redirects every Electron/Chromium storage location into the app's own folder
 * before any other module gets a chance to touch the disk.
 */
import { app, dialog } from 'electron';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setPosixPaths } from '@shared/osPath';
import { buildPaths, type AppPaths } from './paths';

setPosixPaths(process.platform !== 'win32');

const isLinux = process.platform === 'linux';

function resolveRoot(): string {
  // 1. Explicit override (used by tests, or to keep several separate copies).
  const override = process.env.MOSAIC_HOME;
  if (override && override.trim()) return resolve(override.trim());
  // 2. Packaged app on Windows: the folder that holds Mosaic.exe.
  //    On Linux the program itself can't be written to (an AppImage, or /opt after installing the .deb),
  //    so everything goes into a "Mosaic" folder in the home folder instead.
  if (app.isPackaged) return isLinux ? join(homedir(), 'Mosaic') : dirname(process.execPath);
  // 3. Development: a git-ignored folder inside the project.
  return join(app.getAppPath(), '.mosaic-dev');
}

const root = resolveRoot();
export const paths: AppPaths = buildPaths(root);

try {
  for (const dir of [
    paths.data, paths.workspaces, paths.index, paths.thumbnails, paths.presets, paths.themes,
    paths.backups, paths.runtime, paths.temp, paths.logs, paths.electronData
  ]) {
    mkdirSync(dir, { recursive: true });
  }
  // the folder must be writable: Mosaic keeps everything in it (e.g. not in Program Files without admin rights)
  const probe = join(paths.data, `.write-test-${process.pid}`);
  writeFileSync(probe, '');
  rmSync(probe, { force: true });
} catch (err) {
  const code = (err as NodeJS.ErrnoException).code ?? String(err);
  dialog.showErrorBox(
    'Mosaic can’t save in its folder',
    isLinux
      ? `Mosaic keeps your boards in:\n${root}\n\nIt isn’t allowed to save there (${code}). Check that this folder belongs to you, or start Mosaic with MOSAIC_HOME set to a folder you can save in.`
      : `Mosaic keeps your boards next to Mosaic.exe, in:\n${root}\n\nWindows doesn’t allow Mosaic to save there (${code}). ` +
          'Move the Mosaic folder somewhere you can save files, such as your user folder or another drive (not “Program Files”), or install it again and pick such a folder.'
  );
  process.exit(1);
}

const ed = paths.electronData;
app.setPath('appData', ed);
app.setPath('userData', ed);
app.setPath('sessionData', join(ed, 'session'));
app.setPath('temp', paths.temp);
app.setPath('crashDumps', join(ed, 'crash-dumps'));
app.setAppLogsPath(join(paths.logs, 'electron'));
app.commandLine.appendSwitch('disk-cache-dir', join(ed, 'cache'));
// Node's os.tmpdir() and child processes (ffmpeg etc.) also follow these.
process.env.TEMP = paths.temp;
process.env.TMP = paths.temp;
process.env.TMPDIR = paths.temp;
