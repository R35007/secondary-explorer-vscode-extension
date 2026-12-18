import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { parseWorktreeList, readCurrentBranch, resolveCommonGitDir } from '../utils/worktree';

describe('parseWorktreeList', () => {
  it('reads branches, detached heads and flags', () => {
    const output = [
      'worktree C:/repo',
      'HEAD 1111111aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      'branch refs/heads/main',
      '',
      'worktree C:/repo-feature',
      'HEAD 2222222bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      'branch refs/heads/feature/x',
      'locked',
      '',
      'worktree C:/repo-detached',
      'HEAD 3333333ccccccccccccccccccccccccccccccccc',
      'detached',
      'prunable gitdir file points to non-existent location',
      '',
      'worktree C:/repo.git',
      'bare',
      '',
    ].join('\r\n');

    assert.deepEqual(parseWorktreeList(output), [
      { path: 'C:/repo', branch: 'main', head: '1111111', bare: false, prunable: false, locked: false, main: true },
      { path: 'C:/repo-feature', branch: 'feature/x', head: '2222222', bare: false, prunable: false, locked: true, main: false },
      { path: 'C:/repo-detached', head: '3333333', bare: false, prunable: true, locked: false, main: false },
      { path: 'C:/repo.git', bare: true, prunable: false, locked: false, main: false },
    ]);
  });
});

describe('readCurrentBranch', () => {
  const withTempDir = (run: (dir: string) => void) => {
    const dir = mkdtempSync(path.join(tmpdir(), 'wt-test-'));
    try {
      run(dir);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };

  it('reads the branch from a normal repository', () => {
    withTempDir((dir) => {
      mkdirSync(path.join(dir, '.git'));
      writeFileSync(path.join(dir, '.git', 'HEAD'), 'ref: refs/heads/dev\n');
      assert.equal(readCurrentBranch(dir), 'dev');
    });
  });

  it('follows the .git file of a linked worktree and finds the common git dir', () => {
    withTempDir((dir) => {
      const main = path.join(dir, 'main');
      const linked = path.join(dir, 'linked');
      const gitDir = path.join(main, '.git', 'worktrees', 'linked');
      mkdirSync(gitDir, { recursive: true });
      mkdirSync(linked);
      writeFileSync(path.join(linked, '.git'), `gitdir: ${gitDir}\n`);
      writeFileSync(path.join(gitDir, 'HEAD'), 'ref: refs/heads/feature/x\n');
      writeFileSync(path.join(gitDir, 'commondir'), '../..\n');
      assert.equal(readCurrentBranch(linked), 'feature/x');
      assert.equal(resolveCommonGitDir(linked), path.join(main, '.git'));
    });
  });

  it('shows a short hash for a detached HEAD and nothing outside a repository', () => {
    withTempDir((dir) => {
      assert.equal(readCurrentBranch(dir), undefined);
      mkdirSync(path.join(dir, '.git'));
      writeFileSync(path.join(dir, '.git', 'HEAD'), 'abcdef1234567890abcdef1234567890abcdef12\n');
      assert.equal(readCurrentBranch(dir), 'abcdef1');
    });
  });
});
