# Mosaic

**Visual boards for your ideas, projects and files: local-first, private, and open source.**

Mosaic is a desktop app for planning things visually, in the spirit of Milanote. You put notes, to-do lists,
pictures, links, tables, sketches, columns and **your real files and folders** on an endless canvas, and nest boards
inside boards. Everything stays on your own computer: no account, no cloud, no telemetry, no ads. The only thing
that ever goes online is fetching link previews, and you can switch that off.

[![Licence: MIT](https://img.shields.io/badge/licence-MIT-blue.svg)](LICENSE)
![Windows](https://img.shields.io/badge/Windows-10%20%7C%2011-0078D6)
![Linux](https://img.shields.io/badge/Linux-AppImage%20%7C%20.deb-FCC624)
![Android](https://img.shields.io/badge/Android-8%2B-3DDC84)

![A video project board made from a starter preset](docs/images/phase5-youtube-board.png)

The full list of tools and shortcuts is in the **[User guide](USER-GUIDE.md)**.

---

## Contents

- [Features](#features)
- [Privacy](#privacy)
- [Getting Mosaic](#getting-mosaic)
- [Where your data is](#where-your-data-is)
- [Backing up, and moving to another PC](#backing-up-and-moving-to-another-pc)
- [Sharing presets, themes and boards](#sharing-presets-themes-and-boards)
- [Connecting Claude](#connecting-claude)
- [If something goes wrong](#if-something-goes-wrong)
- [Building from source](#building-from-source)
- [Contributing](#contributing)
- [Licence](#licence)

---

## Features

**Boards and cards**
- An endless, zoomable canvas with snapping, box-select, undo/redo, copy and paste, and autosave.
- Cards for notes (rich text), headings, to-do lists, tables, images, links with previews, colours, comments,
  sketches, documents, columns, frames and lines/arrows.
- Boards inside boards, with a breadcrumb trail, an **Unsorted** side panel to park cards, and an app trash.
- Due dates and reminders, a "due soon" list, focus mode and quick capture from anywhere.

**Your real files and folders**
- Drag files and folders onto a board. They become clickable cards with thumbnails (pictures, video, audio, PDFs,
  `.blend` files and more), custom covers and smart generic designs.
- Live folder cards that show what's inside, and smart folders (a folder plus a filter, e.g. all `*.blend`).
- **Path roots** (e.g. `{PROJECTS}` = `D:\Projects`) keep file cards working when your files move to another
  drive or PC.
- Safe file operations: renaming and moving are logged and undoable, and deleting only ever goes to the Recycle Bin.

**Finding things**
- **Ctrl+K** finds cards, boards, files on your drives and every command by name.
- A fast local file index, with optional support for the *Everything* search engine on Windows.

**Presets and themes**
- A preset gallery of ready-made boards (video project, weekly plan, mood board and more). Save any board or
  selection as your own preset, with questions to fill in and optional folder structures to create on disk.
- Themes for the whole look: colours, backgrounds, fonts and card styles, with a built-in theme editor.
- Presets, themes and boards share as single files (`.mosaicpreset`, `.mosaictheme`, `.mosaicboard`).

**Everything else**
- Export a board as PNG, PDF or Markdown, or print it.
- Import from a Milanote export.
- Daily backups, per-board history and a workspace you can move to a synced folder.
- A **Claude connector** (MCP) so Claude Desktop or Claude Code can build and tidy boards live, with every change
  undoable and strict per-folder permissions.
- Portable: the Windows build keeps all its data in its own folder, so you can carry it on a USB stick.
- An Android app built from the same code, with English and German.

<table>
  <tr>
    <td><img src="docs/images/phase5-gallery.png" alt="The preset gallery"></td>
    <td><img src="docs/images/phase6-synthwave.png" alt="A board in the Synthwave theme"></td>
  </tr>
  <tr>
    <td><img src="docs/images/phase3-folder-open.png" alt="A folder card opened on a board"></td>
    <td><img src="docs/images/phase4-search-files.png" alt="Finding files with Ctrl+K"></td>
  </tr>
</table>

---

## Privacy

- **No account, no cloud, no telemetry, no auto-update.** Mosaic never phones home.
- Link previews are the only network use, and they can be switched off in Settings.
- On Windows, Mosaic writes only inside its own folder. The one exception is Claude Desktop's settings file, which
  it changes only when you click **Add Mosaic to Claude Desktop** (and it keeps a copy first).
- The Android app has no internet permission at all.
- **Copy diagnostic info** (Settings → Help) contains no card text and no personal file names, and nothing is sent
  anywhere: you decide where to paste it.

---

## Getting Mosaic

**[Download the latest version from the Releases page](../../releases/latest).** Pick the file for your device:

| You have | Download |
|---|---|
| Windows 10 or 11, and want it installed | **Mosaic Windows Installer** (`Mosaic-Windows-Installer-<version>.exe`) |
| Windows 10 or 11, no installing (e.g. on a USB stick) | **Mosaic Windows Portable** (`Mosaic-Windows-Portable-<version>.zip`) |
| Ubuntu, Debian, Mint or Pop!_OS | **Mosaic Linux for Ubuntu and Debian** (`Mosaic-Linux-Ubuntu-Debian-<version>.deb`) |
| Any other Linux | **Mosaic Linux AppImage** (`Mosaic-Linux-<version>.AppImage`) |
| An Android phone or tablet | **Mosaic Android App** (`Mosaic-Android-<version>.apk`) |

`SHA256SUMS.txt` on the same page lets you check that a download arrived complete. You can also
[build Mosaic yourself](#building-from-source).

### Windows 10 and 11

**Portable (no installing):**
1. Unzip **`Mosaic-Windows-Portable-<version>.zip`** wherever you like, for example `D:\Tools` or a USB stick.
   You get a `Mosaic` folder.
2. Double-click **`Mosaic.exe`** inside it.

**Installer:**
1. Double-click **`Mosaic-Windows-Installer-<version>.exe`**.
2. Choose a folder. By default it's `C:\Users\<you>\Mosaic`, but any folder you can save files in works.
3. Mosaic gets a Start menu entry and a desktop shortcut. Double-clicking `.mosaicpreset`, `.mosaicboard` and
   `.mosaictheme` files then opens them in Mosaic.

Mosaic isn't code-signed, so Windows may say "Windows protected your PC" the first time. Click
**More info → Run anyway**.

> Don't install Mosaic into `C:\Program Files`. Mosaic saves your boards next to `Mosaic.exe`, and Windows doesn't
> allow that there. If you try, Mosaic tells you so and asks you to pick another folder.

The first time Mosaic opens, a short **welcome** lets you pick a look, name your project folders, choose which
folders file search may look in, and add a sample board. Open it again any time: press **Ctrl+K** and type
"welcome".

### Linux

There are two files; use one:

- **`Mosaic-Linux-Ubuntu-Debian-<version>.deb`** for Ubuntu, Mint, Pop!_OS or Debian. Double-click it (or run
  `sudo apt install ./Mosaic-Linux-Ubuntu-Debian-<version>.deb`), then open Mosaic from the applications menu.
- **`Mosaic-Linux-<version>.AppImage`** for any other distribution (64-bit). Allow it to run (Properties → Permissions →
  "Allow executing", or `chmod +x`), then double-click it. If nothing happens, install FUSE (`libfuse2t64` on
  Ubuntu 24.04+, `libfuse2` on older ones).

On Linux your boards are in the **`Mosaic` folder in your home folder** (`~/Mosaic`). A few Windows extras aren't
there: preview pictures for videos, PDFs and documents, double-click to open shared Mosaic files (use Import
instead), OneDrive status and the Everything search.

### Android phone or tablet

Copy **`Mosaic-Android-<version>.apk`** to the phone (or download it on the phone) and tap it in the Files app. The first time, Android asks you to allow
installing apps from that source; allow it, then tap Install (and "Install anyway" if Play Protect asks). Android 8
or newer.

- Boards are kept **inside the app on the phone**, nowhere else.
- One finger moves the board, two fingers zoom, double-tap adds a note, press and hold opens a card's menu, and the
  phone's Back button goes back. The **"..."** button has everything else.
- **To move a board to or from a computer:** Share → "Save board as a file…", copy the `.mosaicboard` file over,
  then Share → "Open a shared board…" on the other side.
- **Uninstalling removes the phone's boards.** Now and then use Settings → "Save all boards as a file" and keep that
  file somewhere safe.
- **Language:** Settings → Appearance → Language: English or Deutsch. The desktop app is in English.
- Not on the phone: opening files that live on a computer, file search, link previews, the Claude connector, the
  tray and global shortcuts, PNG/PDF export, and creating a preset's folders (its cards and boards are added as
  usual).

---

## Where your data is

**On Windows everything lives inside the Mosaic folder**, next to `Mosaic.exe` (on Linux, in `~/Mosaic`):

| Folder | What's in it |
|---|---|
| `data\workspaces\` | your boards, pictures and the app's own trash |
| `data\settings.json` | your settings |
| `data\presets\`, `data\themes\` | presets and themes you made or added |
| `data\backups\` | daily backups and each board's history |
| `logs\` | log files, useful if something goes wrong |
| `electron-data\`, `temp\` | caches; safe to delete while Mosaic is closed |

Your own files (videos, `.blend` files and so on) are never copied or changed unless you ask. Removing a card from
a board never touches the file it points to.

**Uninstalling keeps your data.** The uninstaller removes the program but leaves `data\`, `logs\` and the caches,
so installing again later brings everything back. Updating works the same way: run a newer Windows Installer over
the old installation.

---

## Backing up, and moving to another PC

- **Daily backups happen by themselves.** Once a day Mosaic saves a zip of every board and picture and keeps the
  last 14 by default. **Settings → Backups** lists them. **Back up now** makes one straight away, and **Restore…**
  puts everything back as it was on that day. The boards as they were before are set aside, never deleted.
- **One board's history:** click the **clock icon** at the top to see that board's earlier versions (one every 10
  minutes) and restore one.
- **Deleted cards** go to the app's own **trash** (bin icon at the top) and can be put back for 30 days.
- **To move to another PC:** close Mosaic and copy the **whole Mosaic folder**. On the other PC, double-click
  `Mosaic.exe` in the copy. That's it.
- **To keep the same boards on several PCs:** go to **Settings → Workspace folder → Move…** and pick a Syncthing or
  OneDrive folder. Mosaic copies everything there, checks the copy and keeps the old folder (renamed). On the other
  PC, use **Use a workspace folder from another PC → Choose…** and pick the synced folder. Only have Mosaic open on
  one PC at a time.
- **Path roots** make file cards work on any PC. In **Settings → Path roots** you can name a folder, for example
  `PROJECTS` = `D:\Projects`. Cards then remember `{PROJECTS}\...`. If the folder is somewhere else on the other
  PC, Mosaic asks once where `PROJECTS` is, and every card works again.

---

## Sharing presets, themes and boards

- **Presets** (ready-made boards): open the **grid icon** at the top for the gallery. To make your own, right-click
  a board or a selection → **Save as preset…**. Each preset is one `.mosaicpreset` file; others add it with
  **Add a preset file…** (or by double-clicking it).
- **Themes** (the whole look): open the **palette icon** at the top. **Save a copy to share…** makes a
  `.mosaictheme` file; others use **Add a theme file…**.
- **Boards:** click the **share icon** at the top and choose **Share board…** to make a `.mosaicboard` file (it can
  include the files on the board too). Others use **Open a shared board…**. The same menu exports the board as a
  PNG picture, a PDF or Markdown, or prints it.

---

## Connecting Claude

Claude (in Claude Desktop or Claude Code) can build and tidy boards for you, live on screen, through Mosaic's
local [MCP](https://modelcontextprotocol.io) connector. It talks only to Mosaic on the same computer, never over the
internet.

1. In Mosaic, go to **Settings → Claude** and click **Add Mosaic to Claude Desktop**. Mosaic asks first and keeps a
   copy of Claude's settings.
2. Restart Claude Desktop.
3. Ask Claude something like *"make me a Mosaic board for my next video, with columns for ideas, script and shots"*.

What to know:
- **Undoing:** everything Claude does shows up live and can be undone, with **Ctrl+Z** or **Undo Claude's last
  change** in the **Claude activity** list (sparkle icon at the top).
- **Files:** Claude sees **no files** until you tick folders under **Settings → Claude → Folders Claude may look at**.
- **Making folders:** Claude can make folders on disk only if you turn that on, and Mosaic still asks each time.
- **Deleting:** Claude can never delete files.
- **Mosaic closed:** Claude starts it quietly in the tray (the icon by the clock).
- **Claude Code:** Settings → Claude → **Set up by hand…** shows a one-line command to paste into a terminal.
- **After moving Mosaic** to another folder or PC, click **Add Mosaic to Claude Desktop** once more.

---

## If something goes wrong

- **A card or board is gone:** look in the **trash** (bin icon), check the **board history** (clock icon), and as a
  last resort use **Settings → Backups → Restore…**.
- **A file card says "missing":** the file was moved or renamed outside Mosaic. Click **Find it**; Mosaic looks
  nearby for the same file and lets you pick it.
- **Mosaic won't start or acts strangely:** quit it (also from the tray icon by the clock) and start it again. If
  that doesn't help, it's safe to delete the `electron-data` and `temp` folders while Mosaic is closed. Your boards
  are in `data`.
- **Search finds old or no files:** Settings → Search → **Read everything again**. The index can always be rebuilt.
- **Claude can't reach Mosaic:** check that **Settings → Claude → Let Claude use Mosaic** is on, then restart Claude
  Desktop.
- **Reporting a problem:** use **Settings → Help → Copy diagnostic info** and paste it into a
  [new issue](../../issues/new/choose) with what you did.

---

## Building from source

You need [Node.js](https://nodejs.org) 22 or newer and Git. Mosaic is Electron + React + TypeScript, built with
electron-vite.

```bash
git clone https://github.com/VSN-Code/Mosaic.git
cd Mosaic
npm install
npm run dev        # runs the app with live reload
```

| Command | What it does |
|---|---|
| `npm run dev` | runs the app with live reload |
| `npm run check` | type checks, lint and unit tests |
| `npm run test:e2e` | end-to-end tests (builds first; opens test windows) |
| `npm run dist` | builds `release\Mosaic-portable\` and `release\Mosaic-Setup.exe` (Windows) |
| `npm run verify:release` | checks both Windows builds from start to finish |
| `npm run dist:linux` | builds `release/linux/` (AppImage and .deb), on Linux or in WSL |
| `npm run verify:linux` | installs and checks the Linux builds |
| `npm run dist:android` | builds `release/android/Mosaic-<version>.apk` (needs the Android SDK and a JDK 17+) |
| `npm run verify:android` | installs and checks the phone app on an emulator or USB phone |

On Windows you can also double-click **`Start Mosaic.cmd`**: it installs what's needed, builds and starts the app.

More detail, including how the code is organised and how the Android build works, is in
**[docs/DEVELOPMENT.md](docs/DEVELOPMENT.md)**.

---

## Contributing

Bug reports, ideas and pull requests are welcome. Please read **[CONTRIBUTING.md](CONTRIBUTING.md)** first. It
covers the few hard rules Mosaic keeps (local-only, never destroy user files, permissive-licence dependencies only).
Security problems: see **[SECURITY.md](SECURITY.md)**. Everyone taking part is expected to follow the
**[Code of Conduct](CODE_OF_CONDUCT.md)**.

## Licence

Mosaic is released under the **[MIT Licence](LICENSE)**. The bundled fonts and libraries keep their own licences
(all MIT, Apache 2.0, BSD or the SIL Open Font Licence).
