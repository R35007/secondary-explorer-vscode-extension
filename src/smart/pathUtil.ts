import micromatch from 'micromatch';
import { isCaseInsensitiveFileSystem } from '../constants';

/** Pure (vscode-free) path comparison key: forward slashes, no trailing slash, case-folded on win32/darwin. */
export function pathKey(p: string): string {
  let s = p.replace(/\\/g, '/');
  while (s.length > 1 && s.endsWith('/') && !/^[A-Za-z]:\/$/.test(s)) s = s.slice(0, -1);
  return isCaseInsensitiveFileSystem ? s.toLowerCase() : s;
}

export function isInside(parent: string, child: string): boolean {
  const p = pathKey(parent);
  const c = pathKey(child);
  return c === p || c.startsWith(p.endsWith('/') ? p : p + '/');
}

/** Slash-separated path of `filePath` relative to `root`; returns the normalized input when it is outside the root. */
export function relativeTo(root: string, filePath: string): string {
  const r = root.replace(/\\/g, '/').replace(/\/+$/, '');
  const f = filePath.replace(/\\/g, '/');
  return pathKey(f).startsWith(pathKey(r) + '/') ? f.slice(r.length + 1) : f;
}

/** Tests the path and every ancestor prefix, so `**\/node_modules` also excludes files inside it. */
export function isExcluded(relPath: string, exclude: string[]): boolean {
  if (!exclude.length) return false;
  const parts = relPath.replace(/\\/g, '/').split('/').filter(Boolean);
  for (let i = 1; i <= parts.length; i++) {
    if (micromatch.isMatch(parts.slice(0, i).join('/'), exclude, { dot: true, nocase: isCaseInsensitiveFileSystem })) return true;
  }
  return false;
}

/** Every path is included when `include` is empty; otherwise the path or one of its parent folders must match, so an included folder brings its contents. */
export function isIncluded(relPath: string, include: string[]): boolean {
  if (!include.length) return true;
  const parts = relPath.replace(/\\/g, '/').split('/').filter(Boolean);
  for (let i = parts.length; i >= 1; i--) {
    if (micromatch.isMatch(parts.slice(0, i).join('/'), include, { dot: true, nocase: isCaseInsensitiveFileSystem })) return true;
  }
  return false;
}

/** Include is applied first, then exclude removes whatever it matches from what is left. */
export function passesIncludeExclude(relPath: string, include: string[], exclude: string[]): boolean {
  return isIncluded(relPath, include) && !isExcluded(relPath, exclude);
}

/** Include/exclude check for an absolute path inside a smart root. */
export function passesFilters(root: { basePath: string; include: string[]; exclude: string[] }, filePath: string): boolean {
  if (!isInside(root.basePath, filePath)) return false;
  const rel = relativeTo(root.basePath, filePath);
  if (/(^|\/)\.git(\/|$)/.test(rel)) return false;
  return !isExcluded(rel, root.exclude) && isIncluded(rel, root.include);
}
