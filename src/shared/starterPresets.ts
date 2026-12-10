/**
 * Built-in starter presets. They are ordinary presets — built here in code so they
 * always match the current card format — and can be exported like any other.
 */
import { makeElement } from './boardOps';
import type { Board, BoardElement, ElementType } from './model';
import { PRESET_SCHEMA_VERSION, type PresetContent, type PresetManifest, type PresetVariable, type ScaffoldEntry } from './presets';

export interface StarterPreset {
  manifest: PresetManifest;
  content: PresetContent;
}

let seq = 0;
const sid = (prefix: string) => `${prefix}-${(++seq).toString(36)}`;

/** Collects cards for one preset with predictable ids and stacking. */
class Cards {
  readonly list: BoardElement[] = [];
  private readonly board = { elements: {} } as unknown as Board;
  constructor(private readonly prefix: string) {}

  add(type: ElementType, content: Record<string, unknown>, at: { x: number; y: number }, opts: { w?: number; h?: number | null; color?: string } = {}): BoardElement {
    const e = makeElement(this.board, {
      type,
      id: sid(this.prefix),
      content,
      location: { x: at.x, y: at.y },
      size: { ...(opts.w !== undefined ? { w: opts.w } : {}), ...(opts.h !== undefined ? { h: opts.h } : {}) },
      style: opts.color ? { color: opts.color } : {}
    });
    this.board.elements[e.id] = e;
    this.list.push(e);
    return e;
  }

  column(title: string, x: number, y: number, color?: string): BoardElement {
    return this.add('column', { title, collapsed: false }, { x, y }, { color });
  }

  /** Adds a card inside a column, after the ones already there. */
  into(col: BoardElement, type: ElementType, content: Record<string, unknown>, opts: { color?: string } = {}): BoardElement {
    const index = this.list.filter((e) => e.location.parentId === col.id).length;
    const e = this.add(type, content, { x: 0, y: 0 }, opts);
    e.location = { parentId: col.id, section: 'column', x: 0, y: 0, index };
    return e;
  }
}

const note = (html: string) => ({ html });
const p = (...lines: string[]) => lines.map((l) => `<p>${l}</p>`).join('');
const todo = (title: string, items: string[]) => ({
  title,
  items: items.map((text, i) => ({ id: `t${i + 1}`, text, done: false, due: null }))
});
const heading = (text: string) => ({ text });
const swatch = (color: string, name: string) => ({ color, name });

function manifest(id: string, name: string, description: string, variables: PresetVariable[], tags: string[], insertAs: 'cards' | 'board'): PresetManifest {
  return {
    format: 'mosaic-preset', schemaVersion: PRESET_SCHEMA_VERSION, id: `builtin-${id}`, name, description,
    author: 'Mosaic', version: '1', createdAt: '2026-12-08T00:00:00.000Z', preview: null, variables, tags, insertAs
  };
}

const PROJECT: PresetVariable = { key: 'project_name', label: 'Project name', default: '' };
const DATE: PresetVariable = { key: 'date', label: 'Date', default: '' };

