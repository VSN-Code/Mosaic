/**
 * The tools the Claude connector offers: names, descriptions and input
 * checks. Shared by the app (which checks every call again before doing anything) and the MCP
 * connector (which lists them to Claude).
 *
 * `runs`: 'main' tools only read (boards, search, files, presets) and run in the main process;
 * 'window' tools change boards and run in the window, through the same undo history as the user's
 * own edits, so changes appear live and Ctrl+Z works.
 * `needs`: the permission (Settings → Claude) a tool needs.
 */
import { z } from 'zod';
import { CARD_COLORS } from './model';

export const CLAUDE_API_VERSION = 1;
/** Text read limit per call. */
export const READ_TEXT_LIMIT = 200 * 1024;

export type ToolNeed = 'boards' | 'files' | 'disk' | 'none';

const id = z.string().min(1).max(100).regex(/^[A-Za-z0-9_-]+$/, 'Not a Mosaic id');
const due = z.string().regex(/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/, 'Use YYYY-MM-DD or YYYY-MM-DDTHH:MM');
const color = z.enum(CARD_COLORS);
const path = z.string().min(3).max(4000);
const position = z.object({ x: z.number().min(-1e6).max(1e6), y: z.number().min(-1e6).max(1e6) });

const todoItem = z.union([
  z.string().min(1).max(2000),
  z.object({ text: z.string().min(1).max(2000), done: z.boolean().optional(), due: due.optional() })
]);

export const cardSpec = z.object({
  type: z.enum(['note', 'heading', 'todo', 'link', 'file', 'folder', 'swatch', 'table', 'document'])
    .describe('Card type. note = text (Markdown allowed), heading = big title, todo = checklist, link = web page, file/folder = a file or folder on disk (needs file access), swatch = colour, table, document = long text.'),
  text: z.string().max(100_000).optional().describe('Text: Markdown for note and document, plain for heading.'),
  title: z.string().max(500).optional().describe('Title of a todo list, link, document or swatch.'),
  items: z.array(todoItem).max(500).optional().describe('Todo items: text, or {text, done, due}.'),
  url: z.string().max(4000).optional().describe('Web address of a link card.'),
  path: path.optional().describe('Full Windows path of a file or folder card, or a path-root alias like {PROJECTS}\\Videos.'),
  hex: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional().describe('Colour of a swatch, e.g. #ff8800.'),
  rows: z.array(z.array(z.string().max(2000)).max(30)).max(500).optional().describe('Table rows (the first row is the header).'),
  color: color.optional().describe('Card colour.'),
  due: due.optional().describe('Due date of the card: YYYY-MM-DD or YYYY-MM-DDTHH:MM (local time).')
});
export type CardSpec = z.infer<typeof cardSpec>;

export const columnSpec = z.object({
  title: z.string().max(500),
  status: z.enum(['todo', 'doing', 'done']).optional().describe('Makes it a kanban column; boards then show their progress.'),
  color: color.optional(),
  cards: z.array(cardSpec).max(300).default([])
});
export type ColumnSpec = z.infer<typeof columnSpec>;

export const boardStructure = z.object({
  cards: z.array(cardSpec).max(300).default([]).describe('Loose cards, laid out in tidy rows at the top.'),
  columns: z.array(columnSpec).max(50).default([]).describe('Columns side by side below the loose cards.')
});
export type BoardStructure = z.infer<typeof boardStructure>;

const target = z.enum(['canvas', 'column', 'unsorted']).default('canvas')
  .describe('Where the cards go: on the board (canvas), into a column, or into the Unsorted panel.');
const columnRef = z.string().min(1).max(500).optional().describe('With target "column": the column\'s id or title.');

const cardChanges = z.object({
  text: z.string().max(100_000).optional().describe('New text (Markdown for notes and documents).'),
  title: z.string().max(500).optional(),
  url: z.string().max(4000).optional(),
  color: color.nullable().optional().describe('Card colour, or null for none.'),
  due: due.nullable().optional().describe('Due date, or null to remove it.'),
  done: z.boolean().optional().describe('Marks the card\'s due date done.'),
  status: z.enum(['todo', 'doing', 'done']).nullable().optional().describe('Column status (columns only).'),
  hex: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  x: z.number().min(-1e6).max(1e6).optional(),
  y: z.number().min(-1e6).max(1e6).optional(),
  w: z.number().min(40).max(4000).optional()
}).refine((c) => Object.keys(c).length > 0, 'Nothing to change');

export interface ToolDef<S extends z.ZodType = z.ZodType> {
  name: string;
  title: string;
  description: string;
  input: S;
  runs: 'main' | 'window';
  needs: ToolNeed;
  /** Changes something (shown in the activity log). */
  changes: boolean;
}

const tool = <S extends z.ZodType>(d: ToolDef<S>): ToolDef<S> => d;

