import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  appendPaths,
  isSameSnapshot,
  isSameState,
  matchesCurrent,
  mergeImported,
  parseSavedWorkspaces,
  removePathAt,
  replacePathAt,
  SavedWorkspace,
  serializeSavedWorkspaces,
  validateWorkspaceName,
  withEntryName,
  withEntryPath,
} from '../utils/savedWorkspaces';

const workspace = (name: string, id = name): SavedWorkspace => ({
  id,
  name,
  savedAt: '2024-01-01T00:00:00.000Z',
  paths: ['${userHome}'],
  tags: {},
  settings: {},
});

describe('saved workspaces', () => {
  it('compares snapshots regardless of object key order', () => {
    const a = { paths: [{ basePath: 'a', name: 'A' }], tags: { x: ['p'], y: [] }, settings: { viewAsList: true, groupByTags: false } };
    const b = { paths: [{ name: 'A', basePath: 'a' }], tags: { y: [], x: ['p'] }, settings: { groupByTags: false, viewAsList: true } };
    assert.equal(isSameSnapshot(a, b), true);
  });

  it('treats snapshots as the same state only when every stored value matches', () => {
    const current = { paths: ['a'], tags: { '⭐ Favorite': [], Work: ['a'] }, settings: { viewAsList: true } };
    assert.equal(isSameState({ paths: ['a'], tags: { Work: ['a'] }, settings: { viewAsList: true } }, current), true);
    assert.equal(isSameState({ paths: ['a'], tags: { Work: ['a'] }, settings: {} }, current), false);
    assert.equal(isSameState({ paths: ['a', 'b'], tags: { Work: ['a'] }, settings: { viewAsList: true } }, current), false);
  });

  it('ignores view settings a saved workspace does not store when checking for changes', () => {
    const current = { paths: ['a'], tags: {}, settings: { viewAsList: true, groupByTags: false } };
    assert.equal(matchesCurrent({ paths: ['a'], tags: {}, settings: {} }, current), true);
    assert.equal(matchesCurrent({ paths: ['a'], tags: {}, settings: { viewAsList: true } }, current), true);
    assert.equal(matchesCurrent({ paths: ['a'], tags: {}, settings: { viewAsList: false } }, current), false);
    assert.equal(matchesCurrent({ paths: ['b'], tags: {}, settings: {} }, current), false);
    assert.equal(matchesCurrent({ paths: ['a'], tags: { x: ['a'] }, settings: {} }, current), false);
  });

  it('ignores tags without paths, such as the built-in default tags', () => {
    const current = { paths: ['a'], tags: { '⭐ Favorite': [], 'Work': ['a'] }, settings: {} };
    assert.equal(matchesCurrent({ paths: ['a'], tags: { Work: ['a'] }, settings: {} }, current), true);
    assert.equal(matchesCurrent({ paths: ['a'], tags: {}, settings: {} }, { ...current, tags: { '⭐ Favorite': [] } }), true);
    assert.equal(matchesCurrent({ paths: ['a'], tags: {}, settings: {} }, current), false);
  });

  it('rejects empty and duplicate names case-insensitively, but allows keeping the own name', () => {
    const list = [workspace('Work')];
    assert.ok(validateWorkspaceName(list, '  '));
    assert.ok(validateWorkspaceName(list, ' work '));
    assert.equal(validateWorkspaceName(list, 'Home'), undefined);
    assert.equal(validateWorkspaceName(list, 'WORK', 'Work'), undefined);
  });

  it('round-trips through the file format', () => {
    const parsed = parseSavedWorkspaces(serializeSavedWorkspaces([workspace('Work')]));
    assert.equal(parsed.error, undefined);
    assert.deepEqual(parsed.workspaces, [workspace('Work')]);
  });

  it('drops malformed and duplicate entries instead of failing', () => {
    const text = JSON.stringify({
      version: 1,
      workspaces: [workspace('A'), { name: 'No paths' }, 'nope', workspace('a', 'other'), { ...workspace('B'), tags: 5, settings: { bogus: 1, viewAsList: true } }],
    });
    const { workspaces, dropped, error } = parseSavedWorkspaces(text);
    assert.equal(error, undefined);
    assert.equal(dropped, 3);
    assert.deepEqual(
      workspaces.map((w) => w.name),
      ['A', 'B'],
    );
    assert.deepEqual(workspaces[1].tags, {});
    assert.deepEqual(workspaces[1].settings, { viewAsList: true });
  });

  it('reports invalid JSON so the caller can keep the last good list', () => {
    assert.ok(parseSavedWorkspaces('{ nope').error);
    assert.ok(parseSavedWorkspaces('{"workspaces": 3}').error);
  });

  describe('importing', () => {
    const key = (file: string) => file.toLowerCase();
    const incoming = (file: string, paths: unknown[] = ['/a']) => ({ file, name: 'app', paths, origin: 'import' as const });

    it('adds new files with a unique name and remembers the source', () => {
      const { next, added } = mergeImported([workspace('app')], [incoming('/w/app.code-workspace')], key, 'now');
      assert.equal(added, 1);
      assert.equal(next[1].name, 'app (2)');
      assert.deepEqual(next[1].source, { path: '/w/app.code-workspace', origin: 'import' });
    });

    it('updates only the paths of a known file and leaves unchanged ones alone', () => {
      const first = mergeImported([], [incoming('/w/App.code-workspace')], key, 't1').next;
      const renamed = [{ ...first[0], name: 'Mine', tags: { x: [] } }];

      const same = mergeImported(renamed, [incoming('/w/app.code-workspace')], key, 't2');
      assert.deepEqual([same.added, same.updated, same.unchanged], [0, 0, 1]);

      const changed = mergeImported(renamed, [incoming('/w/app.code-workspace', ['/b'])], key, 't2');
      assert.deepEqual([changed.added, changed.updated, changed.unchanged], [0, 1, 0]);
      assert.equal(changed.next[0].name, 'Mine');
      assert.deepEqual(changed.next[0].tags, { x: [] });
      assert.deepEqual(changed.next[0].paths, ['/b']);
    });

    it('keeps the source through the file format', () => {
      const { next } = mergeImported([], [incoming('/w/app.code-workspace')], key);
      assert.deepEqual(parseSavedWorkspaces(serializeSavedWorkspaces(next)).workspaces[0].source, next[0].source);
    });

    it('reads the legacy sync origin as an import', () => {
      const text = JSON.stringify({ workspaces: [{ name: 'A', paths: [], source: { path: '/x', origin: 'sync' } }] });
      assert.deepEqual(parseSavedWorkspaces(text).workspaces[0].source, { path: '/x', origin: 'import' });
    });

    it('does not count the source when comparing snapshots', () => {
      const withSource = { ...workspace('A'), source: { path: '/x', origin: 'import' as const } };
      assert.equal(isSameSnapshot(withSource, workspace('A')), true);
    });

    it('removes a path by index only while the entry still matches', () => {
      const saved = { ...workspace('A', 'a'), paths: ['/a', { basePath: '/b', name: 'B' }, '/c'] };
      const removed = removePathAt([saved, workspace('B')], 'a', 1, { name: 'B', basePath: '/b' });
      assert.deepEqual(removed?.[0].paths, ['/a', '/c']);
      assert.equal(removed?.[1].name, 'B');
      assert.equal(removePathAt([saved], 'a', 1, '/a'), undefined);
      assert.equal(removePathAt([saved], 'a', 3, '/c'), undefined);
      assert.equal(removePathAt([saved], 'missing', 0, '/a'), undefined);
    });

    it('replaces, relocates and renames a path entry', () => {
      const saved = { ...workspace('A', 'a'), paths: ['/a', { basePath: '/b', name: 'B', tags: ['t'] }] };
      const replaced = replacePathAt([saved], 'a', 0, '/a', withEntryPath('/a', '/z'));
      assert.deepEqual(replaced?.[0].paths, ['/z', saved.paths[1]]);
      assert.equal(replacePathAt([saved], 'a', 0, '/other', '/z'), undefined);

      assert.deepEqual(withEntryPath(saved.paths[1], '/c'), { basePath: '/c', name: 'B', tags: ['t'] });
      assert.deepEqual(withEntryName('/a', ' Alpha '), { basePath: '/a', name: 'Alpha' });
      assert.deepEqual(withEntryName(saved.paths[1], 'Bee'), { basePath: '/b', name: 'Bee', tags: ['t'] });
      assert.deepEqual(withEntryName(saved.paths[1], ''), { basePath: '/b', tags: ['t'] });
      assert.equal(withEntryName('/a', ''), '/a');
    });

    it('appends paths without repeating existing or duplicate entries', () => {
      const keyOf = (entry: unknown) => (typeof entry === 'string' ? entry.toLowerCase() : undefined);
      const smart = { name: 'Today', smart: { kind: 'recentlyModified' } };
      const result = appendPaths(['/A', smart], ['/a', '/b', '/B', { ...smart }], keyOf);
      assert.deepEqual(result.next, ['/A', smart, '/b']);
      assert.deepEqual([result.added, result.duplicates], [1, 3]);
    });
  });
});
