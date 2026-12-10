import { join } from 'node:path';

/** Every folder the app writes to, all under one root. */
export interface AppPaths {
  root: string;
  data: string;
  settingsFile: string;
  workspaces: string;
  index: string;
  cache: string;
  thumbnails: string;
  presets: string;
  themes: string;
  backups: string;
  runtime: string;
  temp: string;
  logs: string;
  electronData: string;
}

export function buildPaths(root: string): AppPaths {
  const data = join(root, 'data');
  const cache = join(data, 'cache');
  return {
    root,
    data,
    settingsFile: join(data, 'settings.json'),
    workspaces: join(data, 'workspaces'),
    index: join(data, 'index'),
    cache,
    thumbnails: join(cache, 'thumbnails'),
    presets: join(data, 'presets'),
    themes: join(data, 'themes'),
    backups: join(data, 'backups'),
    runtime: join(data, 'runtime'),
    temp: join(root, 'temp'),
    logs: join(root, 'logs'),
    electronData: join(root, 'electron-data')
  };
}