function youtube(): StarterPreset {
  const c = new Cards('yt');
  const COL = 320;
  c.add('heading', heading('Video {{number}} – {{project_name}}'), { x: 0, y: 0 }, { w: 640 });
  const video = c.column('The video', 0, 80, 'red');
  c.into(video, 'note', note(p(
    '<strong>Working title:</strong> {{project_name}}',
    '<strong>Episode:</strong> {{number}}',
    '<strong>Started:</strong> {{date}}',
    '<strong>One-line pitch:</strong> ',
    '<strong>Who it’s for:</strong> '
  )));
  c.into(video, 'folder', {
    alias: '{VIDEOS}\\Video {{number}} - {{project_name}}', path: '', name: 'Video {{number}} - {{project_name}}',
    expanded: false, view: 'grid', filter: null, cover: null
  });
  const beats = c.column('Script beats', COL, 80, 'orange');
  for (const [t, hint] of [
    ['Hook', 'The first 30 seconds: why keep watching?'],
    ['Setup', 'What do people need to know first?'],
    ['Beat 1', ''],
    ['Beat 2', ''],
    ['Beat 3', ''],
    ['Payoff', 'The answer, the reveal, the result.'],
    ['Ending', 'Call to action and what to watch next.']
  ] as const) {
    c.into(beats, 'note', note(p(`<strong>${t}</strong>`, hint)));
  }
  const numbers = c.column('Key numbers', COL * 2, 80, 'yellow');
  c.into(numbers, 'table', {
    rows: [
      [{ t: 'Number', b: true }, { t: 'What it shows', b: true }, { t: 'Source', b: true }],
      [{ t: '' }, { t: '' }, { t: '' }],
      [{ t: '' }, { t: '' }, { t: '' }],
      [{ t: '' }, { t: '' }, { t: '' }]
    ],
    colWidths: [1.3, 2, 1.3],
    header: true
  });
  const packaging = c.column('Packaging', COL * 3, 80, 'green');
  c.into(packaging, 'todo', todo('Title ideas', ['', '', '']));
  c.into(packaging, 'note', note(p('<strong>Thumbnail ideas</strong>', 'Text on it:', 'Main picture:', 'Colours:')));
  c.into(packaging, 'todo', todo('Upload details', ['Description', 'Chapters', 'Tags', 'End screen', 'Pinned comment']));
  const footage = c.column('Footage to-do', COL * 4, 80, 'teal');
  c.into(footage, 'todo', todo('Footage', ['Talking head (A-roll)', 'B-roll list', 'Screen recordings', 'Archive / stock clips', 'Sound effects & music']));
  const graphics = c.column('Graphics to-do', COL * 5, 80, 'blue');
  c.into(graphics, 'todo', todo('Graphics', ['Title card', 'Lower thirds', 'Maps / charts', 'Number call-outs', 'End screen']));
  const before = c.column('Before recording', COL * 6, 80, 'purple');
  c.into(before, 'todo', todo('Checklist', [
    'Read the script out loud once',
    'Mic check and levels',
    'Camera settings and white balance',
    'Batteries charged, cards empty',
    'Lights on, window light checked',
    'Phone silent, notifications off'
  ]));
  const scaffold: ScaffoldEntry[] = [
    { path: '{VIDEOS}\\Video {{number}} - {{project_name}}', kind: 'folder' },
    { path: '{VIDEOS}\\Video {{number}} - {{project_name}}\\assets', kind: 'folder' },
    {
      path: '{VIDEOS}\\Video {{number}} - {{project_name}}\\script.md',
      kind: 'file',
      content: '# Video {{number}} – {{project_name}}\n\nStarted {{date}}\n\n## Hook\n\n## Setup\n\n## Beats\n\n## Payoff\n\n## Ending\n'
    }
  ];
  return {
    manifest: manifest(
      'youtube-video',
      'YouTube video project',
      'Everything for one video: script beats, key numbers, packaging, footage and graphics to-dos and a pre-recording checklist. Can also create a folder for the video, with an assets folder and a script, in your videos folder.',
      [PROJECT, { key: 'number', label: 'Episode number', default: '' }, DATE],
      ['video', 'youtube'],
      'board'
    ),
    content: { title: 'Video {{number}} – {{project_name}}', elements: c.list, boards: [], scaffold }
  };
}

function weekly(): StarterPreset {
  const c = new Cards('wk');
  c.add('heading', heading('Week of {{date}}'), { x: 0, y: 0 }, { w: 640 });
  c.add('note', note(p('<strong>This week’s goals</strong>', '1. ', '2. ', '3. ')), { x: 0, y: 80 }, { color: 'yellow' });
  c.add('todo', todo('Don’t forget', ['', '']), { x: 300, y: 80 });
  const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  days.forEach((d, i) => {
    const col = c.column(d, i * 300, 320, i >= 5 ? 'green' : undefined);
    c.into(col, 'todo', todo('', ['', '']));
  });
  c.add('note', note(p('<strong>Notes</strong>', '')), { x: 600, y: 80 });
  return {
    manifest: manifest('weekly-plan', 'Weekly plan', 'A column for each day with a to-do list, plus goals and notes for the week.', [{ ...DATE, label: 'Week starting' }], ['planning'], 'board'),
    content: { title: 'Week of {{date}}', elements: c.list, boards: [], scaffold: [] }
  };
}

function mood(): StarterPreset {
  const c = new Cards('mb');
  c.add('heading', heading('{{project_name}} — mood board'), { x: 0, y: 0 }, { w: 720 });
  c.add('frame', { title: 'Pictures' }, { x: 0, y: 80 }, { w: 760, h: 520 });
  c.add('note', note(p('Drop pictures here: screenshots, photos, frames from films…')), { x: 30, y: 130 });
  c.add('frame', { title: 'Colours' }, { x: 800, y: 80 }, { w: 400, h: 520 });
  const palette: [string, string][] = [['#1d2b53', 'Deep blue'], ['#7e2553', 'Plum'], ['#ff004d', 'Signal red'], ['#ffa300', 'Amber'], ['#fff1e8', 'Paper']];
  palette.forEach(([hex, name], i) => c.add('swatch', swatch(hex, name), { x: 830 + (i % 2) * 180, y: 130 + Math.floor(i / 2) * 140 }));
  c.add('frame', { title: 'Words & type' }, { x: 0, y: 640 }, { w: 1200, h: 260 });
  c.add('note', note(p('<strong>Feeling</strong>', 'Three words: ')), { x: 30, y: 690 });
  c.add('note', note(p('<strong>Fonts</strong>', 'Headings: ', 'Body: ')), { x: 340, y: 690 });
  c.add('note', note(p('<strong>Not this</strong>', 'What it should never look like: ')), { x: 650, y: 690 });
  return {
    manifest: manifest('mood-board', 'Mood board', 'Frames for pictures, colours and words, with a starting colour palette.', [PROJECT], ['design'], 'board'),
    content: { title: '{{project_name}} — mood board', elements: c.list, boards: [], scaffold: [] }
  };
}

