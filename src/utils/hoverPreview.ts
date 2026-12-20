import fg from 'fast-glob';

export type HoverPreviewMode = 'off' | 'images' | 'all';

export const HOVER_PREVIEW_MODES: readonly HoverPreviewMode[] = ['off', 'images', 'all'];

export function isHoverPreviewMode(value: unknown): value is HoverPreviewMode {
  return typeof value === 'string' && (HOVER_PREVIEW_MODES as readonly string[]).includes(value);
}

/** Bytes read from the start of a file: enough to find the dimensions of any supported image or a text snippet. */
export const PREVIEW_HEAD_BYTES = 256 * 1024;
/**
 * Images up to this size are embedded in the tooltip as a data URI, which also works when the file lives on a remote host.
 * VS Code cuts Markdown longer than 100,000 characters, which breaks the `<img>` tag, and base64 adds a third to the size.
 */
export const MAX_EMBED_BYTES = 64 * 1024;
/** Larger images are not rendered, only described. */
export const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
/** Text files larger than this are not previewed. */
export const MAX_TEXT_BYTES = 2 * 1024 * 1024;
export const MAX_SNIPPET_LINES = 15;
export const MAX_SNIPPET_LINE_LENGTH = 160;
export const MAX_FOLDER_ENTRIES = 5000;

export const IMAGE_MIME_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
};

/** Extension (lower case, no dot) to VS Code language id for files shown as a text snippet. */
export const TEXT_LANGUAGE_IDS: Record<string, string> = {
  md: 'markdown',
  markdown: 'markdown',
  txt: 'plaintext',
  log: 'log',
  json: 'json',
  jsonc: 'jsonc',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  jsx: 'javascriptreact',
  ts: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  tsx: 'typescriptreact',
  css: 'css',
  scss: 'scss',
  less: 'less',
  html: 'html',
  htm: 'html',
  xml: 'xml',
  yaml: 'yaml',
  yml: 'yaml',
  toml: 'toml',
  ini: 'ini',
  csv: 'plaintext',
  py: 'python',
  sh: 'shellscript',
  bash: 'shellscript',
  ps1: 'powershell',
  bat: 'bat',
  cmd: 'bat',
  java: 'java',
  c: 'c',
  h: 'c',
  cpp: 'cpp',
  hpp: 'cpp',
  cs: 'csharp',
  go: 'go',
  rs: 'rust',
  rb: 'ruby',
  php: 'php',
  sql: 'sql',
};

export function extensionOf(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  return dot > 0 ? fileName.slice(dot + 1).toLowerCase() : '';
}

export function getImageMimeType(fileName: string): string | undefined {
  return IMAGE_MIME_TYPES[extensionOf(fileName)];
}

export function getTextLanguageId(fileName: string): string | undefined {
  return TEXT_LANGUAGE_IDS[extensionOf(fileName)];
}

export interface ImageSize {
  width: number;
  height: number;
}

function parseJpeg(buf: Buffer): ImageSize | undefined {
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) {
      i++;
      continue;
    }
    const marker = buf[i + 1];
    if (marker === 0xff) {
      i++;
      continue;
    }
    // Markers without a length: TEM, RSTn, SOI
    if (marker === 0x01 || marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2;
      continue;
    }
    // Start-of-frame markers, except DHT (C4), JPG (C8) and DAC (CC)
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
    }
    i += 2 + buf.readUInt16BE(i + 2);
  }
  return undefined;
}

