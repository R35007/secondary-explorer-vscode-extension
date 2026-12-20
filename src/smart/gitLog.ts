import { execFile } from 'child_process';
import * as path from 'path';
import { CommitInfo, globToRegExp } from './contributors';

const GIT_TIMEOUT_MS = 60_000;
/** Commits scanned per query; keeps memory bounded on very large repositories. */
export const MAX_SCANNED_COMMITS = 200_000;

export type GitResult<T> = { ok: true; value: T } | { ok: false; error: string };

export type MergeMode = 'exclude' | 'include' | 'only';

export interface CommitQuery {
  /** `HEAD`, `--all`, or a branch name. */
  branch: string;
  since?: Date;
  /** Exclusive. */
  until?: Date;
  merges: MergeMode;
  /** Glob matched against the commit subject. */
  messagePattern: string;
}

export interface CommitListing {
  commits: CommitInfo[];
  /** True when the scan stopped at `MAX_SCANNED_COMMITS`. */
  truncated: boolean;
}

export interface ChangedFile {
  /** A, M, D, R, C or T. */
  status: string;
  /** Path relative to the repository root, with forward slashes. */
  path: string;
  /** The previous path of a rename or copy. */
  oldPath?: string;
}

function runGit(cwd: string, args: string[], signal?: AbortSignal, maxBuffer = 64 * 1024 * 1024): Promise<GitResult<string>> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve({ ok: false, error: 'Cancelled' });
    execFile('git', args, { cwd, timeout: GIT_TIMEOUT_MS, windowsHide: true, signal, maxBuffer, encoding: 'utf8' }, (error, stdout, stderr) => {
      if (error) {
        const detail = String(stderr || '').trim() || error.message;
        const missing = (error as NodeJS.ErrnoException).code === 'ENOENT';
        return resolve({ ok: false, error: missing ? 'Git was not found on the PATH.' : detail });
      }
      resolve({ ok: true, value: stdout });
    });
  });
}

/** The top-level folder of the repository that contains `dir`. */
export async function getRepoRoot(dir: string, signal?: AbortSignal): Promise<GitResult<string>> {
  const result = await runGit(dir, ['rev-parse', '--show-toplevel'], signal, 1024 * 1024);
  if (!result.ok) return { ok: false, error: /not a git repository/i.test(result.error) ? `"${dir}" is not inside a Git repository.` : result.error };
  return { ok: true, value: path.normalize(result.value.trim()) };
}

/** Local branch names, with the current branch first. */
export async function listBranches(repo: string, signal?: AbortSignal): Promise<GitResult<string[]>> {
  const result = await runGit(repo, ['for-each-ref', '--format=%(HEAD)%(refname:short)', 'refs/heads'], signal, 4 * 1024 * 1024);
  if (!result.ok) return result;
  const branches = result.value
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => ({ current: line.startsWith('*'), name: line.slice(1).trim() }));
  branches.sort((a, b) => Number(b.current) - Number(a.current) || a.name.localeCompare(b.name));
  return { ok: true, value: branches.map((b) => b.name) };
}

/** A branch name is passed to Git as a revision, so it must not be mistaken for an option. */
export function isSafeBranch(branch: string): boolean {
  return branch === '--all' || (branch.length > 0 && !branch.startsWith('-') && !/[\0\r\n]/.test(branch));
}

export function parseCommitLog(output: string): CommitInfo[] {
  const commits: CommitInfo[] = [];
  for (const record of output.split('\0')) {
    const fields = record.replace(/^\n+/, '').split('\x1f');
    if (fields.length < 5) continue;
    const timeMs = Number(fields[3]) * 1000;
    if (!Number.isFinite(timeMs)) continue;
    commits.push({ sha: fields[0], name: fields[1], email: fields[2], timeMs, subject: fields.slice(4).join('\x1f') });
  }
  return commits;
}

/**
 * Lists commits (newest first) in the timeline whose subject matches the pattern.
 * Only the lower bound is passed to Git: it filters by committer date, which is never earlier than the author date
 * used here, so no commit of the range is lost. The upper bound is applied on the author date afterwards.
 */
export async function listCommits(repo: string, query: CommitQuery, signal?: AbortSignal): Promise<GitResult<CommitListing>> {
  if (!isSafeBranch(query.branch)) return { ok: false, error: `Invalid branch "${query.branch}".` };
  const args = ['log', query.branch, '--no-color', '-z', `--max-count=${MAX_SCANNED_COMMITS}`, '--format=%H%x1f%aN%x1f%aE%x1f%at%x1f%s'];
  if (query.merges === 'exclude') args.push('--no-merges');
  if (query.merges === 'only') args.push('--merges');
  if (query.since) args.push(`--since=${query.since.toISOString()}`);
  args.push('--');

  const result = await runGit(repo, args, signal);
  if (!result.ok) {
    return {
      ok: false,
      error: /unknown revision|bad revision|does not have any commits/i.test(result.error)
        ? 'This repository has no commits on the selected branch.'
        : result.error,
    };
  }

  const matcher = globToRegExp(query.messagePattern);
  const sinceMs = query.since?.getTime() ?? -Infinity;
  const untilMs = query.until?.getTime() ?? Infinity;
  const scanned = parseCommitLog(result.value);
  const commits = scanned.filter((c) => c.timeMs >= sinceMs && c.timeMs < untilMs && (!matcher || matcher.test(c.subject)));
  return { ok: true, value: { commits, truncated: scanned.length >= MAX_SCANNED_COMMITS } };
}

export function parseNameStatus(output: string): ChangedFile[] {
  const parts = output.split('\0');
  const files: ChangedFile[] = [];
  for (let i = 0; i < parts.length; i++) {
    const status = parts[i].replace(/^\n+/, '');
    if (!status) continue;
    const letter = status[0];
    if (letter === 'R' || letter === 'C') {
      const oldPath = parts[i + 1];
      const newPath = parts[i + 2];
      i += 2;
      if (oldPath && newPath) files.push({ status: letter, path: newPath, oldPath });
    } else {
      const filePath = parts[++i];
      if (filePath) files.push({ status: letter, path: filePath });
    }
  }
  return files;
}

/** Files changed by a commit. A merge commit is compared with its first parent. */
export async function listCommitFiles(repo: string, sha: string, signal?: AbortSignal): Promise<GitResult<ChangedFile[]>> {
  if (!/^[0-9a-f]{4,64}$/i.test(sha)) return { ok: false, error: `Invalid commit "${sha}".` };
  const result = await runGit(
    repo,
    ['show', '--no-color', '--format=', '--name-status', '-z', '-M', '-m', '--first-parent', sha, '--'],
    signal,
    16 * 1024 * 1024,
  );
  if (!result.ok) return result;
  return { ok: true, value: parseNameStatus(result.value) };
}

/** The content of a file in a commit. Use the parent commit (`sha^`) to read a file the commit deleted. */
export async function readFileAtRevision(repo: string, revision: string, filePath: string, signal?: AbortSignal): Promise<GitResult<string>> {
  if (!/^[0-9a-f]{4,64}\^?$/i.test(revision)) return { ok: false, error: `Invalid commit "${revision}".` };
  return runGit(repo, ['show', '--no-color', `${revision}:${filePath.replace(/\\/g, '/')}`], signal, 32 * 1024 * 1024);
}
