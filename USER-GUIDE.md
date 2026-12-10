# Mosaic user guide

Every tool and shortcut in Mosaic. To start Mosaic, keep it backed up and connect Claude, see the
[README](README.md).

**Two shortcuts to remember:**
- **Ctrl+K** finds anything: cards, boards, files, and every action by name.
- **?** shows all keyboard shortcuts.

---

## 1. The board

![Editing a note](docs/images/02-editing-note.png)

- **The screen:**
  - **Left:** the tools.
  - **Top:** where you are (Home / …), search, and the buttons for presets, export, themes, undo/redo, zoom,
    Unsorted, Claude, due dates, history, trash, settings and help.
  - **Right:** the **Unsorted** tray, a parking spot for cards you haven't placed yet. **U** shows or hides it.
- **Adding cards:** double-click empty space for a note. You can also drag a tool from the left onto the board, or
  click a tool and it lands in the middle.
- **Moving around:**
  - **Pan:** scroll, Space+drag, or drag with the middle mouse button.
  - **Zoom:** Ctrl+scroll or pinch.
  - **Ctrl+0** zooms to 100%; **Ctrl+1** fits everything on screen.
- **Selecting:**
  - Click a card.
  - Shift- or Ctrl-click to add more.
  - Drag a box over empty space to take several at once.
- **Moving and resizing:** drag to move; drag a card's edge to resize. Arrow keys nudge (Shift for bigger steps).
  **G** switches snapping to the grid on or off.
- **Undo** everything with **Ctrl+Z**, **redo** with **Ctrl+Y**. Mosaic saves by itself ("Saved ✓" at the top).
- **Right-click** a card for its menu: colour, labels, lock, front/back, align, due date, cover, save as preset and
  more. **Right-click the board** for board options.
- **Boards inside boards:**
  - The **Board** tool makes a board card; double-click it to go in.
  - **Alt+←** / **Alt+→** go back and forward.
  - The names at the top take you up.

![A board inside a board](docs/images/05-nested-board.png)

## 2. Cards

![Cards](docs/images/phase2-cards.png)

| Tool | Key | What it is |
|---|---|---|
| **Note** | N | Rich text. Supports headings, bold/italic/underline/strike, lists, checklists, links, highlight, colour and alignment. Markdown typing works: `# `, `- `, `[] `, `**bold**`. |
| **Column** | C | Holds cards in a list. Drag cards in, out and up and down. Collapsing a column shows its count. |
| **Board** | B | A board inside this one. |
| **To-do** | T | A checklist with a progress bar. Each item can have a due date. |
| **Heading** | H | A big title for a part of the board. |
| **Image** | I | Paste, drop or pick a picture. Crop it from its menu. |
| **Link** | K | A web link with its title and picture. Previews can be switched off in Settings. |
| **File / Folder** | | Your real files and folders (see section 3). |
| **Line** | L | A line or arrow. It sticks to the cards it connects and can have a label, dashes, curves and arrowheads. |
| **Table** | | Tab and Enter move between cells. Add or remove rows and columns, and choose a header row. |
| **Sketch** | D | Draw with a pen or highlighter, or erase. 8 colours, 3 sizes. |
| **Document** | | A long text that opens full screen. |
| **Colour** | | A colour swatch. Click it to copy HEX or RGB. |
| **Comment** | | A note pinned to a card. It can be resolved. |
| **Frame** | F | A box around cards. Moving the frame moves its contents. |

![Lines and frames](docs/images/phase2-lines.png)

**Tidying up:**
- **Align** and **space out** selected cards from the right-click menu.
- Give cards **colours** and **labels**, then show only one label from the board menu.
- **Lock** cards so they don't move by accident (**Ctrl+L**).

## 3. Your files and folders

![File and folder cards](docs/images/phase3-cards.png)

- **Adding files and folders:**
  - Drag them from Explorer.
  - Copy them in Explorer and press **Ctrl+V** on the board.
  - Paste a path.
  - Use the **File** / **Folder** tools.

  Pictures become picture cards; hold **Alt** while dropping to keep them as file cards. Shortcuts (.lnk) add the
  real file.
- **File cards show real previews:**
  - Blender files show their preview picture.
  - Videos show a frame, and music shows a waveform.
  - Everything else gets a cover in its type's colour.
  - **Rest the mouse** on a card to play a video or song, or to read the first lines of a text file.
- **Opening:** **double-click** opens the file in its usual program. Right-click it for **Open with…**, **Show in
  Explorer**, **Copy path**, **Rename**, **Details**, covers and more.
- **Folder cards:**
  - They show the number of items, the size and a fan of pictures from inside.
  - They update by themselves when files change.
  - **Open them up** to see the contents right on the board.
  - A **smart folder** shows only matching files, for example `*.blend`, newest first.

