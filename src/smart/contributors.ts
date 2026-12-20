export interface CommitInfo {
  sha: string;
  name: string;
  email: string;
  /** Author date in epoch ms. */
  timeMs: number;
  subject: string;
}

export interface Contributor {
  /** Lower-case identity used for grouping. */
  key: string;
  email: string;
  /** Every name used with this email, the most used first. */
  names: string[];
  count: number;
  firstMs: number;
  lastMs: number;
  /** Newest first. */
  commits: CommitInfo[];
}

export interface ContributorSummary {
  contributors: Contributor[];
  totalCommits: number;
  totalContributors: number;
}

/**
 * Turns a glob into a case-insensitive regular expression that must match the whole text.
 * `*` matches any text (also across `/`) and `?` one character. Returns undefined when the glob matches everything.
 */
export function globToRegExp(glob: string): RegExp | undefined {
  const pattern = glob.trim();
  if (!pattern || /^\*+$/.test(pattern)) return undefined;
  const source = pattern
    .split('')
    .map((ch) => (ch === '*' ? '.*' : ch === '?' ? '.' : ch.replace(/[.+^${}()|[\]\\]/g, '\\$&')))
    .join('');
  return new RegExp(`^${source}$`, 'is');
}

export function identityKey(commit: Pick<CommitInfo, 'email' | 'name'>): string {
  const email = commit.email.trim().toLowerCase();
  return email || `name:${commit.name.trim().toLowerCase()}`;
}

export interface ContributorFilter {
  include?: readonly string[];
  exclude?: readonly string[];
}

const matchesAny = (patterns: readonly string[], values: readonly string[]) =>
  patterns.some((pattern) => {
    const regex = globToRegExp(pattern);
    return !regex || values.some((value) => regex.test(value));
  });

/** True when a contributor passes the filter. Patterns are case-insensitive globs tried on the email and every name; exclude wins over include. */
export function isContributorAllowed(identity: { email: string; names: readonly string[] }, filter: ContributorFilter = {}): boolean {
  const values = [identity.email, ...identity.names].filter(Boolean);
  if (filter.exclude?.length && matchesAny(filter.exclude, values)) return false;
  return !filter.include?.length || matchesAny(filter.include, values);
}

/**
 * Groups commits by author email (names may differ), drops filtered-out contributors, orders the groups by commit count and keeps the first `level`.
 * The totals only count contributors that pass the filter.
 */
export function aggregateContributors(commits: readonly CommitInfo[], level: number, filter?: ContributorFilter): ContributorSummary {
  const groups = new Map<string, { email: string; names: Map<string, number>; commits: CommitInfo[] }>();
  for (const commit of commits) {
    const key = identityKey(commit);
    let group = groups.get(key);
    if (!group) {
      group = { email: commit.email.trim(), names: new Map(), commits: [] };
      groups.set(key, group);
    }
    group.commits.push(commit);
    const name = commit.name.trim();
    if (name) group.names.set(name, (group.names.get(name) ?? 0) + 1);
  }

  const all: Contributor[] = [...groups]
    .filter(([, group]) => isContributorAllowed({ email: group.email, names: [...group.names.keys()] }, filter))
    .map(([key, group]) => {
      const sorted = [...group.commits].sort((a, b) => b.timeMs - a.timeMs);
      return {
        key,
        email: group.email,
        names: [...group.names].sort((a, b) => b[1] - a[1]).map(([name]) => name),
        count: sorted.length,
        firstMs: sorted[sorted.length - 1].timeMs,
        lastMs: sorted[0].timeMs,
        commits: sorted,
      };
    });
  all.sort((a, b) => b.count - a.count || b.lastMs - a.lastMs || a.key.localeCompare(b.key));

  return {
    contributors: all.slice(0, Math.max(1, level)),
    totalCommits: all.reduce((sum, contributor) => sum + contributor.count, 0),
    totalContributors: all.length,
  };
}

export function contributorLabel(contributor: Pick<Contributor, 'names' | 'email'>): string {
  return contributor.names.join(', ') || contributor.email || 'Unknown';
}
