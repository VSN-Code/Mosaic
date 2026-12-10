/**
 * Checks the Android app on a connected phone or emulator (adb), the way a person would use it:
 * touch input, the Back button, restarting the app, saving pictures, and that nothing reaches the internet.
 * Uses the test build (npm run dist:android -- --debuggable), which lets this script look inside the page.
 * Screenshots of the phone's screen go to test-output/android.
 *
 *   ANDROID_HOME=… node scripts/verify-android.mjs [path/to/Mosaic-x.y.z-debuggable.apk]
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { adb, appFile, appList, APP, open, root, shot, sleep, tap, tapOn, touch, viewport } from './android-page.mjs';

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const apk = process.argv[2] ?? join(root, 'release', 'android', `Mosaic-${pkg.version}-debuggable.apk`);
let failures = 0;
const check = (ok, what) => {
  console.log(`${ok ? '  ok ' : '  FAIL'}  ${what}`);
  if (!ok) failures++;
};

if (!existsSync(apk)) throw new Error(`No test build at ${apk}. Run: npm run dist:android -- --debuggable`);
if (!adb('devices').split('\n').slice(1).some((l) => /\tdevice/.test(l))) throw new Error('No phone or emulator connected (adb devices).');

console.log('• install a fresh copy');
adb('install', '-r', apk);
adb('shell', 'pm', 'clear', APP);
const homeBoard = () => JSON.parse(appFile('workspace.json') ?? '{}').homeBoardId;

let page = await open();

console.log('• first start');
await page.waitFor('[data-testid="welcome"]');
shot('1-welcome');
check(await page.eval(() => window.mosaic.platform === 'android' && !!window.MosaicAndroid), 'runs as the Android version, with the app’s storage');
await tapOn(page, '[data-testid="welcome-next"]');
await page.waitFor('[data-testid="welcome-finish"]', 5000);
await sleep(300);
await tapOn(page, '[data-testid="welcome-finish"]');
await page.waitFor('[data-canvas-card]');
await sleep(1500);
shot('2-home');
check(appList('boards').filter((f) => f.endsWith('.json')).length >= 3, 'the sample boards are saved as files on the phone');

console.log('• touch');
const stage = await page.box('.canvas');
const empty = { x: stage.x + 40, y: stage.y + stage.height - 60 };
const v0 = await viewport(page);
await touch(page, [{ from: empty, to: { x: empty.x + 120, y: empty.y - 200 } }]);
await sleep(200);
const v1 = await viewport(page);
check(v1 && Math.abs(v1.x - v0.x - 120) < 3 && Math.abs(v1.y - v0.y + 200) < 3, 'one finger moves the board');
const mid = { x: stage.x + stage.width / 2, y: stage.y + stage.height / 2 };
await touch(page, [
  { from: { x: mid.x - 60, y: mid.y }, to: { x: mid.x - 150, y: mid.y } },
  { from: { x: mid.x + 60, y: mid.y }, to: { x: mid.x + 150, y: mid.y } }
]);
await sleep(200);
const v2 = await viewport(page);
check(v2 && v2.zoom > v1.zoom * 1.3, `two fingers zoom in (${v1?.zoom.toFixed(2)} → ${v2?.zoom.toFixed(2)})`);

console.log('• a note');
const before = await page.count('[data-canvas-card]');
await tap(page, empty);
await sleep(120);
await tap(page, empty);
await page.waitFor('.editing [contenteditable="true"]', 5000).catch(() => null);
check((await page.count('[data-canvas-card]')) === before + 1, 'double-tap on the board adds a note');
check(await page.count('.editing [contenteditable="true"]') === 1, '…ready to type in');
adb('shell', 'input', 'text', 'Hello%sfrom%sthe%sphone');
await sleep(500);
shot('3-typing');
await adb('shell', 'input', 'keyevent', '4'); // Back: stops typing (and closes the keyboard)
await sleep(300);
adb('shell', 'input', 'keyevent', '4');
await sleep(2500);
check((appFile(`boards/${homeBoard()}.json`) ?? '').includes('Hello from the phone'), 'the note is saved on the phone');

console.log('• boards inside boards, and Back');
check(
  await page.eval(() => [...document.querySelectorAll('.topbar button')].every((b) => b.getBoundingClientRect().right <= innerWidth)),
  'every top-bar button fits on the screen'
);
await tapOn(page, '[data-testid="phone-more"]');
await page.waitFor('[data-testid="more-fit"]', 5000);
shot('4-more-menu');
await tapOn(page, '[data-testid="more-fit"]');
await sleep(600);
const bb = await page.eval(() => {
  const r = document.querySelector('[data-canvas-card].card-board')?.getBoundingClientRect();
  return r ? { x: r.x, y: r.y, width: r.width, height: r.height } : null;
});
if (bb) {
  const c = { x: bb.x + bb.width / 2, y: bb.y + Math.min(bb.height / 2, 60) };
  await tap(page, c);
  await sleep(120);
  await tap(page, c);
  await sleep(1500);
}
const inside = await page.text('[data-testid="board-title"]');
check(inside !== 'Home', `double-tap on a board card opens it (“${inside}”)`);
shot('5-inside');
adb('shell', 'input', 'keyevent', '4');
await sleep(1200);
check((await page.text('[data-testid="board-title"]')) === 'Home', 'the phone’s Back button goes back to Home');

console.log('• pictures and privacy');
const asset = await page.eval(async () => {
  const c = document.createElement('canvas');
  c.width = 40;
  c.height = 30;
  const g = c.getContext('2d');
  g.fillStyle = '#e0457b';
  g.fillRect(0, 0, 40, 30);
  const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
  return window.mosaic.assets.saveImage(new Uint8Array(await blob.arrayBuffer()), 'png');
});
const shown = await page.eval(async (name) => {
  const img = new Image();
  img.src = `/ws/assets/${name}`;
  await img.decode();
  return `${img.naturalWidth}x${img.naturalHeight}`;
}, asset);
check(shown === '40x30', 'a picture is stored on the phone and shown from there');
const net = await page.eval(async () => {
  try {
    await fetch('https://example.com/');
    return 'reached';
  } catch {
    return 'blocked';
  }
});
check(net === 'blocked', 'the page can’t reach the internet');
check(!adb('shell', 'dumpsys', 'package', APP).includes('android.permission.INTERNET'), 'the app has no internet permission');

console.log('• saving a board as a file');
void page.eval((id) => window.mosaic.packages.exportBoard(id, 'reference').catch(() => null), homeBoard());
await sleep(2500);
const top = adb('shell', 'dumpsys', 'activity', 'activities');
check(/documentsui/i.test(top.split('\n').filter((l) => /topResumedActivity|mResumedActivity/.test(l)).join('\n')), 'Android’s own “save to” screen opens');
shot('6-save-to');
adb('shell', 'input', 'keyevent', '4');
await sleep(1500);

console.log('• restart');
page.close();
adb('shell', 'am', 'force-stop', APP);
await sleep(800);
page = await open();
await page.waitFor('[data-canvas-card]');
await sleep(1000);
check(await page.hasText('Hello from the phone'), 'after closing and opening again, the note is still there');
check((await page.count('[data-testid="welcome"]')) === 0, 'the welcome steps aren’t shown again');
shot('7-after-restart');

console.log('• German');
const chooseLanguage = (lang) =>
  page.eval((l) => {
    const sel = document.querySelector('[data-testid="settings-language"]');
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(sel, l);
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  }, lang);
await tapOn(page, '[data-testid="phone-more"]');
await page.waitFor('[data-testid="open-settings"]', 5000);
await tapOn(page, '[data-testid="open-settings"]');
await page.waitFor('[data-testid="settings-language"]', 5000);
await chooseLanguage('de');
await sleep(800);
check(await page.hasText('Einstellungen'), 'Settings → Language → Deutsch turns the app German');
shot('8-settings-german');
adb('shell', 'input', 'keyevent', '4');
await sleep(600);
await tapOn(page, '[data-testid="phone-more"]');
await sleep(500);
check(await page.hasText('Alles auf den Bildschirm einpassen'), 'the phone menu is German too');
shot('9-menu-german');
check(await page.hasText('Hello from the phone'), 'your own notes stay as you wrote them');
adb('shell', 'input', 'keyevent', '4');
await sleep(400);
await tapOn(page, '[data-testid="phone-more"]');
await page.waitFor('[data-testid="open-settings"]', 5000);
await tapOn(page, '[data-testid="open-settings"]');
await page.waitFor('[data-testid="settings-language"]', 5000);
await chooseLanguage('en');
await sleep(800);
check(await page.hasText('Settings'), '…and back to English');
adb('shell', 'input', 'keyevent', '4');
await sleep(600);

console.log('• themes, presets and the other panels fit a phone');
const openMore = async (id) => {
  await tapOn(page, '[data-testid="phone-more"]');
  await page.waitFor(`[data-testid="${id}"]`, 5000);
  await tapOn(page, `[data-testid="${id}"]`);
  await sleep(900);
};
const isOpen = () => page.count('[role="dialog"], .context-menu, .search-panel, .modal-backdrop, .menu-backdrop');
/** Anything sticking out past the screen's edges inside an open panel or menu. */
const overflowing = () =>
  page.eval(() => {
    const out = [];
    for (const el of document.querySelectorAll('[role="dialog"] *, .context-menu *, .search-panel *, [role="menu"] *')) {
      const r = el.getBoundingClientRect();
      if ((r.width || r.height) && (r.right > innerWidth + 1 || r.left < -1)) out.push(`${el.tagName.toLowerCase()}.${el.className}`);
    }
    return [...new Set(out)].slice(0, 5);
  });
