import type {AttachmentKind} from '../types.ts';
import {tr} from '../i18n/core.ts';

export const STRICT_WEB_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
]);

export const NATIVE_IMAGE_EXTS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.gif',
  '.webp',
  '.avif',
  '.bmp',
  '.ico',
  '.cur',
  '.jfif',
  '.svg',
]);

export const SPECIAL_IMAGE_EXTS = new Set(['.hdr', '.exr', '.tga', '.tif', '.tiff']);

export const VIDEO_EXTS = new Set([
  '.mp4',
  '.webm',
  '.mov',
  '.m4v',
  '.ogv',
  '.3gp',
  '.avi',
  '.mkv',
  '.flv',
  '.wmv',
  '.ts',
  '.mts',
]);

export const AUDIO_EXTS = new Set([
  '.mp3',
  '.wav',
  '.ogg',
  '.oga',
  '.opus',
  '.flac',
  '.aac',
  '.m4a',
  '.wma',
  '.aiff',
  '.aif',
  '.caf',
  '.weba',
  '.mid',
  '.midi',
]);

export const MODEL3D_EXTS = new Set([
  '.glb',
  '.gltf',
  '.obj',
  '.stl',
  '.ply',
  '.fbx',
  '.3mf',
  '.dae',
  '.3ds',
  '.amf',
  '.gcode',
  '.gco',
  '.g',
  '.xyz',
  '.pcd',
  '.wrl',
  '.vrml',
  '.vtk',
  '.vtp',
  '.vox',
  '.pdb',
  '.bvh',
  '.md2',
  '.lwo',
  '.kmz',
  '.usdz',
  '.usda',
  '.usdc',
]);

export const DOCUMENT_EXTS = new Set([
  '.pdf',
  '.docx',
  '.doc',
  '.odt',
  '.rtf',
  '.md',
  '.markdown',
  '.mdx',
  '.epub',
  '.eml',
  '.ics',
  '.vcf',
]);

export const SPREADSHEET_EXTS = new Set(['.xlsx', '.xls', '.ods', '.csv', '.tsv']);

export const PRESENTATION_EXTS = new Set(['.pptx', '.ppt', '.odp', '.key']);

export const ARCHIVE_EXTS = new Set([
  '.zip',
  '.jar',
  '.war',
  '.ear',
  '.apk',
  '.ipa',
  '.whl',
  '.xpi',
  '.crx',
  '.tar',
  '.gz',
  '.tgz',
  '.bz2',
  '.7z',
  '.rar',
]);

export const FONT_EXTS = new Set(['.ttf', '.otf', '.woff', '.woff2']);

export const CODE_TEXT_EXTS = new Set([
  '.txt',
  '.log',
  '.json',
  '.geojson',
  '.json5',
  '.jsonl',
  '.ndjson',
  '.js',
  '.jsx',
  '.ts',
  '.tsx',
  '.mjs',
  '.cjs',
  '.py',
  '.pyw',
  '.java',
  '.c',
  '.cpp',
  '.cc',
  '.cxx',
  '.h',
  '.hpp',
  '.cs',
  '.go',
  '.rs',
  '.rb',
  '.php',
  '.swift',
  '.kt',
  '.kts',
  '.scala',
  '.sh',
  '.bash',
  '.zsh',
  '.fish',
  '.ps1',
  '.bat',
  '.cmd',
  '.sql',
  '.r',
  '.lua',
  '.dart',
  '.vue',
  '.svelte',
  '.astro',
  '.html',
  '.htm',
  '.xhtml',
  '.css',
  '.scss',
  '.sass',
  '.less',
  '.xml',
  '.xsl',
  '.plist',
  '.yaml',
  '.yml',
  '.toml',
  '.ini',
  '.cfg',
  '.conf',
  '.env',
  '.properties',
  '.tex',
  '.bib',
  '.graphql',
  '.gql',
  '.proto',
  '.asm',
  '.s',
  '.glsl',
  '.vert',
  '.frag',
  '.wgsl',
  '.makefile',
  '.dockerfile',
  '.gitignore',
  '.gitattributes',
  '.editorconfig',
  '.diff',
  '.patch',
  '.srt',
  '.vtt',
  '.ass',
  '.mtl',
]);

