# Developing Mosaic

This page is for people who want to change Mosaic's code. To use Mosaic, see the [README](../README.md).

## Setup

- [Node.js](https://nodejs.org) 22 or newer, npm and Git.
- Windows 10/11 is the main platform. Linux builds are made on Linux or in WSL.
- For the Android app: the Android SDK (`platforms/android-35`, `build-tools/35.0.0`) and a JDK 17 or newer.

```bash
npm install
npm run dev      # the app with live reload
npm run check    # type checks, lint and unit tests: run this before every commit
```

## How the code is organised

Mosaic is an [Electron](https://www.electronjs.org) app. The main process owns everything that touches the disk;
the window is a React app that talks to it only through a small, validated bridge.

| Folder | What's in it |
|---|---|
| `src/main/` | Electron main process: the workspace store (boards on disk, atomic saves), settings, files and folders, thumbnails, the file-search index, backups and board history, presets, themes, exports, reminders, the tray, and the Claude service |
| `src/main/search/` | the local file index (a scanner in a worker process) and the optional *Everything* integration |
| `src/main/claude/` | the local API the Claude connector talks to, and its folder permissions |
| `src/preload/` | the bridge between the window and the main process (`contextIsolation` on, no Node in the window) |
| `src/renderer/src/` | the React UI: canvas, cards, editor (TipTap), panels, presets, themes, search, importer, exporter |
| `src/shared/` | code used on both sides: the board model and schema, validation, board operations, presets, themes, path roots, i18n |
| `src/connector/` | the MCP server that Claude Desktop/Code starts; it runs as Node inside `Mosaic.exe` and talks to Mosaic over HTTP on 127.0.0.1 only |
| `src/phone/` | the Android version's replacements for the main process (storage inside the app, Back button, touch) |
| `android/` | the tiny Java shell (one WebView activity) and the app's manifest and icons |
| `scripts/` | builds and end-to-end checks for Windows, Linux and Android |
| `tests/unit/` | Vitest unit tests |
| `tests/e2e/` | Playwright tests that drive the built Electron app |
| `build/` | icons and the installer script used by electron-builder |

## Rules the code keeps

These are part of what Mosaic promises its users. Please keep them in any change:

1. **Local only.** No accounts, cloud services, telemetry, analytics or auto-update. Link previews are the only
   network use, and they can be switched off.
2. **Portable data.** On Windows all data lives in the app's own folder (`src/main/portable.ts`).
3. **Never destroy user files.** Anything Mosaic deletes goes to the Recycle Bin / trash. File operations are logged
   and undoable.
4. **Saves are atomic** (write to a temporary file, then rename), so a crash never leaves a half-written board.
5. **Don't trigger cloud downloads.** Reading files in OneDrive-style folders must not force placeholders to
   download (thumbnails and search check file attributes first).
6. **Security:** `contextIsolation` on, `nodeIntegration` off, and every IPC input is validated (`src/shared/validation.ts`, zod schemas).
7. **Dependencies must be MIT, Apache 2.0 or BSD licensed** (fonts: SIL OFL).
8. **Tests never touch real data or the real screen.** They use folders inside the git-ignored `test-output/`.
9. **No personal paths or names in code.** Use neutral examples such as `D:\Projects`.

## Tests

| Command | What it runs |
|---|---|
| `npm run check` | `tsc` for main, renderer and e2e projects, ESLint, and all unit tests |
| `npm test` | unit tests only |
| `npm run test:perf` | the file-search performance test |
| `npm run test:e2e` | builds, then runs the Playwright tests against the real app (this opens test windows) |
| `npm run verify:release` | builds and checks the portable folder and the installer end to end |

## Building releases

- **Windows:** `npm run dist` → `release/Mosaic-portable/` (zip it for sharing) and `release/Mosaic-Setup.exe`.
  The builds aren't code-signed.
- **Linux:** `npm run dist:linux` (on Linux or in WSL) → `release/linux/` with an AppImage and a `.deb`.
- **Android:** `npm run dist:android` → `release/android/Mosaic-<version>.apk`. The APK is built with the SDK's own
  tools (aapt2, javac, d8, zipalign, apksigner), without Gradle; see `scripts/build-android.mjs`. The first build
  makes a signing key in `.android-signing/` (git-ignored). Keep a copy of it: updates must be signed with the same
  key, or Android refuses to install them over the old app. `--debuggable` makes a build the emulator checks can
  look inside; never share that one.

## Data formats

- A workspace is a folder with `workspace.json` and one JSON file per board, plus an `assets/` folder for pictures.
- `.mosaicboard`, `.mosaicpreset` and `.mosaictheme` files are zip packages with a JSON manifest. Their formats
  are checked in `src/shared/validation.ts` and versioned; older files are migrated when they're opened (`src/shared/schema/migrate.ts`).
