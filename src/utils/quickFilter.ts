import micromatch from 'micromatch';

export type QuickFilter = {
  /** The glob as typed by the user. */
  readonly glob: string;
  /** True when the absolute path of a file matches the filter. */
  matches(filePath: string): boolean;
};

const caseInsensitive = process.platform === 'win32' || process.platform === 'darwin';

/**
 * Compiles a session filter glob. A glob without `/` matches the file name; a glob with `/` matches the path,
 * prefixed with `**\/` like the `include` and `exclude` settings.
 */
export function compileQuickFilter(input: string): { filter: QuickFilter; error?: undefined } | { filter?: undefined; error: string } {
  const glob = input.trim();
  if (!glob) return { error: 'Enter a glob such as *.md or *{test,spec}*.' };

  const normalized = glob.replace(/\\/g, '/');
  const byName = !normalized.includes('/');
  const pattern = byName || normalized.startsWith('**/') ? normalized : `**/${normalized}`;
  const options = { dot: true, nocase: caseInsensitive, basename: byName };

  try {
    const isMatch = micromatch.matcher(pattern, options);
    return { filter: { glob, matches: (filePath) => isMatch(filePath.replace(/\\/g, '/')) } };
  } catch (err) {
    return { error: `Invalid glob: ${err instanceof Error ? err.message : String(err)}` };
  }
}