![A folder opened on the board](docs/images/phase3-folder-open.png)

- **Changing real files is always safe.** This covers renaming, making a folder, and dropping a file card onto a
  folder card (move or copy).
  - Mosaic always shows the exact paths and asks first.
  - Nothing is overwritten, and nothing is deleted for good.
  - **Undo** works from the message that appears, or from **Settings → Changes Mosaic made to your files**.
- **Missing file?** If a file was moved or renamed outside Mosaic, the card says so and offers **Find it**.
- **Covers:** give any file, folder or board card your own picture (from a file, the clipboard, or a picture on the
  board).
- **Path roots** (Settings): name your main folders, such as `CREATIVE`, so file cards work on other PCs too.

## 4. Search

![Finding files](docs/images/phase4-search-files.png)

- **Ctrl+K** searches everything.
- **Narrowing it down:**
  - **Ctrl+F**: boards and cards only.
  - **Ctrl+P**: files only.
  - **Ctrl+Shift+P**: actions only.
- **Moving through results:**
  - The arrow keys move between results; Enter opens one.
  - A found card opens its board and glows.
- **Finding files on your drives:**
  1. First add folders or drives in **Settings → Search → Add a folder or drive…**. Mosaic then keeps an up-to-date
     list of the names quietly in the background.
  2. In the results:
     - **Enter** opens a file.
     - **Ctrl+Enter** shows it in Explorer.
     - **Alt+Enter** puts it on the board. You can also drag it onto the board.
  3. Filter by type, extension, size, date or folder.
- **Optional extras** (Settings → Search):
  - Search inside small text files.
  - Use **Everything** (from voidtools) if it's installed.

## 5. Presets

![The preset gallery](docs/images/phase5-gallery.png)

- **Opening presets:** use the **grid icon** at the top, or right-click the board → **Add a preset here…**. Click a
  preset or drag it onto the board.
- **Built in:** YouTube video project, Weekly plan, Mood board, Blender asset project, Mod project and Simple kanban.
- **The YouTube video project** asks for a name and episode number, then builds the whole board. It can also create
  the project folders on your drive: you see the list first, Windows asks again, and **Undo** removes them to the
  Recycle Bin.
- **Making your own:** select cards → right-click → **Save as preset…**, or right-click the board → **Save board as
  preset…**.
  - Write `{{project_name}}`, `{{date}}`, `{{number}}` or `{{any_word}}` in cards, and Mosaic asks for them each
    time you use the preset.
  - Presets are single `.mosaicpreset` files you can share.

## 6. Exporting and sharing

The **share icon** at the top:
- **Export:**
  - a **PNG** picture;
  - a **PDF**;
  - **Markdown** text, with the pictures in a folder;
  - or **Print**.
- **Share board…** makes one `.mosaicboard` file. You can include the files from the board; the size is shown
  first. **Open a shared board…** adds one as a new board.

## 7. Themes

![Themes](docs/images/phase6-gallery-dark.png)

- **Opening themes:** use the **palette icon**, or press **Ctrl+K** and type "theme". Click a theme and the whole
  app changes.
- **11 built-in themes:**
  - dark ones;
  - light ones;
  - two high-contrast ones;
  - bold ones (Synthwave, Blueprint, Sunset).
- **What you can change:**
  - every colour;
  - the board background (a colour, a gradient, or a picture with blur, darken and tint, plus dots, a grid or
    lines);
  - card corners, shadows, borders and see-through glass;
  - the fonts and their size;
  - the card colours and the cover colour for each file type.
- **Your own copy:** editing a built-in theme saves your own copy. A warning appears if text gets hard to read.
- **Light and dark:** **Follow Windows light/dark** switches between two themes by itself.
- **One board's own look:** right-click the board → **Board background…**.
- **Sharing themes:** **Save a copy to share…** makes a `.mosaictheme` file; **Add a theme file…** adds one.

![Synthwave](docs/images/phase6-synthwave.png)

## 8. Everyday extras

![Quick capture](docs/images/phase7-quick-capture.png)

- **Quick capture**, **Ctrl+Alt+Space** in any program:
  1. Type a note, or paste a link, pictures or files.
  2. Pick a board.
  3. Press **Ctrl+Enter**. It lands in that board's Unsorted tray.
- **Screenshot to board**, **Ctrl+Alt+S** anywhere: drag a box over the screen. Both shortcuts can be changed in
  **Settings → Desktop**.
- **Tray:** the Mosaic icon by the clock. With **Keep Mosaic running in the notification area** on (Settings → Desktop),
  closing the window keeps Mosaic (and its shortcuts) running.