export const CLAUDE_TOOLS = [
  // ------------------------------------------------------------ boards (reading)
  tool({
    name: 'list_workspaces', title: 'List workspaces', runs: 'main', needs: 'boards', changes: false,
    description: 'Lists Mosaic workspaces (folders of boards). Only the open one can be used.',
    input: z.object({})
  }),
  tool({
    name: 'list_boards', title: 'List boards', runs: 'main', needs: 'boards', changes: false,
    description: 'Lists boards with their ids, titles and parent board. Give `parent` to list only the boards directly inside it. The home board has parentId null.',
    input: z.object({ parent: id.optional() })
  }),
  tool({
    name: 'get_board', title: 'Read a board', runs: 'main', needs: 'boards', changes: false,
    description: 'Returns a board with all its cards as compact JSON: id, type, text, position, columns with their cards, the Unsorted panel and lines. `depth` 2 or 3 also includes the boards inside it.',
    input: z.object({ id, depth: z.number().int().min(1).max(3).default(1) })
  }),
  tool({
    name: 'board_to_markdown', title: 'Board as Markdown', runs: 'main', needs: 'boards', changes: false,
    description: 'Returns a board as Markdown text (reading order, columns as sections, todos as checkboxes).',
    input: z.object({ id })
  }),
  tool({
    name: 'search', title: 'Search', runs: 'main', needs: 'boards', changes: false,
    description: 'Searches card text and board titles on every board, and/or file names in the folders Mosaic indexes (only inside the folders Claude may read).',
    input: z.object({
      query: z.string().min(1).max(500),
      scope: z.enum(['boards', 'files', 'all']).default('all'),
      filters: z.object({
        type: z.enum(['video', 'audio', 'image', 'blend', 'model3d', 'pdf', 'doc', 'sheet', 'slides', 'code', 'archive', 'exe', 'font', 'project', 'mod', 'text', 'folder', 'any']).optional(),
        ext: z.string().regex(/^[a-z0-9]{1,12}$/).optional(),
        limit: z.number().int().min(1).max(200).optional()
      }).default({})
    })
  }),
  // ------------------------------------------------------------ boards (building)
  tool({
    name: 'open_board', title: 'Show a board', runs: 'window', needs: 'boards', changes: false,
    description: 'Opens a board in Mosaic\'s window so the user sees it.',
    input: z.object({ id })
  }),
  tool({
    name: 'create_board', title: 'Create a board', runs: 'window', needs: 'boards', changes: true,
    description: 'Creates a new board inside `parent` (default: the board open in Mosaic) and fills it in one go: loose cards in tidy rows and columns with their cards. A card for the new board is added to the parent. Opens it unless `open` is false.',
    input: z.object({
      title: z.string().min(1).max(200),
      parent: id.optional(),
      structure: boardStructure.optional(),
      open: z.boolean().default(true)
    })
  }),
  tool({
    name: 'add_cards', title: 'Add cards', runs: 'window', needs: 'boards', changes: true,
    description: 'Adds cards to a board: on the canvas (at `position`, or in a free spot), into a column, or into the Unsorted panel. Returns the new card ids.',
    input: z.object({ boardId: id, cards: z.array(cardSpec).min(1).max(200), target, column: columnRef, position: position.optional() })
  }),
  tool({
    name: 'update_card', title: 'Change a card', runs: 'window', needs: 'boards', changes: true,
    description: 'Changes a card: text, title, colour, due date, column status, position or width. `boardId` is optional (the card is looked up).',
    input: z.object({ id, boardId: id.optional(), changes: cardChanges })
  }),
  tool({
    name: 'move_cards', title: 'Move cards', runs: 'window', needs: 'boards', changes: true,
    description: 'Moves cards of one board onto the canvas (at `position`), into a column, or into the Unsorted panel.',
    input: z.object({ ids: z.array(id).min(1).max(200), boardId: id.optional(), target, column: columnRef, position: position.optional() })
  }),
  tool({
    name: 'add_todo', title: 'Add a todo list', runs: 'window', needs: 'boards', changes: true,
    description: 'Adds a todo list card to a board (or into one of its columns).',
    input: z.object({ boardId: id, items: z.array(todoItem).min(1).max(500), title: z.string().max(500).optional(), column: columnRef })
  }),
  tool({
    name: 'set_todo_done', title: 'Tick a todo item', runs: 'window', needs: 'boards', changes: true,
    description: 'Ticks or unticks one item of a todo list card. `item` is its position (0 = first) or its text.',
    input: z.object({ id, item: z.union([z.number().int().min(0), z.string().min(1).max(2000)]), done: z.boolean(), boardId: id.optional() })
  }),
  tool({
    name: 'add_link', title: 'Add a link', runs: 'window', needs: 'boards', changes: true,
    description: 'Adds a link card for a web address (Mosaic fetches its title and picture if link previews are on).',
    input: z.object({ boardId: id, url: z.string().min(4).max(4000), target, column: columnRef, position: position.optional() })
  }),
  tool({
    name: 'add_line', title: 'Connect two cards', runs: 'window', needs: 'boards', changes: true,
    description: 'Draws an arrow from one card to another on the same board, with an optional label.',
    input: z.object({ from: id, to: id, label: z.string().max(200).optional(), boardId: id.optional() })
  }),
  // ------------------------------------------------------------ files
  tool({
    name: 'add_file_cards', title: 'Add file cards', runs: 'window', needs: 'files', changes: true,
    description: 'Adds cards for files and folders on disk (only inside the folders Claude may read). Pictures become file cards that point at the original.',
    input: z.object({ boardId: id, paths: z.array(path).min(1).max(200), target, column: columnRef, position: position.optional() })
  }),
  tool({
    name: 'set_cover', title: 'Set a cover', runs: 'window', needs: 'files', changes: true,
    description: 'Uses a picture file as the cover of a file, folder or board card.',
    input: z.object({ elementId: id, imagePath: path, boardId: id.optional() })
  }),
  tool({
    name: 'get_file_info', title: 'File details', runs: 'main', needs: 'files', changes: false,
    description: 'Size, dates and type of a file or folder (only inside the folders Claude may read).',
    input: z.object({ path })
  }),
  tool({
    name: 'list_folder', title: 'List a folder', runs: 'main', needs: 'files', changes: false,
    description: 'Lists what is in a folder (only inside the folders Claude may read). Online-only OneDrive files are listed but never downloaded.',
    input: z.object({ path, limit: z.number().int().min(1).max(1000).default(200) })
  }),
  tool({
    name: 'read_text_file', title: 'Read a text file', runs: 'main', needs: 'files', changes: false,
    description: `Reads a text file (at most ${READ_TEXT_LIMIT / 1024} KB per call; only inside the folders Claude may read; never online-only files).`,
    input: z.object({ path, offset: z.number().int().min(0).default(0).describe('Byte to start at, to read a long file in parts.') })
  }),
  // ------------------------------------------------------------ presets
  tool({
    name: 'list_presets', title: 'List presets', runs: 'main', needs: 'boards', changes: false,
    description: 'Lists presets (ready-made board structures) with their ids, names and the variables they ask for.',
    input: z.object({})
  }),
  tool({
    name: 'apply_preset', title: 'Use a preset', runs: 'window', needs: 'boards', changes: true,
    description: 'Adds a preset to a board (by preset id or name), filling in its variables. `mode` "board" adds it as a new board inside, "cards" adds its cards directly. `scaffoldFolders` also creates its folders on disk, which needs the "create folders" permission and the user\'s confirmation in Mosaic.',
    input: z.object({
      name: z.string().min(1).max(200),
      boardId: id,
      variables: z.record(z.string().max(100), z.string().max(1000)).default({}),
      mode: z.enum(['cards', 'board']).optional(),
      scaffoldFolders: z.boolean().default(false)
    })
  }),
  tool({
    name: 'save_board_as_preset', title: 'Save as preset', runs: 'window', needs: 'boards', changes: true,
    description: 'Saves a whole board as a new preset the user can reuse.',
    input: z.object({ boardId: id, name: z.string().min(1).max(120), description: z.string().max(1000).optional() })
  }),
  tool({
    name: 'undo_last_claude_action', title: 'Undo Claude\'s last change', runs: 'window', needs: 'boards', changes: false,
    description: 'Takes back the most recent change Claude made in Mosaic (that hasn\'t been undone yet).',
    input: z.object({})
  })
] as const;

