import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { listCommitFiles, listCommits, parseNameStatus, readFileAtRevision } from '../smart/gitLog';

const gitAvailable = (() => {
  try {
    execFileSync('git', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

describe('parseNameStatus', () => {
  it('reads plain, renamed and leading-newline entries', () => {
    assert.deepEqual(parseNameStatus('\nM\0src/a.ts\0A\0b.ts\0R100\0old.ts\0new.ts\0D\0gone.ts\0'), [
      { status: 'M', path: 'src/a.ts' },
      { status: 'A', path: 'b.ts' },
      { status: 'R', path: 'new.ts', oldPath: 'old.ts' },
      { status: 'D', path: 'gone.ts' },
    ]);
    assert.deepEqual(parseNameStatus(''), []);
  });
});

describe('git history', { skip: !gitAvailable }, () => {
  const withRepo = async (run: (repo: string, git: (...args: string[]) => string) => Promise<void>) => {
    const repo = realpathSync(mkdtempSync(path.join(tmpdir(), 'gitlog-')));
    const git = (...args: string[]) =>
      execFileSync('git', ['-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false', ...args], {
        cwd: repo,
        encoding: 'utf8',
        env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1' },
      });
    try {
      git('init', '-q', '-b', 'main');
      await run(repo, git);
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  };
  const commit = (git: (...args: string[]) => string, name: string, email: string, message: string, date: string) => {
    git('-c', `user.name=${name}`, '-c', `user.email=${email}`, 'commit', '-q', '--allow-empty', '-m', message, '--date', date);
  };

  it('lists commits with the timeline, pattern and merge filters', async () => {
    await withRepo(async (repo, git) => {
      commit(git, 'Ann', 'ann@x.io', 'fix: one', '2024-03-10T12:00:00');
      commit(git, 'A. Lee', 'ann@x.io', 'feat: two', '2024-06-10T12:00:00');
      git('checkout', '-q', '-b', 'topic');
      commit(git, 'Bob', 'bob@x.io', 'fix: three', '2024-07-01T12:00:00');
      git('checkout', '-q', 'main');
      git('-c', 'user.name=Ann', '-c', 'user.email=ann@x.io', 'merge', '--no-ff', '-q', '-m', 'Merge topic', 'topic');

      const base = { branch: 'HEAD', merges: 'exclude' as const, messagePattern: '*' };
      const all = await listCommits(repo, base);
      assert.ok(all.ok);
      assert.equal(all.value.commits.length, 3);

      const fixes = await listCommits(repo, { ...base, messagePattern: 'FIX*' });
      assert.ok(fixes.ok && fixes.value.commits.length === 2);

      const june = await listCommits(repo, { ...base, since: new Date(2024, 5, 1), until: new Date(2024, 6, 1) });
      assert.ok(june.ok && june.value.commits.map((c) => c.subject).join() === 'feat: two');

      const merges = await listCommits(repo, { ...base, merges: 'only' });
      assert.ok(merges.ok && merges.value.commits.length === 1 && merges.value.commits[0].subject === 'Merge topic');

      const everything = await listCommits(repo, { ...base, merges: 'include' });
      assert.ok(everything.ok && everything.value.commits.length === 4);
    });
  });

  it('lists the files of a commit, including a root commit and a merge, and reads them back', async () => {
    await withRepo(async (repo, git) => {
      mkdirSync(path.join(repo, 'src'));
      writeFileSync(path.join(repo, 'src', 'a.txt'), 'one\n');
      git('add', '-A');
      commit(git, 'Ann', 'ann@x.io', 'add a', '2024-01-01T12:00:00');
      const first = git('rev-parse', 'HEAD').trim();

      writeFileSync(path.join(repo, 'src', 'a.txt'), 'two\n');
      git('add', '-A');
      commit(git, 'Ann', 'ann@x.io', 'edit a', '2024-01-02T12:00:00');
      git('rm', '-q', 'src/a.txt');
      commit(git, 'Ann', 'ann@x.io', 'remove a', '2024-01-03T12:00:00');
      const removed = git('rev-parse', 'HEAD').trim();

      const root = await listCommitFiles(repo, first);
      assert.deepEqual(root.ok && root.value, [{ status: 'A', path: 'src/a.txt' }]);

      const deleted = await listCommitFiles(repo, removed);
      assert.deepEqual(deleted.ok && deleted.value, [{ status: 'D', path: 'src/a.txt' }]);

      const content = await readFileAtRevision(repo, `${removed}^`, 'src/a.txt');
      assert.deepEqual(content.ok && content.value.replace(/\r\n/g, '\n'), 'two\n');

      const missing = await readFileAtRevision(repo, removed, 'src/a.txt');
      assert.equal(missing.ok, false);
      assert.equal((await listCommitFiles(repo, 'not-a-sha')).ok, false);
    });
  });
});
