import fsx from 'fs-extra';
import path from 'path';
import { pathKey } from '../smart/pathUtil';

export const GIT_REPOS_KIND = 'gitRepos';
export const DEFAULT_GIT_REPOS_DEPTH = 5;
export const MAX_GIT_REPOS_DEPTH = 20;

const SKIPPED_FOLDERS = new Set(['node_modules', 'dist', 'build', 'out']);

/** The `smart` setting of a Git Repos entry; `basePath` of the entry is the repository that is currently shown. */
export interface GitReposConfig {
  kind: typeof GIT_REPOS_KIND;
  /** Folder that is searched for Git repositories. */
  gitBaseFolders: string;
  /** How many folder levels below `gitBaseFolders` are searched. */
  maxDepth?: number;
}

export interface GitRepo {
  path: string;
  name: string;
  /** Path relative to the searched folder; `.` when the searched folder is itself a repository. */
  relPath: string;
}

export function isGitReposConfig(raw: unknown): raw is GitReposConfig {
  return !!raw && typeof raw === 'object' && !Array.isArray(raw) && (raw as { kind?: unknown }).kind === GIT_REPOS_KIND;
}

export function resolveMaxDepth(raw: unknown): number {
  return typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 ? Math.min(raw, MAX_GIT_REPOS_DEPTH) : DEFAULT_GIT_REPOS_DEPTH;
}

/** Whether `dir` holds a `.git` folder, which makes it a main repository. A `.git` file marks a linked worktree or a submodule. */
async function gitEntryKind(dir: string): Promise<'repo' | 'linked' | undefined> {
  try {
    return (await fsx.stat(path.join(dir, '.git'))).isDirectory() ? 'repo' : 'linked';
  } catch {
    return undefined;
  }
}

/**
 * Finds the main Git repositories below `root`, in file system order. Linked worktrees and submodules are left out,
 * and a repository's own folders are not searched for further repositories.
 */
export async function scanGitRepos(root: string, maxDepth = DEFAULT_GIT_REPOS_DEPTH): Promise<GitRepo[]> {
  const visit = async (dir: string, depth: number): Promise<GitRepo[]> => {
    const kind = await gitEntryKind(dir);
    if (kind === 'repo') return [{ path: dir, name: path.basename(dir), relPath: path.relative(root, dir).replace(/\\/g, '/') || '.' }];
    if (kind === 'linked' || depth >= maxDepth) return [];

    let entries: fsx.Dirent[];
    try {
      entries = await fsx.readdir(dir, { withFileTypes: true });
    } catch {
      return [];
    }
    // Symbolic links are not followed
    const folders = entries.filter((e) => e.isDirectory() && !e.name.startsWith('.') && !SKIPPED_FOLDERS.has(e.name));
    const found = await Promise.all(folders.map((e) => visit(path.join(dir, e.name), depth + 1)));
    return found.flat();
  };
  return visit(root, 0);
}

const cache = new Map<string, Promise<GitRepo[]>>();

/** `scanGitRepos` with the result kept in memory until `refresh` is set. */
export function getGitRepos(root: string, maxDepth: number, refresh = false): Promise<GitRepo[]> {
  const key = `${pathKey(root)}|${maxDepth}`;
  let repos = cache.get(key);
  if (!repos || refresh) {
    repos = scanGitRepos(root, maxDepth);
    cache.set(key, repos);
  }
  return repos;
}
