import micromatch from 'micromatch';
import { defaultExclude } from '../constants';

/** Returns an error message when the glob cannot be compiled, otherwise undefined. */
export function validatePattern(pattern: string): string | undefined {
  if (!pattern.trim()) return 'Enter a glob pattern, e.g. *.md';
  try {
    micromatch.makeRe(pattern.trim());
    return undefined;
  } catch (err) {
    return `Invalid glob: ${(err as Error).message}`;
  }
}

/** Trims patterns, drops empty ones and removes duplicates while keeping the order. */
export function normalizePatterns(patterns: readonly string[]): string[] {
  return [...new Set(patterns.map((p) => p.trim()).filter(Boolean))];
}

const toList = (value: string | string[] | undefined): string[] => normalizePatterns(value === undefined ? [] : ([] as string[]).concat(value));

const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((item, i) => item === b[i]);

/** True when the exclude list is the built-in default, which is not a user filter. */
export function isDefaultExclude(exclude: string[]): boolean {
  return sameList(exclude, defaultExclude);
}

/** A filtered folder is a plain folder entry with its own include patterns or a non-default exclude list. */
export function isFilteredEntry(raw: { smart?: unknown; include?: string | string[]; exclude?: string | string[] } | string | undefined): boolean {
  if (!raw || typeof raw === 'string' || raw.smart) return false;
  const include = toList(raw.include);
  const exclude = toList(raw.exclude);
  const hasInclude = include.length > 0 && !(include.length === 1 && include[0] === '*');
  const hasExclude = exclude.length > 0 && !isDefaultExclude(exclude);
  return hasInclude || hasExclude;
}

/** Short summary such as `include: *.md, *.test.tsx · exclude: legacy`. */
export function describeFilters(include: string[], exclude: string[]): string {
  const parts: string[] = [];
  if (include.length && !(include.length === 1 && include[0] === '*')) parts.push(`include: ${include.join(', ')}`);
  if (exclude.length && !isDefaultExclude(exclude)) parts.push(`exclude: ${exclude.join(', ')}`);
  return parts.join(' · ');
}
