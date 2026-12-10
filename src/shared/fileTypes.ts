/** File type families: which generic cover a file gets, and what kind of preview it can have. */

export type FileCategory =
  | 'video' | 'audio' | 'image' | 'blend' | 'model3d' | 'pdf' | 'doc' | 'sheet' | 'slides' | 'code'
  | 'archive' | 'exe' | 'font' | 'project' | 'mod' | 'text' | 'generic';

const LISTS: Record<Exclude<FileCategory, 'generic'>, string> = {
  video: 'mp4 m4v mov avi mkv webm wmv flv mpg mpeg mts m2ts 3gp ogv prores mxf',
  audio: 'mp3 wav flac ogg oga opus m4a aac wma aif aiff alac mid midi',
  image: 'png jpg jpeg gif webp avif bmp svg ico tif tiff heic heif dds tga exr hdr raw cr2 nef arw dng',
  blend: 'blend blend1',
  model3d: 'fbx obj gltf glb stl 3ds dae usd usda usdc usdz abc ply max ma mb c4d 3mf x3d',
  pdf: 'pdf',
  doc: 'doc docx odt rtf pages',
  sheet: 'xls xlsx xlsm ods csv tsv numbers',
  slides: 'ppt pptx odp key',
  code: 'js mjs cjs ts tsx jsx py rb go rs c h cpp hpp cs java kt swift php lua sh ps1 bat cmd html htm css scss json yaml yml toml xml sql glsl hlsl shader gd',
  archive: 'zip rar 7z tar gz tgz bz2 xz zst iso cab',
  exe: 'exe msi appx msix com scr',
  font: 'ttf otf woff woff2 fon',
  project: 'prproj drp aep psd psb kra xcf afphoto afdesign ai indd fla veg flp als ptx sesx clip procreate spp sbs sbsar ztl',
  mod: 'esp esm esl pak jar mcpack mcworld mcaddon vpk bsa ba2 ckm',
  text: 'txt md markdown log ini cfg conf nfo srt vtt'
};

const BY_EXT = new Map<string, FileCategory>();
for (const [cat, list] of Object.entries(LISTS)) for (const ext of list.split(' ')) BY_EXT.set(ext, cat as FileCategory);

export function fileCategory(ext: string): FileCategory {
  return BY_EXT.get(ext.toLowerCase()) ?? 'generic';
}

/** Every extension of a category ('generic' has none: it is whatever isn't listed). */
export function categoryExts(cat: FileCategory): string[] {
  return cat === 'generic' ? [] : LISTS[cat].split(' ');
}

export const CATEGORY_LABEL: Record<FileCategory, string> = {
  video: 'Video', audio: 'Audio', image: 'Picture', blend: 'Blender file', model3d: '3D model', pdf: 'PDF',
  doc: 'Document', sheet: 'Spreadsheet', slides: 'Slides', code: 'Code', archive: 'Archive', exe: 'Program',
  font: 'Font', project: 'Project file', mod: 'Game mod', text: 'Text', generic: 'File'
};

/** Pictures the window can show directly. */
export const WEB_IMAGE = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'svg', 'ico']);
/** Video/audio the window can usually play. */
export const WEB_VIDEO = new Set(['mp4', 'm4v', 'webm', 'mov', 'ogv', 'mkv']);
export const WEB_AUDIO = new Set(['mp3', 'wav', 'flac', 'ogg', 'oga', 'opus', 'm4a', 'aac']);
/** Files whose first lines make a useful preview. */
export function isTextLike(ext: string): boolean {
  const c = fileCategory(ext);
  return c === 'text' || c === 'code' || ext === 'csv' || ext === 'tsv';
}

export function formatBytes(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '';
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 100 ? Math.round(v) : v.toFixed(1).replace(/\.0$/, '')} ${units[i]}`;
}