function blender(): StarterPreset {
  const c = new Cards('bl');
  c.add('heading', heading('{{project_name}}'), { x: 0, y: 0 }, { w: 640 });
  const refs = c.column('Reference images', 0, 80, 'blue');
  c.into(refs, 'note', note(p('Drop reference pictures here. Front, side and detail shots help most.')));
  const tasks = c.column('To-do', 320, 80, 'orange');
  c.into(tasks, 'todo', todo('Model', ['Blockout', 'Main shapes', 'Details', 'UV unwrap', 'Textures / materials', 'Preview render']));
  const files = c.column('Files', 640, 80, 'teal');
  c.into(files, 'note', note(p('Drag your .blend, texture and export files here so they’re one click away.')));
  const exp = c.column('Export checklist', 960, 80, 'green');
  c.into(exp, 'todo', todo('Before exporting', [
    'Apply scale and rotation',
    'Check real-world size (1 unit = 1 m)',
    'Clean object and material names',
    'Remove unused data (purge)',
    'Textures packed or next to the file',
    'Export (FBX / glTF)',
    'Test the export in a fresh scene'
  ]));
  c.add('note', note(p('<strong>Specs</strong>', 'Poly budget: ', 'Texture size: ', 'Where it’s used: ')), { x: 1280, y: 80 }, { color: 'yellow' });
  return {
    manifest: manifest('blender-asset', 'Blender asset project', 'Reference pictures, modelling to-dos, a place for the files and an export checklist.', [PROJECT], ['3d', 'blender'], 'board'),
    content: { title: '{{project_name}}', elements: c.list, boards: [], scaffold: [] }
  };
}

function mod(): StarterPreset {
  const c = new Cards('md');
  c.add('heading', heading('{{project_name}} (mod)'), { x: 0, y: 0 }, { w: 640 });
  const idea = c.column('Idea', 0, 80, 'purple');
  c.into(idea, 'note', note(p("<strong>What does it add or change?</strong>", "")));
  c.into(idea, 'note', note(p('<strong>Why is it fun?</strong>', '')));
  const setup = c.column('Game & tools', 320, 80, 'blue');
  c.into(setup, 'note', note(p('<strong>Game version:</strong> ', '<strong>Mod loader:</strong> ', '<strong>Tools:</strong> ', '<strong>Useful links:</strong> ')));
  const tasks = c.column('To-do', 640, 80, 'orange');
  c.into(tasks, 'todo', todo('Build', ['Set up the project', 'First thing working in game', '', '']));
  const assets = c.column('Assets', 960, 80, 'teal');
  c.into(assets, 'note', note(p('Models, textures and sounds — drag the files here.')));
  const test = c.column('Testing', 1280, 80, 'yellow');
  c.into(test, 'todo', todo('Test', ['Fresh install', 'With other popular mods', 'Save and load', 'Multiplayer (if any)']));
  const release = c.column('Release', 1600, 80, 'green');
  c.into(release, 'todo', todo('Release', ['Readme and install steps', 'Screenshots / short clip', 'Changelog', 'Upload', 'Announce']));
  return {
    manifest: manifest('mod-project', 'Mod project', 'From idea to release: tools, to-dos, assets, testing and a release checklist.', [PROJECT], ['games', 'mods'], 'board'),
    content: { title: '{{project_name}} (mod)', elements: c.list, boards: [], scaffold: [] }
  };
}

function kanban(): StarterPreset {
  const c = new Cards('kb');
  const todoCol = c.column('To do', 0, 0);
  c.into(todoCol, 'note', note(p('A first task')));
  c.column('Doing', 320, 0, 'yellow');
  c.column('Done', 640, 0, 'green');
  return {
    manifest: manifest('kanban', 'Simple kanban', 'Three columns: To do, Doing, Done.', [], ['planning'], 'cards'),
    content: { title: 'Kanban', elements: c.list, boards: [], scaffold: [] }
  };
}

let cache: StarterPreset[] | null = null;

export function starterPresets(): StarterPreset[] {
  cache ??= [youtube(), weekly(), mood(), blender(), mod(), kanban()];
  return cache;
}
