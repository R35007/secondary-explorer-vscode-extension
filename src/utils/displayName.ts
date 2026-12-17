import * as path from 'path';
import { isInside, pathKey, relativeTo } from '../smart/pathUtil';

export type DisplayKind = 'file' | 'folder';

export type DisplayVars = {
  dirname: string;
  name: string;
  ext: string;
  dotExt: string;
  fileIndex: number | '';
  folderIndex: number;
  depth: number;
};

export type DisplayPosition = { fileIndex: number; folderIndex: number; depth: number };

const VARIABLE_NAMES: ReadonlyArray<keyof DisplayVars> = ['dirname', 'name', 'ext', 'dotExt', 'fileIndex', 'folderIndex', 'depth'];

/** An unset or blank pattern means no custom display name: the real name is shown as before. */
export function hasDisplayName(pattern: string | undefined): pattern is string {
  return !!pattern?.trim();
}

/**
 * Builds the variables of a pattern. Variables that do not apply to the kind of item (the extension and file index
 * of a folder) are empty strings, so patterns that mention them neither throw nor print `undefined`.
 */
export function buildDisplayVars(kind: DisplayKind, fsPath: string, position: DisplayPosition): DisplayVars {
  const base = path.basename(fsPath);
  const dirname = path.basename(path.dirname(fsPath));
  if (kind === 'folder') {
    return { dirname, name: base, ext: '', dotExt: '', fileIndex: '', folderIndex: position.folderIndex, depth: position.depth };
  }
  const dotExt = path.extname(base);
  return {
    dirname,
    name: dotExt ? base.slice(0, -dotExt.length) : base,
    ext: dotExt.slice(1),
    dotExt,
    fileIndex: position.fileIndex,
    folderIndex: position.folderIndex,
    depth: position.depth,
  };
}

/**
 * Display names of many files at once, for search and filtering where no tree rows exist. Indices follow the name order
 * inside each folder, so they can differ from the tree when it is sorted another way. Files whose pattern fails are left out.
 */
export function computeFileDisplayNames(rootBase: string, files: string[], pattern: string): Map<string, string> {
  const filesByDir = new Map<string, string[]>();
  const childDirs = new Map<string, Set<string>>();
  const rootKey = pathKey(rootBase);

  for (const file of files) {
    const dir = path.dirname(file);
    const dirKey = pathKey(dir);
    const names = filesByDir.get(dirKey) ?? [];
    names.push(path.basename(file));
    filesByDir.set(dirKey, names);

    for (let current = dir; isInside(rootBase, current) && pathKey(current) !== rootKey; current = path.dirname(current)) {
      const parentKey = pathKey(path.dirname(current));
      const siblings = childDirs.get(parentKey) ?? new Set<string>();
      siblings.add(path.basename(current));
      childDirs.set(parentKey, siblings);
      if (path.dirname(current) === current) break;
    }
  }

  const indexOf = (names: Iterable<string>, name: string) => [...names].sort((a, b) => a.localeCompare(b)).indexOf(name);
  const result = new Map<string, string>();
  for (const file of files) {
    const dir = path.dirname(file);
    const dirKey = pathKey(dir);
    const inside = isInside(rootBase, file);
    try {
      const vars = buildDisplayVars('file', file, {
        fileIndex: indexOf(filesByDir.get(dirKey) ?? [], path.basename(file)),
        folderIndex: dirKey === rootKey ? 0 : Math.max(0, indexOf(childDirs.get(pathKey(path.dirname(dir))) ?? [], path.basename(dir))),
        depth: inside ? Math.max(0, relativeTo(rootBase, file).split('/').length - 1) : 0,
      });
      result.set(file, evaluateDisplayName(pattern, vars));
    } catch {
      // the tree reports the failing pattern; here the file keeps its real name
    }
  }
  return result;
}

const compiled = new Map<string, (...values: unknown[]) => unknown>();

function compile(pattern: string) {
  let fn = compiled.get(pattern);
  if (!fn) {
    fn = new Function(...VARIABLE_NAMES, `return \`${pattern}\`;`) as (...values: unknown[]) => unknown;
    compiled.set(pattern, fn);
  }
  return fn;
}

/**
 * Evaluates a display name pattern, a template string whose `${...}` parts are JavaScript expressions.
 * Throws when the pattern is invalid or resolves to an empty text; callers fall back to the real name.
 */
export function evaluateDisplayName(pattern: string, vars: DisplayVars): string {
  const result = compile(pattern)(...VARIABLE_NAMES.map((key) => vars[key]));
  const text = typeof result === 'string' ? result : String(result);
  if (!text.trim()) throw new Error('The pattern resolved to an empty text');
  return text;
}