const backToBoard = async () => {
  for (let i = 0; i < 4 && (await isOpen()); i++) {
    adb('shell', 'input', 'keyevent', '4');
    await sleep(600);
  }
};

await openMore('open-themes');
await page.waitFor('[data-testid="theme-tile"]', 5000);
const tiles = await page.eval(() => [...document.querySelectorAll('[data-testid="theme-tile"] .theme-swatch')].map((s) => Math.round(s.getBoundingClientRect().width)));
check(tiles.length > 5 && tiles.every((w) => w > 120), `theme pictures are shown side by side, none squeezed (${Math.min(...tiles)}px or wider)`);
let over = await overflowing();
check(!over.length, `the themes list fits the screen${over.length ? ` (${over.join(', ')})` : ''}`);
shot('10-themes');
/** How many of these are actually showing (the phone keeps the other theme screen in the page, hidden). */
const seen = (sel) => page.eval((s) => [...document.querySelectorAll(s)].filter((n) => n.getClientRects().length).length, sel);
await tapOn(page, '[data-testid="theme-customise"]');
await sleep(600);
check((await seen('[data-testid="theme-back"]')) === 1 && (await seen('[data-testid="theme-tile"]')) === 0, 'the theme editor opens as its own screen');
const tabCount = await page.count('.theme-main [role="tab"]');
const tooWide = [];
for (let i = 0; i < tabCount; i++) {
  await page.eval((n) => document.querySelectorAll('.theme-main [role="tab"]')[n].click(), i);
  await sleep(300);
  tooWide.push(...(await overflowing()));
}
check(tabCount >= 4 && !tooWide.length, `every tab of the theme editor fits the screen${tooWide.length ? ` (${[...new Set(tooWide)].join(', ')})` : ''}`);
shot('11-theme-editor');
adb('shell', 'input', 'keyevent', '4');
await sleep(600);
check((await seen('[data-testid="theme-tile"]')) > 5 && (await seen('[data-testid="theme-back"]')) === 0, 'Back goes from the theme editor to the list of themes');
if (await isOpen()) {
  // (only while Themes is open: one Back too many on the board would leave the app)
  adb('shell', 'input', 'keyevent', '4');
  await sleep(600);
  check(!(await isOpen()), '…and Back again closes Themes');
}

