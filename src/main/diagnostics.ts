import { app } from 'electron';
import { promises as fs } from 'node:fs';
import { arch, homedir, release, totalmem, version as osVersion } from 'node:os';
import { join } from 'node:path';
import type { AppContext } from './context';
import { hotkeyStatus } from './hotkeys';

/** Keeps the user's home folder (and with it their Windows user name) out of what they paste into a bug report. */
export function hideHome(text: string, home = homedir()): string {
  if (!home) return text;
  const esc = home.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return text.replace(new RegExp(esc, 'gi'), '~');
}

/** The last `n` warning and error lines of the log. */
export async function recentProblems(logDir: string, n = 40): Promise<string[]> {
  const text = await fs.readFile(join(logDir, 'mosaic.log'), 'utf8').catch(() => '');
  return text.split(/\r?\n/).filter((l) => /\[(WARN|ERROR)\]/.test(l)).slice(-n).map((l) => (l.length > 400 ? `${l.slice(0, 400)}…` : l));
}

/** Plain text describing this copy of Mosaic and this PC, for bug reports. Nothing is sent anywhere. */
export async function diagnosticText(ctx: AppContext): Promise<string> {
  const s = ctx.settings.get();
  const boards = ctx.workspace().listBoards();
  const idx = ctx.search.status();
  const problems = await recentProblems(ctx.paths.logs);
  const gpu = app.getGPUFeatureStatus();
  const lines = [
    `Mosaic ${app.getVersion()} (${app.isPackaged ? 'installed' : 'development'} build)`,
    `Electron ${process.versions.electron}, Chromium ${process.versions.chrome}, Node ${process.versions.node}`,
    `Windows ${release()} (${osVersion()}), ${arch()}, ${Math.round(totalmem() / 2 ** 30)} GB memory, language ${app.getLocale()}`,
    `GPU: canvas ${gpu.gpu_compositing ?? '?'}, rasterization ${gpu.rasterization ?? '?'}`,
    `App folder: ${ctx.paths.root}`,
    `Workspace: ${boards.length} boards, theme ${s.themeId}${s.followSystemTheme ? ' (follows Windows)' : ''}`,
    `Path roots: ${s.pathRoots.map((r) => r.name).join(', ') || 'none'}`,
    `File search: ${s.searchFolders.length} folder(s), ${idx.files} names indexed, ${idx.state}`,
    `Tray: ${s.runInTray ? 'on' : 'off'}; shortcuts: quick capture ${s.quickCaptureHotkey || 'off'} (${hotkeyStatus().quickCapture}), screenshot ${s.screenshotHotkey || 'off'} (${hotkeyStatus().screenshot})`,
    `Reminders: ${s.reminders ? `on at ${s.reminderTime}` : 'off'}; daily backups: ${s.dailyBackups ? `keep ${s.keepDailyBackups}` : 'off'}; interface size ${Math.round(s.uiZoom * 100)}%`,
    '',
    'Recent warnings and errors:',
    ...(problems.length ? problems : ['(none)'])
  ];
  return hideHome(lines.join('\n'));
}
