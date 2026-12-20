import { SmartDeps, SmartKind, SmartQuery, SmartRoot, QueryContext, QueryOutcome, ResolvedSmart } from '../types';
import { clipboardHistoryQuery } from './clipboardHistory';
import { containsQuery } from './contains';
import { gitConflictsQuery, gitStagedChangesQuery, gitUnStagedChangesQuery } from './git';
import { largerThanQuery } from './largerThan';
import { missingCompanionQuery } from './missingCompanion';
import { olderThanQuery } from './olderThan';
import { recentlyCreatedQuery } from './recentlyCreated';
import { recentlyModifiedQuery } from './recentlyModified';
import { recentlyOpenedQuery } from './recentlyOpened';
import { topContributorsQuery } from './topContributors';

/** Typed so that adding a `SmartKind` without a query is a compile error. */
const registry: { [K in SmartKind]: SmartQuery<K> } = {
  recentlyModified: recentlyModifiedQuery,
  recentlyOpened: recentlyOpenedQuery,
  gitUnStagedChanges: gitUnStagedChangesQuery,
  gitStagedChanges: gitStagedChangesQuery,
  gitConflicts: gitConflictsQuery,
  contains: containsQuery,
  largerThan: largerThanQuery,
  recentlyCreated: recentlyCreatedQuery,
  olderThan: olderThanQuery,
  missingCompanion: missingCompanionQuery,
  topContributors: topContributorsQuery,
  clipboardHistory: clipboardHistoryQuery,
};

export function runSmartQuery(root: SmartRoot, cfg: ResolvedSmart, deps: SmartDeps, ctx: QueryContext): Promise<QueryOutcome> {
  const query = registry[cfg.kind] as SmartQuery<typeof cfg.kind>;
  return query.run(root, cfg as never, deps, ctx);
}