- **Due dates and reminders:**
  1. Right-click a card (or a to-do item) → **Due date…**. Windows shows a reminder when it's due.
  2. The **bell** counts what's due and opens **Due soon**, a list across all boards.

![Due soon](docs/images/phase7-due-soon.png)

- **Kanban:**
  1. Right-click a column → **Status** (To do / Doing / Done).
  2. Board cards then show a progress bar.
  3. **Projects overview…** (board menu) lists every board's progress.
- **Links between cards:**
  - Type **[[** in a note and pick a board or card to link to.
  - A card shows **Linked from N** in its menu when other cards link to it.
- **Import from Milanote:**
  1. Right-click the board → **Import from Milanote…**.
  2. Pick Milanote's Markdown export (.zip), or paste the board text from Claude's Milanote connector.
  3. You see what was found before anything is added.
- **Focus mode:** **F11** shows only the board.
- **Keyboard only:**
  - **Tab** / **Shift+Tab** step through cards.
  - The **Menu key** (or Shift+F10) opens a card's menu; use the arrow keys to move through it.
  - Screen readers hear each card.
- **Interface size:** Settings → Desktop.

![Backups](docs/images/phase7-backups.png)

## 9. Claude

![Claude settings](docs/images/phase8-settings.png)

- **Connecting:** go to **Settings → Claude → Add Mosaic to Claude Desktop**, then restart Claude Desktop. Ask Claude
  to make or change boards, and watch it happen live.
- **What Claude can do:**
  - list, read and search boards;
  - make boards with columns and cards in one go;
  - add and change cards, tick to-dos and draw lines;
  - use and save presets.
- **What Claude can't do:**
  - see files, until you tick folders under **Folders Claude may look at**;
  - make folders on disk, unless you allow it (and Mosaic still asks each time);
  - delete files, ever.
- **Undoing Claude's work:**
  - **Ctrl+Z** undoes Claude's changes like your own.
  - The **sparkle icon** opens **Claude activity**: every change marked "by Claude", anything that wasn't allowed,
    and **Undo Claude's last change**, which works even when the change was on another board.

![Claude activity](docs/images/phase8-activity.png)

## 10. Settings at a glance (Ctrl+,)

| Section | What's there |
|---|---|
| Search | folders and drives to search, skipped folders, text search, Everything |
| Appearance | theme list, follow Windows light/dark |
| Path roots | names for your main folders |
| Files and folders | shortcut handling, hover previews, folder double-click, the log of file changes |
| Presets and sharing | your name, and opening Mosaic files with a double-click |
| Desktop | tray, global shortcuts, interface size |
| Due dates and reminders | due-date notifications |
| Backups | daily backups, how many to keep, back up now, restore |
| Workspace folder | where the boards are, moving them (e.g. into a sync folder), using a folder from another PC |
| Claude | permissions, activity, connecting Claude Desktop |
| Web and storage | link previews, how long the trash keeps cards |
| Help | copy diagnostic info, open logs (Ctrl+K → "welcome" shows the welcome again) |

![Workspace folder](docs/images/phase9-workspace-moved.png)

## 11. All keyboard shortcuts

| Keys | What they do |
|---|---|
| Double-click empty space | New note |
| N / C / B | New note / column / board |
| T / H / I / K | New to-do / heading / image / link |
| L / D / F | New line / sketch / frame |
| Enter | Edit the selected card |
| Esc | Stop editing / clear selection |
| Ctrl+Z / Ctrl+Y | Undo / Redo |
| Ctrl+C / Ctrl+X / Ctrl+V | Copy / Cut / Paste (also between boards, and files from Explorer) |
| Ctrl+D | Duplicate |
| Delete | Move to the trash |
| Ctrl+A | Select everything |
| Ctrl+L | Lock / unlock |
| Ctrl+] / Ctrl+[ | Bring to front / Send to back |
| Arrow keys (+Shift) | Nudge |
| Space+drag, middle-drag, scroll | Pan |
| Ctrl+scroll, pinch | Zoom |
| Ctrl+= / Ctrl+− | Zoom in / out |
| Ctrl+0 / Ctrl+1 | Zoom 100% / Zoom to fit |
| Alt+← / Alt+→ | Back / Forward between boards |
| U | Show / hide Unsorted |
| G | Snap to grid on / off |
| Ctrl+K | Search everything |
| Ctrl+F / Ctrl+P / Ctrl+Shift+P | Search cards and boards / files / actions |
| Ctrl+, | Settings |
| [[ (in a note) | Link to a board or card |
| Tab / Shift+Tab | Step through cards |
| Menu key / Shift+F10 | The selected card's menu |
| F11 | Focus mode |
| Ctrl+Alt+Space (anywhere) | Quick capture |
| Ctrl+Alt+S (anywhere) | Screenshot to board |
| ? | Show the shortcuts |
