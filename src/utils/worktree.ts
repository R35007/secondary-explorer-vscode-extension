import { execFile } from 'child_process';
import * as fsx from 'fs-extra';
import * as path from 'path';
import { pathKey } from '../smart/pathUtil';

const GIT_TIMEOUT_MS = 10_000;
// Deleting a large working folder (for example with node_modules) can take a while
const REMOVE_TIMEOUT_MS = 10 * 60_000;

export interface Worktree {
  path: string;
  /** Short branch name; undefined for a detached HEAD. */
  branch?: string;
  /** Abbreviated commit the worktree is on. */
  head?: string;
  bare: boolean;
  prunable: boolean;
  locked: boolean;
  /** The main worktree (listed first by git); it cannot be removed. */
  main: boolean;
}

/** Parses the output of `git worktree list --porcelain`. */
export function parseWorktreeList(output: string): Worktree[] {
  const worktrees: Worktree[] = [];
  let current: Worktree | undefined;
  for (const line of output.split(/\r?\n/)) {
    if (!line.trim()) {
      current = undefined;
      continue;
    }
    const space = line.indexOf(' ');
    const key = space === -1 ? line : line.slice(0, space);
    const value = space === -1 ? '' : line.slice(space + 1);
    if (key === 'worktree') {
      current = { path: value, bare: false, prunable: false, locked: false, main: worktrees.length === 0 };
      worktrees.push(current);
    } else if (current) {
      if (key === 'HEAD') current.head = value.slice(0, 7);
      else if (key === 'branch') current.branch = value.replace(/^refs\/heads\//, '');
      else if (key === 'bare') current.bare = true;
      else if (key === 'prunable') current.prunable = true;
      else if (key === 'locked') current.locked = true;
    }
  }
  return worktrees;
}

function runGit(cwd: string, args: string[], timeout = GIT_TIMEOUT_MS): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('git', args, { cwd, timeout, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) return reject(new Error(stderr.trim() || error.message));
      resolve(stdout);
    });
  });
}

/** Top-level folder of the repository or worktree containing `dir`; rejects when `dir` is not inside one. */
export async function getRepoRoot(dir: string): Promise<string> {
  return (await runGit(dir, ['rev-parse', '--show-toplevel'])).trim();
}

/** Whether `dir` is itself the top-level folder of a repository or worktree. */
export async function isRepoRoot(dir: string): Promise<boolean> {
  try {
    return pathKey(path.resolve(await getRepoRoot(dir))) === pathKey(path.resolve(dir));
  } catch {
    return false;
  }
}

/** Whether `dir` has its own `.git` entry, which makes it the root of a repository or of a linked worktree. */
export function hasGitEntry(dir: string): boolean {
  return fsx.existsSync(path.join(dir, '.git'));
}

/** A `paths` entry for `folder`: a worktree folder when it is the root of a Git repository, otherwise `entry` unchanged. */
export async function toPathEntry<T extends string>(folder: string, entry: T): Promise<T | { basePath: T; worktree: true }> {
  return (await isRepoRoot(folder)) ? { basePath: entry, worktree: true } : entry;
}

/** Usable worktrees of the repository containing `dir`: bare and prunable (missing folder) entries are left out. */
export async function listWorktrees(dir: string): Promise<Worktree[]> {
  const worktrees = parseWorktreeList(await runGit(dir, ['worktree', 'list', '--porcelain']));
  return worktrees.filter((w) => !w.bare && !w.prunable);
}

export async function addWorktree(dir: string, folder: string, branch: string, createBranch: boolean): Promise<void> {
  await runGit(dir, createBranch ? ['worktree', 'add', '-b', branch, folder] : ['worktree', 'add', folder, branch]);
}

export async function pruneWorktrees(dir: string): Promise<void> {
  await runGit(dir, ['worktree', 'prune']);
}

/** Removes the worktree folder at `target`; `dir` must be a different working folder of the same repository. Rejects when the worktree has local changes unless `force` is set. */
export async function removeWorktree(dir: string, target: string, force = false): Promise<void> {
  await runGit(dir, force ? ['worktree', 'remove', '--force', target] : ['worktree', 'remove', target], REMOVE_TIMEOUT_MS);
}

/** Local branches that are not checked out in any worktree. */
export async function listFreeBranches(dir: string): Promise<string[]> {
  const [branches, worktrees] = await Promise.all([
    runGit(dir, ['for-each-ref', '--format=%(refname:short)', 'refs/heads']),
    listWorktrees(dir),
  ]);
  const used = new Set(worktrees.map((w) => w.branch));
  return branches
    .split(/\r?\n/)
    .map((b) => b.trim())
    .filter((b) => b && !used.has(b));
}

/** Folder holding the repository data of a working folder: `.git` itself, or the target of a worktree's `.git` file. */
export function resolveGitDir(dir: string): string | undefined {
  const dotGit = path.join(dir, '.git');
  try {
    const stat = fsx.statSync(dotGit);
    if (stat.isDirectory()) return dotGit;
    const match = /^gitdir:\s*(.+)$/m.exec(fsx.readFileSync(dotGit, 'utf8'));
    return match ? path.resolve(dir, match[1].trim()) : undefined;
  } catch {
    return undefined;
  }
}

/** The repository data shared by every worktree (the main `.git` folder). */
export function resolveCommonGitDir(dir: string): string | undefined {
  const gitDir = resolveGitDir(dir);
  if (!gitDir) return undefined;
  try {
    return path.resolve(gitDir, fsx.readFileSync(path.join(gitDir, 'commondir'), 'utf8').trim());
  } catch {
    return gitDir;
  }
}

/** Current branch of a working folder read from `HEAD` without starting Git; a detached HEAD gives its short hash. */
export function readCurrentBranch(dir: string): string | undefined {
  const gitDir = resolveGitDir(dir);
  if (!gitDir) return undefined;
  try {
    const head = fsx.readFileSync(path.join(gitDir, 'HEAD'), 'utf8').trim();
    const ref = /^ref:\s*refs\/heads\/(.+)$/.exec(head);
    if (ref) return ref[1];
    return /^[0-9a-f]{7,}$/i.test(head) ? head.slice(0, 7) : undefined;
  } catch {
    return undefined;
  }
}
