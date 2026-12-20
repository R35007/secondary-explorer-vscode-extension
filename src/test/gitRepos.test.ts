import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { isGitReposConfig, resolveMaxDepth, scanGitRepos } from '../utils/gitRepos';

const withTempDir = async (run: (dir: string) => Promise<void>) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'gitrepos-'));
  try {
    await run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

const makeRepo = (dir: string) => mkdirSync(path.join(dir, '.git'), { recursive: true });

describe('scanGitRepos', () => {
  it('finds nested repositories and skips linked worktrees', async () => {
    await withTempDir(async (root) => {
      makeRepo(path.join(root, 'a'));
      makeRepo(path.join(root, 'group', 'b'));
      mkdirSync(path.join(root, 'a-feature'), { recursive: true });
      writeFileSync(path.join(root, 'a-feature', '.git'), 'gitdir: ../a/.git/worktrees/a-feature');

      const repos = await scanGitRepos(root, 5);
      assert.deepEqual(repos.map((r) => r.relPath).sort(), ['a', 'group/b']);
      assert.equal(repos.find((r) => r.relPath === 'a')?.name, 'a');
    });
  });

  it('does not search inside a repository, hidden folders or node_modules', async () => {
    await withTempDir(async (root) => {
      makeRepo(path.join(root, 'outer'));
      makeRepo(path.join(root, 'outer', 'packages', 'inner'));
      makeRepo(path.join(root, '.hidden', 'repo'));
      makeRepo(path.join(root, 'node_modules', 'dep'));

      const repos = await scanGitRepos(root, 5);
      assert.deepEqual(
        repos.map((r) => r.relPath),
        ['outer'],
      );
    });
  });

  it('honours the maximum depth', async () => {
    await withTempDir(async (root) => {
      makeRepo(path.join(root, 'one', 'two', 'three'));

      assert.equal((await scanGitRepos(root, 2)).length, 0);
      assert.equal((await scanGitRepos(root, 3)).length, 1);
    });
  });

  it('returns the searched folder itself when it is a repository', async () => {
    await withTempDir(async (root) => {
      makeRepo(root);
      const repos = await scanGitRepos(root, 5);
      assert.deepEqual(
        repos.map((r) => r.relPath),
        ['.'],
      );
    });
  });
});

describe('Git Repos settings', () => {
  it('recognises the smart kind', () => {
    assert.equal(isGitReposConfig({ kind: 'gitRepos', gitBaseFolders: 'x' }), true);
    assert.equal(isGitReposConfig({ kind: 'recentlyModified' }), false);
    assert.equal(isGitReposConfig(undefined), false);
  });

  it('falls back to the default depth and caps large values', () => {
    assert.equal(resolveMaxDepth(undefined), 5);
    assert.equal(resolveMaxDepth(3), 3);
    assert.equal(resolveMaxDepth(500), 20);
    assert.equal(resolveMaxDepth(-1), 5);
  });
});
