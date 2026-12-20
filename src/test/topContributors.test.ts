import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { aggregateContributors, CommitInfo, globToRegExp } from '../smart/contributors';
import { describeRange, resolveTimeline } from '../smart/timeline';

const day = (y: number, m: number, d: number) => new Date(y, m - 1, d);
const range = (id: Parameters<typeof resolveTimeline>[0], now: Date, weekStart?: 'monday' | 'sunday') =>
  describeRange(resolveTimeline(id, now, weekStart));

describe('resolveTimeline', () => {
  // Wednesday 2026-05-13
  const now = day(2026, 5, 13);

  it('starts weeks on Monday or Sunday', () => {
    assert.equal(range('thisWeek', now), '2026-05-11 to 2026-05-17');
    assert.equal(range('lastWeek', now), '2026-05-04 to 2026-05-10');
    assert.equal(range('thisWeek', now, 'sunday'), '2026-05-10 to 2026-05-16');
  });

  it('resolves months and years', () => {
    assert.equal(range('thisMonth', now), '2026-05-01 to 2026-05-31');
    assert.equal(range('lastMonth', day(2026, 1, 15)), '2025-12-01 to 2025-12-31');
    assert.equal(range('thisYear', now), '2026-01-01 to 2026-12-31');
    assert.equal(range('lastYear', now), '2025-01-01 to 2025-12-31');
  });

  it('resolves calendar quarters, wrapping into the previous year', () => {
    assert.equal(range('thisQuarter', now), '2026-04-01 to 2026-06-30');
    assert.equal(range('lastQuarter', now), '2026-01-01 to 2026-03-31');
    assert.equal(range('lastQuarter', day(2026, 2, 1)), '2025-10-01 to 2025-12-31');
    assert.equal(range('thisYearQ4', now), '2026-10-01 to 2026-12-31');
    assert.equal(range('lastYearQ2', now), '2025-04-01 to 2025-06-30');
  });

  it('has no bounds for all time', () => {
    assert.deepEqual(resolveTimeline('allTime', now), {});
    assert.equal(describeRange({}), 'all time');
  });
});

describe('globToRegExp', () => {
  it('matches everything for * and an empty pattern', () => {
    assert.equal(globToRegExp('*'), undefined);
    assert.equal(globToRegExp(' '), undefined);
  });

  it('is case-insensitive and anchored', () => {
    const fix = globToRegExp('fix*')!;
    assert.ok(fix.test('Fix login bug'));
    assert.ok(!fix.test('prefix fix'));
    assert.ok(globToRegExp('*login*')!.test('Fix Login bug'));
    assert.ok(globToRegExp('v1.?')!.test('v1.2'));
    assert.ok(!globToRegExp('v1.?')!.test('v1x2'));
  });
});

describe('aggregateContributors', () => {
  const commit = (sha: string, name: string, email: string, timeMs: number): CommitInfo => ({
    sha,
    name,
    email,
    timeMs,
    subject: `commit ${sha}`,
  });

  it('groups by email across name variants and ignores email case', () => {
    const summary = aggregateContributors(
      [
        commit('1', 'Ann Lee', 'ann@example.com', 1),
        commit('2', 'A. Lee', 'ANN@example.com', 2),
        commit('3', 'Ann Lee', 'ann@example.com', 3),
        commit('4', 'Bob', 'bob@example.com', 4),
      ],
      5,
    );
    assert.equal(summary.totalCommits, 4);
    assert.equal(summary.totalContributors, 2);
    const [ann, bob] = summary.contributors;
    assert.equal(ann.count, 3);
    assert.deepEqual(ann.names, ['Ann Lee', 'A. Lee']);
    assert.deepEqual(
      ann.commits.map((c) => c.sha),
      ['3', '2', '1'],
    );
    assert.equal(bob.count, 1);
  });

  it('orders by commit count and keeps only the requested level', () => {
    const commits = [
      ...['a', 'b'].map((s, i) => commit(s, 'A', 'a@x.io', i)),
      ...['c', 'd', 'e'].map((s, i) => commit(s, 'B', 'b@x.io', i)),
      commit('f', 'C', 'c@x.io', 9),
    ];
    const summary = aggregateContributors(commits, 2);
    assert.deepEqual(
      summary.contributors.map((c) => c.email),
      ['b@x.io', 'a@x.io'],
    );
    assert.equal(summary.totalContributors, 3);
  });

  describe('contributor filter', () => {
    const commits = [
      ...['a', 'b', 'c'].map((s, i) => commit(s, 'Ann', 'ann@x.io', i)),
      ...['d', 'e'].map((s, i) => commit(s, 'Bob', 'bob@x.io', i)),
      commit('f', 'dependabot[bot]', 'bot@x.io', 9),
    ];
    const emails = (filter: { include?: string[]; exclude?: string[] }, level = 5) =>
      aggregateContributors(commits, level, filter).contributors.map((c) => c.email);

    it('includes everyone by default', () => {
      assert.deepEqual(emails({}), ['ann@x.io', 'bob@x.io', 'bot@x.io']);
      assert.deepEqual(emails({ include: [], exclude: [] }), ['ann@x.io', 'bob@x.io', 'bot@x.io']);
    });

    it('keeps only the included contributors, by email or name, ignoring case and honoring wildcards', () => {
      assert.deepEqual(emails({ include: ['BOB@x.io'] }), ['bob@x.io']);
      assert.deepEqual(emails({ include: ['ann'] }), ['ann@x.io']);
      assert.deepEqual(emails({ include: ['*@x.io'] }), ['ann@x.io', 'bob@x.io', 'bot@x.io']);
    });

    it('lets exclude win over include', () => {
      assert.deepEqual(emails({ include: ['ann@x.io', 'bob@x.io'], exclude: ['ann@x.io'] }), ['bob@x.io']);
      assert.deepEqual(emails({ exclude: ['*[bot]*'] }), ['ann@x.io', 'bob@x.io']);
    });

    it('applies the level and totals after filtering', () => {
      const summary = aggregateContributors(commits, 1, { exclude: ['ann@x.io'] });
      assert.deepEqual(
        summary.contributors.map((c) => c.email),
        ['bob@x.io'],
      );
      assert.equal(summary.totalContributors, 2);
      assert.equal(summary.totalCommits, 3);
    });
  });
});