function parseWebp(buf: Buffer): ImageSize | undefined {
  if (buf.length < 30 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP') return undefined;
  const chunk = buf.toString('ascii', 12, 16);
  if (chunk === 'VP8 ') return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
  if (chunk === 'VP8L') {
    const bits = buf.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  if (chunk === 'VP8X') return { width: buf.readUIntLE(24, 3) + 1, height: buf.readUIntLE(27, 3) + 1 };
  return undefined;
}

function parseSvg(buf: Buffer): ImageSize | undefined {
  const tag = /<svg\b[^>]*>/i.exec(buf.toString('utf8', 0, Math.min(buf.length, 16 * 1024)))?.[0];
  if (!tag) return undefined;
  const attribute = (name: string) => new RegExp(`\\s${name}\\s*=\\s*["']([^"']+)["']`, 'i').exec(tag)?.[1];
  // Percentages and other relative units say nothing about the real size
  const length = (value?: string) => {
    const match = value ? /^\s*([\d.]+)\s*(px)?\s*$/i.exec(value) : null;
    return match ? Math.round(parseFloat(match[1])) : undefined;
  };

  const width = length(attribute('width'));
  const height = length(attribute('height'));
  if (width && height) return { width, height };

  const viewBox = attribute('viewBox')
    ?.trim()
    .split(/[\s,]+/)
    .map(Number);
  if (viewBox?.length === 4 && viewBox.every(Number.isFinite) && viewBox[2] > 0 && viewBox[3] > 0) {
    return { width: Math.round(viewBox[2]), height: Math.round(viewBox[3]) };
  }
  return undefined;
}

/** Reads the pixel size from the start of an image file, or `undefined` when it cannot be determined. */
export function getImageDimensions(buf: Buffer, extension: string): ImageSize | undefined {
  try {
    switch (extension.toLowerCase()) {
      case 'png':
        return buf.length >= 24 && buf.readUInt32BE(0) === 0x89504e47 ? { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) } : undefined;
      case 'gif':
        return buf.length >= 10 && buf.toString('ascii', 0, 4) === 'GIF8' ? { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) } : undefined;
      case 'jpg':
      case 'jpeg':
        return buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8 ? parseJpeg(buf) : undefined;
      case 'webp':
        return parseWebp(buf);
      case 'svg':
        return parseSvg(buf);
      default:
        return undefined;
    }
  } catch {
    return undefined;
  }
}

export interface TextSnippet {
  text: string;
  truncated: boolean;
}

/** First lines of a text buffer, or `undefined` when it looks binary. `partial` says the buffer is only the start of the file. */
export function buildTextSnippet(buf: Buffer, partial: boolean, maxLines = MAX_SNIPPET_LINES): TextSnippet | undefined {
  if (buf.subarray(0, 4096).includes(0)) return undefined;

  const lines = buf
    .toString('utf8')
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/);
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();

  let truncated = partial || lines.length > maxLines;
  const shown = lines.slice(0, maxLines).map((line) => {
    if (line.length <= MAX_SNIPPET_LINE_LENGTH) return line;
    truncated = true;
    return `${line.slice(0, MAX_SNIPPET_LINE_LENGTH)}…`;
  });
  return { text: shown.join('\n'), truncated };
}

/** A code fence longer than any run of backticks in the text, so the content cannot close it early. */
export function fenceFor(text: string): string {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  return '`'.repeat(Math.max(3, longest + 1));
}

export interface FolderSummary {
  files: number;
  totalSize: number;
  /** Newest modification time among the files, or `undefined` when there are none. */
  latestMtimeMs?: number;
  /** True when the scan stopped at the entry limit or was cancelled, so the numbers are a lower bound. */
  incomplete: boolean;
}

/** Counts the files a folder row would show (same include and exclude globs), stopping at `limit` entries. `accept` tells whether a file passes the include and exclude patterns of its root. */
export async function summarizeFolder(
  dir: string,
  options: { exclude?: string[]; accept?: (filePath: string) => boolean; limit?: number; isCancelled?: () => boolean } = {},
): Promise<FolderSummary> {
  const limit = options.limit ?? MAX_FOLDER_ENTRIES;
  const summary: FolderSummary = { files: 0, totalSize: 0, incomplete: false };
  const stream = fg.stream(['**/*'], {
    cwd: dir,
    dot: true,
    onlyFiles: true,
    absolute: true,
    stats: true,
    suppressErrors: true,
    ignore: options.exclude ?? [],
  });

  try {
    for await (const entry of stream as AsyncIterable<{ path: string; stats?: { size: number; mtimeMs: number } }>) {
      if (options.isCancelled?.()) {
        summary.incomplete = true;
        break;
      }
      if (options.accept && !options.accept(entry.path)) continue;
      summary.files++;
      if (entry.stats) {
        summary.totalSize += entry.stats.size;
        summary.latestMtimeMs = Math.max(summary.latestMtimeMs ?? 0, entry.stats.mtimeMs);
      }
      if (summary.files >= limit) {
        summary.incomplete = true;
        break;
      }
    }
  } finally {
    (stream as unknown as { destroy?: () => void }).destroy?.();
  }
  return summary;
}
