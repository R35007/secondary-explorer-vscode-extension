// Pure helpers for Details Mode. Keep this module free of `vscode` imports so it can be unit tested.

/** A template such as `${size} · ${modified}`. An empty string shows no details. */
export type ItemDetails = string;
export type ItemsSortBy = 'name' | 'modified' | 'size' | 'type';
export type RootPathSortOrder = 'default' | 'filesFirst' | 'foldersFirst' | 'mixed';
export type FolderGrouping = 'foldersFirst' | 'filesFirst' | 'mixed';

export const ITEMS_SORT_BY: readonly ItemsSortBy[] = ['name', 'modified', 'size', 'type'];

/** The fallback template when item details are enabled without a configured template. */
export const DEFAULT_ITEM_DETAILS = '${size} - ${modified}';

export const isItemDetails = (value: unknown): value is ItemDetails => typeof value === 'string';
export const isItemsSortBy = (value: unknown): value is ItemsSortBy => ITEMS_SORT_BY.includes(value as ItemsSortBy);

const VARIABLE_PATTERN = /\$\{(\w+)\}/g;
const DANGLING_SEPARATORS = /^[\s\-–—·|,;:/•]+|[\s\-–—·|,;:/•]+$/g;

/** True when the template shows a variable, e.g. to know whether relative times need refreshing. */
export const usesItemDetailVariable = (template: string | undefined, name: string) =>
  !!template && [...template.matchAll(VARIABLE_PATTERN)].some((m) => m[1] === name);

const SIZE_UNITS = ['KB', 'MB', 'GB', 'TB'];

/** Formats a byte count with three significant digits, e.g. `0 B`, `12.4 KB`, `5 GB`. Returns '' for invalid input. */
export function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes < 1024) return `${Math.round(bytes)} B`;

  const round = (v: number) => (v < 10 ? Math.round(v * 100) / 100 : v < 100 ? Math.round(v * 10) / 10 : Math.round(v));
  let value = bytes / 1024;
  let unit = 0;
  let rounded = round(value);
  // Rounding can reach 1024 (e.g. 1023.99 KB), which must be shown in the next unit
  while (rounded >= 1024 && unit < SIZE_UNITS.length - 1) {
    value /= 1024;
    unit++;
    rounded = round(value);
  }
  return `${rounded} ${SIZE_UNITS[unit]}`;
}

const UNIT_STEPS: { unit: Intl.RelativeTimeFormatUnit; seconds: number; below: number }[] = [
  { unit: 'minute', seconds: 60, below: 45 * 60 },
  { unit: 'hour', seconds: 3600, below: 22 * 3600 },
  { unit: 'day', seconds: 86400, below: 26 * 86400 },
  { unit: 'month', seconds: 30 * 86400, below: 330 * 86400 },
  { unit: 'year', seconds: 365 * 86400, below: Infinity },
];

const formatters = new Map<string, Intl.RelativeTimeFormat>();

function getFormatter(locale: string, options: Intl.RelativeTimeFormatOptions): Intl.RelativeTimeFormat {
  const key = `${locale}|${options.numeric}|${options.style}`;
  let formatter = formatters.get(key);
  if (!formatter) {
    try {
      formatter = new Intl.RelativeTimeFormat(locale, options);
    } catch {
      formatter = new Intl.RelativeTimeFormat('en', options);
    }
    formatters.set(key, formatter);
  }
  return formatter;
}

/** Formats a timestamp relative to `now`, e.g. `now`, `5m ago`, `2h ago`, `in 5m` for future timestamps. */
export function formatRelativeTime(mtimeMs: number, now: number = Date.now(), locale = 'en'): string {
  if (!Number.isFinite(mtimeMs)) return '';
  const seconds = (mtimeMs - now) / 1000;
  const abs = Math.abs(seconds);
  if (abs < 45) return getFormatter(locale, { numeric: 'auto' }).format(0, 'second');

  const step = UNIT_STEPS.find((s) => abs < s.below)!;
  const amount = Math.max(1, Math.trunc(abs / step.seconds));
  return getFormatter(locale, { numeric: 'always', style: 'narrow' }).format(seconds < 0 ? -amount : amount, step.unit);
}

const dateFormatters = new Map<string, Intl.DateTimeFormat>();

