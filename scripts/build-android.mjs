/**
 * Builds the Android app (release/android/Mosaic-<version>.apk) with the Android SDK's own tools: no Gradle.
 *   1. the phone page (vite.phone.config.mts) -> out/phone
 *   2. aapt2: resources + manifest -> base APK, with the page inside as assets/web
 *   3. javac + d8: android/src -> classes.dex, added to the APK
 *   4. zipalign + apksigner: signed with the key in .android-signing/ (made the first time; keep it safe:
 *      updates of the app have to be signed with the same key)
 *
 * Needs: ANDROID_HOME (or ANDROID_SDK_ROOT) with platforms/android-35 and build-tools/35.0.0, and a JDK 17+
 * (JAVA_HOME, or java/javac on the PATH).
 * Options: --debuggable  (lets the emulator test look inside the page; never for sharing)
 */
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';

const root = resolve(import.meta.dirname, '..');
const win = process.platform === 'win32';
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const debuggable = process.argv.includes('--debuggable');

const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || (win ? join(process.env.LOCALAPPDATA ?? '', 'Android', 'Sdk') : join(homedir(), 'Android', 'Sdk'));
const PLATFORM = '35';
const BUILD_TOOLS = '35.0.0';
const androidJar = join(sdk, 'platforms', `android-${PLATFORM}`, 'android.jar');
const bt = join(sdk, 'build-tools', BUILD_TOOLS);
if (!existsSync(androidJar) || !existsSync(bt)) {
  console.error(`The Android SDK wasn't found at ${sdk} (needs platforms/android-${PLATFORM} and build-tools/${BUILD_TOOLS}). Set ANDROID_HOME.`);
  process.exit(1);
}
const javaBin = (name) => (process.env.JAVA_HOME ? join(process.env.JAVA_HOME, 'bin', name + (win ? '.exe' : '')) : name);
const tool = (name, bat = false) => join(bt, name + (win ? (bat ? '.bat' : '.exe') : ''));

const run = (cmd, args, opts = {}) => {
  const bat = win && cmd.endsWith('.bat');
  execFileSync(bat ? 'cmd.exe' : cmd, bat ? ['/d', '/s', '/c', cmd, ...args] : args, { stdio: 'inherit', ...opts });
};

// version code: 1.2.3 -> 10203 (must grow with every release)
const [maj, min, pat] = pkg.version.split('.').map((n) => parseInt(n, 10) || 0);
const versionCode = String(maj * 10000 + min * 100 + pat);

const work = join(root, 'out', 'android');
rmSync(work, { recursive: true, force: true });
mkdirSync(work, { recursive: true });

console.log('• phone page');
run(process.execPath, [join(root, 'node_modules', 'vite', 'bin', 'vite.js'), 'build', '-c', join(root, 'vite.phone.config.mts')], { cwd: root });
const pageFiles = readdirSync(join(root, 'out', 'phone'), { withFileTypes: true });
if (pageFiles.some((e) => e.isDirectory())) throw new Error('out/phone must be one flat folder (see vite.phone.config.mts)');
cpSync(join(root, 'out', 'phone'), join(work, 'assets'), { recursive: true });

console.log('• resources');
let manifest = readFileSync(join(root, 'android', 'AndroidManifest.xml'), 'utf8');
if (debuggable) manifest = manifest.replace('<application', '<application android:debuggable="true"');
writeFileSync(join(work, 'AndroidManifest.xml'), manifest);
run(tool('aapt2'), ['compile', '--dir', join(root, 'android', 'res'), '-o', join(work, 'res.zip')]);
const base = join(work, 'base.apk');
run(tool('aapt2'), [
  'link', '-o', base, '-I', androidJar, '--manifest', join(work, 'AndroidManifest.xml'),
  '--min-sdk-version', '26', '--target-sdk-version', PLATFORM, '--version-code', versionCode, '--version-name', pkg.version,
  '-A', join(work, 'assets'), join(work, 'res.zip')
]);

console.log('• code');
const javaFiles = [];
const walk = (d) => {
  for (const e of readdirSync(d, { withFileTypes: true })) {
    if (e.isDirectory()) walk(join(d, e.name));
    else if (e.name.endsWith('.java')) javaFiles.push(join(d, e.name));
  }
};
walk(join(root, 'android', 'src'));
const classes = join(work, 'classes');
mkdirSync(classes);
run(javaBin('javac'), ['-source', '11', '-target', '11', '-Xlint:-options', '-encoding', 'UTF-8', '-classpath', androidJar, '-d', classes, ...javaFiles]);
const classFiles = [];
const walkC = (d) => {
  for (const e of readdirSync(d, { withFileTypes: true })) {
    if (e.isDirectory()) walkC(join(d, e.name));
    else if (e.name.endsWith('.class')) classFiles.push(join(d, e.name));
  }
};
walkC(classes);
const dex = join(work, 'dex');
mkdirSync(dex);
run(tool('d8', true), ['--release', '--min-api', '26', '--lib', androidJar, '--output', dex, ...classFiles]);
run(tool('aapt'), ['add', base, 'classes.dex'], { cwd: dex });

console.log('• sign');
const aligned = join(work, 'aligned.apk');
run(tool('zipalign'), ['-p', '-f', '4', base, aligned]);
const keyDir = process.env.MOSAIC_ANDROID_KEYS || join(root, '.android-signing');
const ks = join(keyDir, 'mosaic.jks');
const passFile = join(keyDir, 'password.txt');
if (!existsSync(ks)) {
  mkdirSync(keyDir, { recursive: true });
  const pass = randomBytes(18).toString('base64url');
  writeFileSync(passFile, pass + '\n');
  run(javaBin('keytool'), [
    '-genkeypair', '-keystore', ks, '-storetype', 'PKCS12', '-alias', 'mosaic', '-keyalg', 'RSA', '-keysize', '4096', '-validity', '36500',
    '-dname', 'CN=Mosaic', '-storepass', pass, '-keypass', pass
  ]);
  console.log(`  made a new signing key in ${keyDir} — keep a copy: app updates must be signed with it`);
}

const outDir = join(root, 'release', 'android');
mkdirSync(outDir, { recursive: true });
const apk = join(outDir, `Mosaic-${pkg.version}${debuggable ? '-debuggable' : ''}.apk`);
run(tool('apksigner', true), ['sign', '--ks', ks, '--ks-key-alias', 'mosaic', '--ks-pass', `file:${passFile}`, '--v4-signing-enabled', 'false', '--out', apk, aligned]);
run(tool('apksigner', true), ['verify', apk]);
console.log(`\nBuilt ${apk}`);
