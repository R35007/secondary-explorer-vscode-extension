import * as fs from 'fs';
import { passesFilters, pathKey, relativeTo } from '../pathUtil';
import { runPool } from '../pool';
import { QueryContext, SmartDeps, SmartQuery, SmartResult, SmartRoot } from '../types';
import { finish } from './common';

const MAX_GIT_RESULTS = 2000;

async function runGitQuery(kind: 'staged' | 'unstaged' | 'conflicts', root: SmartRoot, deps: SmartDeps, ctx: QueryContext) {
  const outcome = await deps.git.getChanges(kind, ctx.force);
  if (ctx.signal.aborted) return { status: 'aborted' as const };
  if (outcome.status === 'unavailable') return outcome;

  const seen = new Map<string, SmartResult>();
  for (const change of outcome.changes) {
    if (change.deleted || !passesFilters(root, change.filePath)) continue;
    const key = pathKey(change.filePath);
    const existing = seen.get(key);
    // a file can appear in several repositories/groups; keep the first and merge distinct statuses
    if (existing) {
      if (!existing.detail?.split(', ').includes(change.status)) existing.detail = `${existing.detail}, ${change.status}`;
    } else {
      seen.set(key, { filePath: change.filePath, detail: change.status });
    }
  }

  // Git may report files that no longer exist or directories (e.g. untracked folders)
  const candidates = [...seen.values()];
  const keep: boolean[] = new Array(candidates.length).fill(false);
  await runPool(
    candidates.length,
    8,
    async (i) => {
      try {
        const stats = await fs.promises.stat(candidates[i].filePath);
        if (stats.isFile()) {
          keep[i] = true;
          candidates[i].mtimeMs = stats.mtimeMs;
          candidates[i].size = stats.size;
        }
      } catch {}
    },
    () => ctx.signal.aborted,
  );

  const results = candidates
    .filter((_, i) => keep[i])
    .sort((a, b) => relativeTo(root.basePath, a.filePath).localeCompare(relativeTo(root.basePath, b.filePath)));
  const truncated = results.length > MAX_GIT_RESULTS;
  return finish(ctx, truncated ? results.slice(0, MAX_GIT_RESULTS) : results, truncated);
}

export const gitUnStagedChangesQuery: SmartQuery<'gitUnStagedChanges'> = {
  kind: 'gitUnStagedChanges',
  run: (root, _cfg, deps, ctx) => runGitQuery('unstaged', root, deps, ctx),
};

export const gitStagedChangesQuery: SmartQuery<'gitStagedChanges'> = {
  kind: 'gitStagedChanges',
  run: (root, _cfg, deps, ctx) => runGitQuery('staged', root, deps, ctx),
};

/** Unresolved merge conflicts only; they are not part of the unstaged changes list. */
export const gitConflictsQuery: SmartQuery<'gitConflicts'> = {
  kind: 'gitConflicts',
  run: (root, _cfg, deps, ctx) => runGitQuery('conflicts', root, deps, ctx),
};