const addPreset = async (name) => {
  await openMore('open-presets');
  await page.waitFor('[data-testid="preset-tile"]', 5000);
  await page.eval((n) => document.querySelector(`[data-preset="${n}"]`)?.scrollIntoView({ block: 'center' }), name);
  await sleep(400);
  await tapOn(page, `[data-preset="${name}"] .preset-name`);
  await sleep(1200);
  if (await page.count('[data-testid="preset-insert"]')) {
    await tapOn(page, '[data-testid="preset-insert"]');
    await sleep(1500);
  }
  const toast = await page.eval(() => document.querySelector('.toast')?.textContent ?? '');
  await backToBoard();
  return toast;
};
await openMore('open-presets');
await page.waitFor('[data-testid="preset-tile"]', 5000);
over = await overflowing();
check(!over.length, `the presets list fits the screen${over.length ? ` (${over.join(', ')})` : ''}`);
shot('12-presets');
await backToBoard();
const cardsBefore = await page.count('[data-canvas-card]');
check((await addPreset('Simple kanban')).includes('Added'), 'tapping a preset adds it (Simple kanban)');
check((await page.count('[data-canvas-card]')) > cardsBefore, '…its cards are on the board');
const v = await viewport(page);
const fits = await page.eval(() => {
  const sel = [...document.querySelectorAll('[data-canvas-card].selected')];
  return sel.length > 0 && sel.every((n) => {
    const r = n.getBoundingClientRect();
    return r.left >= -1 && r.right <= innerWidth + 1;
  });
});
check(fits, `…and all of them are on screen (zoom ${v?.zoom.toFixed(2)})`);
shot('13-preset-added');
check((await addPreset('Weekly plan')).includes('Added the board'), 'a preset that asks questions first adds its board (Weekly plan)');
check((await addPreset('YouTube video project')).includes('Added the board'), 'a preset that can make computer folders still adds its board');

await openMore('open-settings');
over = await overflowing();
check(!over.length, `Settings fit the screen${over.length ? ` (${over.join(', ')})` : ''}`);
await backToBoard();

// a real finger swipe (Android's own input, not the debugger's) scrolls each long panel to show more
const [sw, sh] = (/(\d+)x(\d+)/.exec(adb('shell', 'wm', 'size')) ?? [0, 1080, 2400]).slice(1).map(Number);
const scrolled = () =>
  page.eval(() => Math.max(0, ...[...document.querySelectorAll('[role="dialog"] *')].map((n) => n.scrollTop)));
for (const [id, name] of [['open-settings', 'Settings'], ['open-presets', 'Presets'], ['open-themes', 'Themes']]) {
  await openMore(id);
  adb('shell', 'input', 'swipe', String(sw / 2), String(Math.round(sh * 0.8)), String(sw / 2), String(Math.round(sh * 0.3)), '400');
  await sleep(1000);
  check((await scrolled()) > 20, `a swipe up scrolls ${name} to show more`);
  await backToBoard();
}
page.close();

console.log(failures ? `\n${failures} check(s) failed` : '\nAll Android checks passed');
process.exit(failures ? 1 : 0);
