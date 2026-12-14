import { runPool } from '../pool';
import { scanFiles } from '../scan';
import { TopN } from '../topN';
import { SmartQuery } from '../types';
import { byCreatedDesc, CreatedResult, finish, loadIgnore, scanNotes } from './common';

/** With `useGitHistory`, only this many of the newest candidates are verified against Git (one `git log` each). */
const GIT_CANDIDATE_CAP = 300;
const GIT_CONCURRENCY = 4;

/** Creation time from file-system metadata. Birthtime is 0 or missing on some Linux file systems, so fall back to the oldest other timestamp. */
export function createdTime(stats: { birthtimeMs: number; ctimeMs: number; mtimeMs: number }, now: number) {
  if (stats.birthtimeMs > 0 && stats.birthtimeMs <= now) return { createdMs: stats.birthtimeMs, approximate: false };
  const fallback = Math.min(...[stats.ctimeMs, stats.mtimeMs].filter((t) => t > 0 && t <= now));
  return { createdMs: Number.isFinite(fallback) ? fallback : 0, approximate: true };
}

function describeCreated(createdMs: number, approximate: boolean, fromGit: boolean): string {
  const when = new Date(createdMs).toLocaleString();
  return fromGit ? `Added in Git ${when}` : `Created ${when}${approximate ? ' (approximate)' : ''}`;
}

export const recentlyCreatedQuery: SmartQuery<'recentlyCreated'> = {
  kind: 'recentlyCreated',
  async run(root, cfg, deps, ctx) {
    const now = deps.now();
    const cutoff = now - cfg.sinceMs;
    const gitignore = await loadIgnore(root, cfg, ctx);
    const capacity = cfg.useGitHistory ? GIT_CANDIDATE_CAP : cfg.limit;
    const top = new TopN<CreatedResult>(capacity, byCreatedDesc);
    const summary = await scanFiles(root, { signal: ctx.signal, gitignore }, ({ filePath, stats }) => {
      const { createdMs, approximate } = createdTime(stats, now);
      if (createdMs < cutoff || createdMs <= 0) return;
      top.add({
        filePath,
        mtimeMs: stats.mtimeMs,
        size: stats.size,
        createdMs,
        approximate,
        detail: describeCreated(createdMs, approximate, false),
      });
    });
    const notes = scanNotes(summary);
    let candidates = top.toArray();
    let truncated = top.truncated;

    if (cfg.useGitHistory && candidates.length) {
      // checkouts and clones reset birthtime, so a tracked file is "created" when Git first added it
      await runPool(
        candidates.length,
        GIT_CONCURRENCY,
        async (i) => {
          const addedMs = await deps.gitCreatedAt(candidates[i].filePath, ctx.signal);
          if (addedMs === undefined) return;
          candidates[i].createdMs = addedMs;
          candidates[i].detail = describeCreated(addedMs, false, true);
        },
        () => ctx.signal.aborted,
      );
      candidates = candidates.filter((c) => c.createdMs >= cutoff).sort(byCreatedDesc);
      if (top.truncated) notes.push(`Git history was checked for the ${GIT_CANDIDATE_CAP} most recently created files.`);
      if (candidates.length > cfg.limit) {
        candidates = candidates.slice(0, cfg.limit);
        truncated = true;
      } else {
        truncated = false;
      }
    }
    return finish(
      ctx,
      candidates.map(({ filePath, mtimeMs, size, detail }) => ({ filePath, mtimeMs, size, detail })),
      truncated,
      notes,
    );
  },
};
