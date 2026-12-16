import fg from 'fast-glob';
import * as fs from 'fs';
import micromatch from 'micromatch';
import * as path from 'path';
import { isCaseInsensitiveFileSystem } from '../constants';
import { pathKey } from './pathUtil';

interface Rule {
  /** `pathKey` of the folder that contains the `.gitignore` file. */
  base: string;
  negate: boolean;
  dirOnly: boolean;
  test: (relPath: string) => boolean;
}

/** Parses the lines of one `.gitignore` file. Covers the common syntax: comments, `!`, trailing `/`, anchored and `**` patterns. */
export function parseGitignore(content: string, base: string): Rule[] {
  const rules: Rule[] = [];
  for (const rawLine of content.split(/\r?\n/)) {
    let line = rawLine.replace(/(?<!\\)\s+$/, '');
    if (!line || line.startsWith('#')) continue;
    let negate = false;
    if (line.startsWith('!')) {
      negate = true;
      line = line.slice(1);
    }
    let dirOnly = false;
    if (line.endsWith('/')) {
      dirOnly = true;
      line = line.slice(0, -1);
    }
    if (!line) continue;
    const anchored = line.includes('/');
    if (line.startsWith('/')) line = line.slice(1);
    const glob = anchored ? line : `**/${line}`;
    try {
      rules.push({ base, negate, dirOnly, test: micromatch.matcher(glob, { dot: true, nocase: isCaseInsensitiveFileSystem }) });
    } catch {}
  }
  return rules;
}

/** Evaluates `.gitignore` rules (root, ancestors up to the repository root, and nested files) for paths below a smart root. */
export class GitignoreMatcher {
  readonly #rules: Rule[];
  readonly #minDepth: number;
  readonly #dirCache = new Map<string, boolean>();

  constructor(rules: Rule[]) {
    // shallower files first so that deeper ones override them
    this.#rules = rules;
    this.#minDepth = rules.length ? Math.min(...rules.map((r) => r.base.split('/').length)) : 0;
  }

  get isEmpty(): boolean {
    return !this.#rules.length;
  }

  #evaluate(prefix: string, isDir: boolean): boolean {
    let ignored = false;
    for (const rule of this.#rules) {
      if (rule.dirOnly && !isDir) continue;
      if (!prefix.startsWith(rule.base + '/')) continue;
      if (rule.test(prefix.slice(rule.base.length + 1))) ignored = !rule.negate;
    }
    return ignored;
  }

  /** True when the file, or any folder above it, is ignored. A re-included file inside an ignored folder stays ignored, like Git. */
  isIgnored(filePath: string): boolean {
    if (!this.#rules.length) return false;
    const parts = pathKey(filePath).split('/');
    for (let i = this.#minDepth + 1; i <= parts.length; i++) {
      const prefix = parts.slice(0, i).join('/');
      const isDir = i < parts.length;
      let ignored: boolean;
      if (isDir) {
        const cached = this.#dirCache.get(prefix);
        ignored = cached ?? this.#evaluate(prefix, true);
        if (cached === undefined) this.#dirCache.set(prefix, ignored);
      } else {
        ignored = this.#evaluate(prefix, false);
      }
      if (ignored) return true;
    }
    return false;
  }
}

async function readIfExists(file: string): Promise<string | undefined> {
  try {
    return await fs.promises.readFile(file, 'utf8');
  } catch {
    return undefined;
  }
}

async function exists(p: string): Promise<boolean> {
  try {
    await fs.promises.access(p);
    return true;
  } catch {
    return false;
  }
}

/**
 * Collects the `.gitignore` files that apply to `basePath`: the ones in `basePath` and its ancestors up to the repository root
 * (only `basePath` itself when it is not inside a repository) plus nested ones below it. `.git/info/exclude` and the global ignore are not read.
 */
export async function loadGitignore(basePath: string, exclude: string[], signal: AbortSignal): Promise<GitignoreMatcher> {
  const folders: string[] = [];
  const ancestors: string[] = [];
  let dir = path.resolve(basePath);
  let foundRepo = false;
  for (;;) {
    ancestors.push(dir);
    if (await exists(path.join(dir, '.git'))) {
      foundRepo = true;
      break;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  folders.push(...(foundRepo ? ancestors.reverse() : [ancestors[0]]));

  if (!signal.aborted) {
    const nested = await fg(['**/.gitignore'], {
      cwd: basePath,
      ignore: [...exclude.flatMap((p) => [p, `${p}/**`]), '**/.git/**'],
      onlyFiles: true,
      dot: true,
      absolute: true,
      suppressErrors: true,
      followSymbolicLinks: false,
    }).catch(() => [] as string[]);
    const known = new Set(folders.map(pathKey));
    nested
      .map((file) => path.dirname(path.normalize(file)))
      .sort((a, b) => a.split(/[\\/]/).length - b.split(/[\\/]/).length)
      .forEach((folder) => {
        if (!known.has(pathKey(folder))) {
          known.add(pathKey(folder));
          folders.push(folder);
        }
      });
  }

  const rules: Rule[] = [];
  for (const folder of folders) {
    if (signal.aborted) break;
    const content = await readIfExists(path.join(folder, '.gitignore'));
    if (content) rules.push(...parseGitignore(content, pathKey(folder)));
  }
  return new GitignoreMatcher(rules);
}