const SPECIAL_BASENAMES = new Set([
  'dockerfile',
  'makefile',
  'license',
  'readme',
  'changelog',
  '.gitignore',
  '.gitattributes',
  '.env',
  '.editorconfig',
  '.prettierrc',
  '.eslintrc',
]);

export function getFileExtension(fileName: string): string {
  const base = fileName.trim().split(/[/\\]/).pop() ?? '';
  const dotIdx = base.lastIndexOf('.');
  if (dotIdx <= 0) {
    return '';
  }
  return base.slice(dotIdx).toLowerCase();
}

export function isNativeBrowserImage(fileName: string, mimeType?: string): boolean {
  const ext = getFileExtension(fileName);
  if (ext === '.webm' || mimeType === 'video/webm') {
    return false;
  }
  if (NATIVE_IMAGE_EXTS.has(ext)) {
    return true;
  }
  if (mimeType && mimeType.startsWith('image/') && !SPECIAL_IMAGE_EXTS.has(ext)) {
    return true;
  }
  return false;
}

export function classifyAttachmentKind(fileName: string, mimeType = ''): AttachmentKind {
  const ext = getFileExtension(fileName);
  const mime = mimeType.toLowerCase();
  const base = fileName.trim().split(/[/\\]/).pop()?.toLowerCase() ?? '';

  // Never classify .webm as an image; honor audio/webm as audio
  if (mime.startsWith('audio/')) {
    return 'audio';
  }
  if (ext === '.webm' || mime === 'video/webm') {
    return 'video';
  }

  if (VIDEO_EXTS.has(ext) || mime.startsWith('video/')) {
    return 'video';
  }
  if (NATIVE_IMAGE_EXTS.has(ext) || SPECIAL_IMAGE_EXTS.has(ext) || mime.startsWith('image/')) {
    return 'image';
  }
  if (AUDIO_EXTS.has(ext) || mime.startsWith('audio/')) {
    return 'audio';
  }
  if (MODEL3D_EXTS.has(ext) || mime.startsWith('model/')) {
    return 'model3d';
  }
  if (SPREADSHEET_EXTS.has(ext) || mime === 'text/csv' || mime === 'text/tab-separated-values') {
    return 'spreadsheet';
  }
  if (PRESENTATION_EXTS.has(ext)) {
    return 'presentation';
  }
  if (
    DOCUMENT_EXTS.has(ext) ||
    mime === 'application/pdf' ||
    mime === 'application/msword' ||
    mime.includes('wordprocessingml') ||
    mime === 'application/epub+zip'
  ) {
    return 'document';
  }
  if (FONT_EXTS.has(ext) || mime.startsWith('font/')) {
    return 'font';
  }
  if (
    ARCHIVE_EXTS.has(ext) ||
    mime === 'application/zip' ||
    mime === 'application/x-zip-compressed' ||
    mime === 'application/gzip'
  ) {
    return 'archive';
  }
  if (
    CODE_TEXT_EXTS.has(ext) ||
    SPECIAL_BASENAMES.has(base) ||
    mime.startsWith('text/') ||
    mime === 'application/json' ||
    mime === 'application/geo+json' ||
    mime === 'application/xml' ||
    mime === 'application/javascript'
  ) {
    return 'code';
  }
  return 'file';
}

export function getCategoryLabel(kind: AttachmentKind): string {
  switch (kind) {
    case 'image':
      return tr('Afbeelding', 'Image');
    case 'video':
      return 'Video';
    case 'audio':
      return 'Audio';
    case 'model3d':
      return tr('3D-model', '3D model');
    case 'document':
      return 'Document';
    case 'spreadsheet':
      return 'Spreadsheet';
    case 'presentation':
      return tr('Presentatie', 'Presentation');
    case 'code':
      return tr('Code & Tekst', 'Code & Text');
    case 'archive':
      return tr('Archief', 'Archive');
    case 'font':
      return tr('Lettertype', 'Font');
    default:
      return tr('Bestand', 'File');
  }
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '0 B';
  }
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  const kb = bytes / 1024;
  if (kb < 1024) {
    return `${kb.toFixed(kb >= 100 ? 0 : 1)} KB`;
  }
  const mb = kb / 1024;
  return `${mb.toFixed(mb >= 100 ? 0 : 1)} MB`;
}
