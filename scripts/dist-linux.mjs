// npm run dist:linux: builds release/linux/ (an AppImage and a .deb) with scripts/dist-linux.sh.
// On Linux it runs the script directly; on Windows it runs it inside WSL (any installed Linux, e.g. Ubuntu).
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

if (process.platform === 'linux') {
  execFileSync('bash', ['scripts/dist-linux.sh', root], { cwd: root, stdio: 'inherit' });
} else if (process.platform === 'win32') {
  const linuxPath = execFileSync('wsl', ['wslpath', '-a', root.replace(/\\/g, '/')], { encoding: 'utf8' }).trim();
  execFileSync('wsl', ['--cd', linuxPath, '--', 'bash', 'scripts/dist-linux.sh', linuxPath], { cwd: root, stdio: 'inherit' });
} else {
  throw new Error('Build the Linux version on Linux, or on Windows with WSL.');
}