/** Formats a timestamp in the local time zone, e.g. `Jan 15, 2025`, `2:30 PM` or both. Returns '' for invalid input. */
export function formatTimestamp(ms: number, part: 'date' | 'time' | 'dateTime', locale = 'en'): string {
  if (!Number.isFinite(ms)) return '';
  const key = `${locale}|${part}`;
  let formatter = dateFormatters.get(key);
  if (!formatter) {
    const options: Intl.DateTimeFormatOptions =
      part === 'date' ? { dateStyle: 'medium' } : part === 'time' ? { timeStyle: 'short' } : { dateStyle: 'medium', timeStyle: 'short' };
    try {
      formatter = new Intl.DateTimeFormat(locale, options);
    } catch {
      formatter = new Intl.DateTimeFormat('en', options);
    }
    dateFormatters.set(key, formatter);
  }
  return formatter.format(ms);
}

/**
 * Creation time from file-system metadata. Birthtime is 0 or missing on some file systems, so fall back to the
 * oldest valid other timestamp. Returns undefined when nothing usable is known.
 */
export function resolveCreatedMs(stats: { birthtimeMs?: number; ctimeMs?: number; mtimeMs?: number }, now: number = Date.now()): number | undefined {
  if (stats.birthtimeMs !== undefined && stats.birthtimeMs > 0 && stats.birthtimeMs <= now) return stats.birthtimeMs;
  const fallback = Math.min(...[stats.ctimeMs, stats.mtimeMs].filter((t): t is number => t !== undefined && t > 0 && t <= now));
  return Number.isFinite(fallback) ? fallback : undefined;
}

export type DetailsEntry = {
  isDirectory: boolean;
  isRoot?: boolean;
  /** File or folder name, used by `${ext}`. */
  name?: string;
  size?: number;
  mtimeMs?: number;
  createdMs?: number;
};

type VariableDoc = { name: string; example: string; description: string };

/** Single source of truth for the variables of an `itemDetails` template; the README and schema list the same names. */
export const ITEM_DETAIL_VARIABLES: readonly VariableDoc[] = [
  { name: 'size', example: '12.4 KB', description: 'File size (files only).' },
  { name: 'bytes', example: '12,698', description: 'Exact file size in bytes (files only).' },
  { name: 'modified', example: '2h ago', description: 'Relative modified time.' },
  { name: 'modifiedDate', example: 'Jan 15, 2025', description: 'Modified date.' },
  { name: 'modifiedTime', example: '2:30 PM', description: 'Modified time of day.' },
  { name: 'modifiedDateTime', example: 'Jan 15, 2025, 2:30 PM', description: 'Modified date and time.' },
  { name: 'created', example: '3d ago', description: 'Relative creation time.' },
  { name: 'createdDate', example: 'Jan 12, 2025', description: 'Creation date.' },
  { name: 'createdTime', example: '9:05 AM', description: 'Creation time of day.' },
  { name: 'createdDateTime', example: 'Jan 12, 2025, 9:05 AM', description: 'Creation date and time.' },
  { name: 'type', example: 'file', description: '`file` or `folder`.' },
  { name: 'ext', example: 'ts', description: 'File extension without the dot (empty for folders and files without one).' },
];

/** Variables whose value changes as time passes, so the tree should be refreshed now and then. */
const RELATIVE_TIME_VARIABLES = ['modified', 'created'];

/** True when the template shows a relative time such as `${modified}`. */
export const usesRelativeTime = (template: string | undefined) => RELATIVE_TIME_VARIABLES.some((name) => usesItemDetailVariable(template, name));

/** Resolvers of the variables in `ITEM_DETAIL_VARIABLES`. Add one here, and a row there, to support a new variable. */
const itemDetailResolvers = (entry: DetailsEntry, now: number, locale: string): Record<string, () => string> => {
  const modified = entry.mtimeMs;
  const created = entry.createdMs;
  const dot = entry.name ? entry.name.lastIndexOf('.') : -1;
  return {
    size: () => (!entry.isDirectory && entry.size !== undefined ? formatSize(entry.size) : ''),
    bytes: () => (!entry.isDirectory && entry.size !== undefined ? entry.size.toLocaleString(locale) : ''),
    modified: () => (modified !== undefined ? formatRelativeTime(modified, now, locale) : ''),
    modifiedDate: () => (modified !== undefined ? formatTimestamp(modified, 'date', locale) : ''),
    modifiedTime: () => (modified !== undefined ? formatTimestamp(modified, 'time', locale) : ''),
    modifiedDateTime: () => (modified !== undefined ? formatTimestamp(modified, 'dateTime', locale) : ''),
    created: () => (created !== undefined ? formatRelativeTime(created, now, locale) : ''),
    createdDate: () => (created !== undefined ? formatTimestamp(created, 'date', locale) : ''),
    createdTime: () => (created !== undefined ? formatTimestamp(created, 'time', locale) : ''),
    createdDateTime: () => (created !== undefined ? formatTimestamp(created, 'dateTime', locale) : ''),
    type: () => (entry.isDirectory ? 'folder' : 'file'),
    ext: () => (!entry.isDirectory && entry.name && dot > 0 ? entry.name.slice(dot + 1).toLocaleLowerCase() : ''),
  };
};

