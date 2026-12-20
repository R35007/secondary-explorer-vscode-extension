import { aggregateContributors } from '../contributors';
import { getRepoRoot, listCommits } from '../gitLog';
import { describeRange, resolveTimeline } from '../timeline';
import { SmartQuery } from '../types';

export const topContributorsQuery: SmartQuery<'topContributors'> = {
  kind: 'topContributors',
  async run(root, cfg, deps, ctx) {
    const repo = await getRepoRoot(root.basePath, ctx.signal);
    if (ctx.signal.aborted) return { status: 'aborted' };
    if (!repo.ok) return { status: 'unavailable', reason: repo.error };

    const range = resolveTimeline(cfg.timeline, new Date(deps.now()), cfg.weekStartsOn);
    const listing = await listCommits(
      repo.value,
      { branch: cfg.branch, since: range.since, until: range.until, merges: cfg.merges, messagePattern: cfg.messagePattern },
      ctx.signal,
    );
    if (ctx.signal.aborted) return { status: 'aborted' };
    if (!listing.ok) return { status: 'unavailable', reason: listing.error };

    const summary = aggregateContributors(listing.value.commits, cfg.level, { include: cfg.includeContributors, exclude: cfg.excludeContributors });
    const notes = listing.value.truncated ? ['Only the most recent commits were scanned; counts may be incomplete.'] : [];
    return {
      status: 'ok',
      results: [],
      truncated: false,
      notes,
      contributors: { repoRoot: repo.value, summary, rangeLabel: describeRange(range) },
    };
  },
};