export type ClaudeToolName = (typeof CLAUDE_TOOLS)[number]['name'];
export const toolByName = (name: string): ToolDef | undefined => (CLAUDE_TOOLS as readonly ToolDef[]).find((t) => t.name === name);

/** Result of a change made in the window. */
export interface WindowToolResult {
  message: string;
  boardId?: string;
  boardTitle?: string;
  /** Ids of cards (or boards) made. */
  created?: string[];
  /** The change went into undo history under this call's tag. */
  undoable?: boolean;
  [key: string]: unknown;
}

/** One line of Settings → Claude → Activity. */
export interface ClaudeActivity {
  id: string;
  at: string;
  tool: string;
  title: string;
  message: string;
  status: 'done' | 'failed' | 'refused';
  boardId: string | null;
  boardTitle: string | null;
  undoable: boolean;
  undone: boolean;
}

export interface ClaudeStatus {
  running: boolean;
  port: number | null;
  /** Folder whose data/runtime/api.json the connector reads. */
  home: string;
  trustSession: boolean;
  lastCallAt: string | null;
  error: string | null;
}

/** What "Add Mosaic to Claude Desktop" did to each config file. */
export interface DesktopConfigResult {
  files: { path: string; backup: string | null; created: boolean; replaced: boolean; error?: string }[];
  notFound: boolean;
  cancelled: boolean;
}

export interface ConnectorSetup {
  /** The command Claude Desktop runs. */
  command: string;
  args: string[];
  env: Record<string, string>;
  /** Snippet for claude_desktop_config.json. */
  desktopJson: string;
  /** Command line for Claude Code. */
  claudeCode: string;
  /** The connector file exists (it's built). */
  ready: boolean;
}
