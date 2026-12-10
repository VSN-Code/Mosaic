/**
 * Makes the public copy of Mosaic that goes on GitHub: every file git tracks, except the maintainer's private notes,
 * copied into a separate folder (default: release/open-source, which has its own git repository and history).
 * Then it scans every text file for personal details and stops if it finds any.
 *
 *   node scripts/export-open-source.mjs [target folder]
 *
 * What counts as personal is worked out on this computer, never written in here: the user name, the computer's
 * name, the user's home folder, the folders above this project, git's user name and e-mail, and the words in a
 * git-ignored `.private-words` file (one per line; a line starting with "!" is allowed text, e.g. the GitHub account
 * name). Pictures can't be scanned: the script lists the ones that changed, so they can be checked by eye.
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { homedir, hostname, userInfo } from 'node:os';
import { basename, dirname, extname, join, resolve, sep } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const target = resolve(process.argv[2] ?? join(root, 'release', 'open-source'));

/** Kept out of the public copy: notes written for the maintainer, not for users or contributors. */
const PRIVATE = new Set(['MEGAPROMPT.md', 'PROGRESS.md', 'QUESTIONS.md', 'DECISIONS.md']);

const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
const tryGit = (...args) => { try { return git(...args).trim(); } catch { return ''; } };

// --- what is personal on this computer ---
const words = new Set();
const allowed = [];
const add = (w) => { w = (w ?? '').trim(); if (w.length >= 3) words.add(w); };
add(userInfo().username);
add(hostname());
add(homedir());
for (const part of dirname(root).split(/[\\/]/)) if (!/^[A-Za-z]:$/.test(part)) add(part);
add(tryGit('config', 'user.name'));
add(tryGit('config', 'user.email'));
const wordFile = join(root, '.private-words');
if (existsSync(wordFile)) {
  for (const line of readFileSync(wordFile, 'utf8').split(/\r?\n/)) {
    if (line.startsWith('!')) allowed.push(line.slice(1).trim());
    else if (line.trim() && !line.startsWith('#')) add(line);
  }
}
const GENERIC = new Set(['users', 'home', 'mosaic', 'documents', 'desktop', 'projects', 'apps', 'program files']);
const scanWords = [...words].filter((w) => !GENERIC.has(w.toLowerCase()));
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const personal = scanWords.length ? new RegExp(`(?<![A-Za-z0-9])(${scanWords.map(escape).join('|')})(?![A-Za-z0-9])`, 'i') : null;
// a real-looking user folder that isn't one of the neutral examples (you, Public, Default)
const userFolder = /[A-Za-z]:\\{1,2}Users\\{1,2}(?!you\b|<you>|Public\b|Default\b|<name>|\$\{)[A-Za-z0-9._-]+/i;
const email = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const okEmail = /@(anthropic\.com|example\.(com|org)|users\.noreply\.github\.com)$|^git@github\.com$/i;

// --- copy ---
const files = git('ls-files', '-z').split('\0').filter(Boolean).filter((f) => !PRIVATE.has(f) && existsSync(join(root, f)));
const dirty = tryGit('status', '--porcelain', '--', ...files);
if (dirty) {
  console.error('Commit these first, so the public copy matches a saved version:\n' + dirty);
  process.exit(1);
}
const before = new Map();
const hash = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');
if (existsSync(target)) {
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.name === '.git' && dir === target) continue;
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else before.set(p.slice(target.length + 1).split(sep).join('/'), hash(p));
    }
  };
  walk(target);
  for (const e of readdirSync(target)) if (e !== '.git') rmSync(join(target, e), { recursive: true, force: true });
}
mkdirSync(target, { recursive: true });
for (const f of files) {
  mkdirSync(dirname(join(target, f)), { recursive: true });
  copyFileSync(join(root, f), join(target, f));
}

// --- scan ---
const BINARY = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.icns', '.woff', '.woff2', '.ttf', '.otf', '.zip', '.jar', '.jks']);
const problems = [];
const pictures = [];
for (const f of files) {
  const p = join(target, f);
  if (BINARY.has(extname(f).toLowerCase())) {
    if (before.get(f) !== hash(p)) pictures.push(f);
    continue;
  }
  const buf = readFileSync(p);
  if (buf.includes(0)) continue;
  let text = buf.toString('utf8');
  for (const a of allowed) text = text.split(a).join('');
  text.split(/\r?\n/).forEach((line, i) => {
    const hit = (personal && personal.exec(line)?.[0]) || userFolder.exec(line)?.[0] ||
      (f !== 'package-lock.json' && line.match(email)?.find((m) => !okEmail.test(m)));
    if (hit) problems.push(`${f}:${i + 1}: "${hit}"  ${line.trim().slice(0, 120)}`);
  });
  if (personal?.test(f)) problems.push(`${f}: the file name itself`);
}

console.log(`Copied ${files.length} files to ${target} (left out: ${[...PRIVATE].join(', ')}).`);
console.log(`Scanned for ${scanWords.length} personal words, user folders and e-mail addresses.`);
if (pictures.length) console.log(`Pictures that are new or changed since the last copy (check them by eye):\n  ${pictures.join('\n  ')}`);
if (problems.length) {
  console.error(`\nFound ${problems.length} possible personal detail(s). Nothing should be uploaded until they're gone:\n  ${problems.join('\n  ')}`);
  process.exit(2);
}
console.log('No personal details found.');
if (!existsSync(join(target, '.git'))) console.log(`(${basename(target)} has no git repository yet.)`);
