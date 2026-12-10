// npm run verify:linux: runs scripts/verify-linux.sh as root (directly on Linux, inside WSL on Windows).
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
if (process.platform === 'linux') {
  execFileSync('sudo', ['bash', 'scripts/verify-linux.sh', root], { cwd: root, stdio: 'inherit' });
} else if (process.platform === 'win32') {
  const linuxPath = execFileSync('wsl', ['wslpath', '-a', root.replace(/\\/g, '/')], { encoding: 'utf8' }).trim();
  execFileSync('wsl', ['-u', 'root', '--cd', linuxPath, '--', 'bash', 'scripts/verify-linux.sh', linuxPath], { cwd: root, stdio: 'inherit' });
} else {
  throw new Error('Check the Linux version on Linux, or on Windows with WSL.');
}
