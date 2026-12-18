import micromatch from 'micromatch';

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

/** A filtered folder is a plain folder entry with its own include patterns or exclude patterns. */
export function isFilteredEntry(raw: { smart?: unknown; include?: string | string[]; exclude?: string | string[] } | string | undefined): boolean {
  if (!raw || typeof raw === 'string' || raw.smart) return false;
  const include = toList(raw.include);
  const exclude = toList(raw.exclude);
  const hasInclude = include.length > 0 && !(include.length === 1 && include[0] === '*');
  return hasInclude || exclude.length > 0;
}

/** Short summary such as `include: *.md, *.test.tsx · exclude: legacy`. */
export function describeFilters(include: string[], exclude: string[]): string {
  const parts: string[] = [];
  if (include.length && !(include.length === 1 && include[0] === '*')) parts.push(`include: ${include.join(', ')}`);
  if (exclude.length) parts.push(`exclude: ${exclude.join(', ')}`);
  return parts.join(' · ');
}