/**
 * Builds the details text of a child row from a template such as `${size} · ${modified}`. Root rows keep their own
 * description, so they never get details. Folders have no `${size}`; when a variable is empty, separators left
 * dangling at the start or end of the text are trimmed. Unknown variables are kept as typed.
 */
export function describeItem(template: ItemDetails, entry: DetailsEntry, now: number = Date.now(), locale = 'en'): string | undefined {
  if (!template || entry.isRoot) return undefined;

  const resolvers = itemDetailResolvers(entry, now, locale);
  let known = 0;
  let empty = 0;
  const text = template.replace(VARIABLE_PATTERN, (match, name: string) => {
    const resolve = Object.hasOwn(resolvers, name) ? resolvers[name] : undefined;
    if (!resolve) return match;
    known++;
    const value = resolve();
    if (!value) empty++;
    return value;
  });

  if (known > 0 && empty === known) return undefined;
  const result = (empty > 0 ? text.replace(DANGLING_SEPARATORS, '') : text).trim();
  return result || undefined;
}

export type SortEntry = {
  label: string;
  isDirectory: boolean;
  size?: number;
  mtimeMs?: number;
  path?: string;
  /** Index of the first matching `sortOrderPattern` glob; entries without a match use the pattern count. */
  rank?: number;
};

/** `name` keeps the historical "folders first"; every other sort follows `rootPathSortOrder`. */
export function resolveGrouping(sortBy: ItemsSortBy, rootPathSortOrder: RootPathSortOrder): FolderGrouping {
  if (sortBy === 'name') return 'foldersFirst';
  if (rootPathSortOrder === 'filesFirst') return 'filesFirst';
  if (rootPathSortOrder === 'mixed') return 'mixed';
  return 'foldersFirst';
}

const compareText = (a: string, b: string) => {
  const al = a.toLocaleLowerCase();
  const bl = b.toLocaleLowerCase();
  return al < bl ? -1 : al > bl ? 1 : 0;
};

/** Descending by value; entries without a value come last. */
const compareDescending = (a: number | undefined, b: number | undefined) => {
  if (a === undefined || Number.isNaN(a)) return b === undefined || Number.isNaN(b) ? 0 : 1;
  if (b === undefined || Number.isNaN(b)) return -1;
  return b - a;
};

const extensionOf = (entry: SortEntry) => {
  if (entry.isDirectory) return '';
  const dot = entry.label.lastIndexOf('.');
  return dot > 0 ? entry.label.slice(dot + 1).toLocaleLowerCase() : '';
};

/**
 * Orders by folder grouping, then `rank` (the `sortOrderPattern` bucket), then `sortBy`, then name and path.
 * A pattern pins a group, so it always wins over `sortBy`.
 */
export function compareEntries(a: SortEntry, b: SortEntry, options: { sortBy: ItemsSortBy; grouping: FolderGrouping }): number {
  if (a.isDirectory !== b.isDirectory && options.grouping !== 'mixed') {
    const foldersFirst = options.grouping === 'foldersFirst';
    return a.isDirectory === foldersFirst ? -1 : 1;
  }

  const rankDiff = (a.rank ?? 0) - (b.rank ?? 0);
  if (rankDiff !== 0) return rankDiff;

  let result = 0;
  switch (options.sortBy) {
    case 'modified':
      result = compareDescending(a.mtimeMs, b.mtimeMs);
      break;
    case 'size':
      result = compareDescending(a.isDirectory ? undefined : a.size, b.isDirectory ? undefined : b.size);
      break;
    case 'type':
      result = compareText(extensionOf(a), extensionOf(b));
      break;
  }
  if (result !== 0) return result;

  return compareText(a.label, b.label) || compareText(a.path ?? '', b.path ?? '');
}
