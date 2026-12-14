import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  compareEntries,
  describeItem,
  formatRelativeTime,
  formatSize,
  formatTimestamp,
  ITEM_DETAIL_VARIABLES,
  resolveCreatedMs,
  resolveGrouping,
  SortEntry,
  usesItemDetailVariable,
  usesRelativeTime,
} from '../utils/details';

const NOW = Date.UTC(2025, 0, 15, 12, 0, 0);
const ago = (seconds: number) => NOW - seconds * 1000;

describe('formatSize', () => {
  it('formats bytes and units with three significant digits', () => {
    assert.equal(formatSize(0), '0 B');
    assert.equal(formatSize(1023), '1023 B');
    assert.equal(formatSize(1024), '1 KB');
    assert.equal(formatSize(12698), '12.4 KB');
    assert.equal(formatSize(150 * 1024), '150 KB');
    assert.equal(formatSize(5 * 1024 ** 3), '5 GB');
  });

  it('rolls over to the next unit instead of showing 1024', () => {
    assert.equal(formatSize(1048575), '1 MB');
  });

  it('returns an empty string for invalid input', () => {
    assert.equal(formatSize(-1), '');
    assert.equal(formatSize(NaN), '');
  });
});

describe('formatRelativeTime', () => {
  it('uses "now" under 45 seconds', () => {
    assert.equal(formatRelativeTime(ago(10), NOW), 'now');
  });

  it('selects units by threshold', () => {
    assert.equal(formatRelativeTime(ago(5 * 60), NOW), '5m ago');
    assert.equal(formatRelativeTime(ago(2 * 3600), NOW), '2h ago');
    assert.equal(formatRelativeTime(ago(86400), NOW), '1d ago');
    assert.equal(formatRelativeTime(ago(90 * 86400), NOW), '3mo ago');
    assert.equal(formatRelativeTime(ago(800 * 86400), NOW), '2y ago');
  });

  it('formats future timestamps', () => {
    assert.equal(formatRelativeTime(NOW + 5 * 60 * 1000, NOW), 'in 5m');
  });

  it('falls back to English for an invalid locale and ignores invalid input', () => {
    assert.equal(formatRelativeTime(ago(2 * 3600), NOW, 'not_a_locale!'), '2h ago');
    assert.equal(formatRelativeTime(NaN, NOW), '');
  });
});

describe('describeItem', () => {
  const file = { isDirectory: false, size: 12698, mtimeMs: ago(2 * 3600) };
  const folder = { isDirectory: true, size: 4096, mtimeMs: ago(2 * 3600) };

  it('fills the variables in any order with custom text', () => {
    assert.equal(describeItem('${size} · ${modified}', file, NOW), '12.4 KB · 2h ago');
    assert.equal(describeItem('${modified} - ${size}', file, NOW), '2h ago - 12.4 KB');
    assert.equal(describeItem('${size}', file, NOW), '12.4 KB');
    assert.equal(describeItem('${modified}', file, NOW), '2h ago');
    assert.equal(describeItem('(${size}) updated ${modified}', file, NOW), '(12.4 KB) updated 2h ago');
  });

  it('never shows a folder size and trims the separators left behind', () => {
    assert.equal(describeItem('${size} - ${modified}', folder, NOW), '2h ago');
    assert.equal(describeItem('${modified} - ${size}', folder, NOW), '2h ago');
    assert.equal(describeItem('${size}', folder, NOW), undefined);
  });

  it('shows zero-byte files', () => {
    assert.equal(describeItem('${size}', { isDirectory: false, size: 0 }, NOW), '0 B');
  });

  it('keeps unknown variables and plain text as typed', () => {
    assert.equal(describeItem('${owner} ${size}', file, NOW), '${owner} 12.4 KB');
    assert.equal(describeItem('static', file, NOW), 'static');
  });

  it('shows nothing for an empty template and for root rows', () => {
    const root = { isDirectory: true, isRoot: true, size: 1, mtimeMs: ago(60) };
    assert.equal(describeItem('', file, NOW), undefined);
    assert.equal(describeItem('${size} · ${modified}', root, NOW), undefined);
  });
});

describe('usesItemDetailVariable', () => {
  it('detects a variable in a template', () => {
    assert.equal(usesItemDetailVariable('${size} - ${modified}', 'modified'), true);
    assert.equal(usesItemDetailVariable('${size}', 'modified'), false);
    assert.equal(usesItemDetailVariable('', 'modified'), false);
    assert.equal(usesItemDetailVariable(undefined, 'modified'), false);
  });

  it('detects relative times so they can be refreshed', () => {
    assert.equal(usesRelativeTime('${size} · ${created}'), true);
    assert.equal(usesRelativeTime('${modified}'), true);
    assert.equal(usesRelativeTime('${modifiedDate} ${size}'), false);
  });
});

describe('more variables', () => {
  const entry = { isDirectory: false, name: 'Report.Final.PDF', size: 12698, mtimeMs: ago(2 * 3600), createdMs: ago(3 * 86400) };

  it('formats relative and absolute creation times', () => {
    assert.equal(describeItem('${created}', entry, NOW), '3d ago');
    assert.match(describeItem('${createdDate}', entry, NOW)!, /^Jan 1[12], 2025$/);
    assert.match(describeItem('${modifiedTime}', entry, NOW)!, /\d{1,2}:\d{2}/);
    assert.equal(describeItem('${modifiedDateTime}', entry, NOW), `${formatTimestamp(entry.mtimeMs, 'date')}, ${formatTimestamp(entry.mtimeMs, 'time')}`);
  });

  it('shows exact bytes, type and a lower-case extension', () => {
    assert.equal(describeItem('${bytes} bytes', entry, NOW), '12,698 bytes');
    assert.equal(describeItem('${type}:${ext}', entry, NOW), 'file:pdf');
  });

  it('has no size, bytes or extension for folders but still has a type', () => {
    const folder = { isDirectory: true, name: 'src.d', size: 4096, mtimeMs: ago(60), createdMs: ago(60) };
    assert.equal(describeItem('${type} · ${ext} · ${bytes}', folder, NOW), 'folder');
  });

  it('hides variables that have no value and ignores dotfiles for the extension', () => {
    assert.equal(describeItem('${created}', { isDirectory: false, name: 'a.txt' }, NOW), undefined);
    assert.equal(describeItem('${ext}', { isDirectory: false, name: '.gitignore' }, NOW), undefined);
  });

  it('does not resolve inherited object properties as variables', () => {
    assert.equal(describeItem('${toString}', entry, NOW), '${toString}');
  });

  it('documents every variable it can resolve', () => {
    for (const { name } of ITEM_DETAIL_VARIABLES) {
      assert.notEqual(describeItem('${' + name + '}', entry, NOW), '${' + name + '}', name);
    }
  });
});

describe('resolveCreatedMs', () => {
  it('prefers a valid birthtime', () => {
    assert.equal(resolveCreatedMs({ birthtimeMs: 100, ctimeMs: 50, mtimeMs: 60 }, 1000), 100);
  });

  it('falls back to the oldest valid timestamp when birthtime is missing or in the future', () => {
    assert.equal(resolveCreatedMs({ birthtimeMs: 0, ctimeMs: 50, mtimeMs: 60 }, 1000), 50);
    assert.equal(resolveCreatedMs({ birthtimeMs: 5000, ctimeMs: 70, mtimeMs: 60 }, 1000), 60);
    assert.equal(resolveCreatedMs({ birthtimeMs: 0, ctimeMs: 0, mtimeMs: 0 }, 1000), undefined);
  });
});

describe('compareEntries', () => {
  type SortBy = Parameters<typeof resolveGrouping>[0];
  type Order = Parameters<typeof resolveGrouping>[1];
  const entry = (label: string, extra: Partial<SortEntry> = {}): SortEntry => ({ label, isDirectory: false, ...extra });
  const sort = (items: SortEntry[], sortBy: SortBy, order: Order = 'default') => {
    const grouping = resolveGrouping(sortBy, order);
    return [...items].sort((a, b) => compareEntries(a, b, { sortBy, grouping })).map((i) => i.label);
  };

  it('sorts modified newest first and size largest first', () => {
    const items = [entry('a', { mtimeMs: 1, size: 5 }), entry('b', { mtimeMs: 3, size: 1 }), entry('c', { mtimeMs: 2, size: 9 })];
    assert.deepEqual(sort(items, 'modified'), ['b', 'c', 'a']);
    assert.deepEqual(sort(items, 'size'), ['c', 'a', 'b']);
  });

  it('breaks ties by name and puts missing values last', () => {
    const items = [entry('z', { size: 5 }), entry('b'), entry('a', { size: 5 })];
    assert.deepEqual(sort(items, 'size'), ['a', 'z', 'b']);
  });

  it('sorts by extension then name for type', () => {
    const items = [entry('b.ts'), entry('a.md'), entry('Makefile'), entry('a.ts')];
    assert.deepEqual(sort(items, 'type'), ['Makefile', 'a.md', 'a.ts', 'b.ts']);
  });

  it('honours the rootPathSortOrder grouping except for name sort', () => {
    const items = [entry('f', { mtimeMs: 9 }), entry('d', { isDirectory: true, mtimeMs: 1 })];
    assert.deepEqual(sort(items, 'modified', 'filesFirst'), ['f', 'd']);
    assert.deepEqual(sort(items, 'modified', 'mixed'), ['f', 'd']);
    assert.deepEqual(sort(items, 'modified', 'default'), ['d', 'f']);
    assert.deepEqual(sort(items, 'name', 'filesFirst'), ['d', 'f']);
  });

  it('lets a sortOrderPattern rank win over sortBy', () => {
    const items = [entry('old.md', { mtimeMs: 1, rank: 0 }), entry('new.txt', { mtimeMs: 9, rank: 1 })];
    assert.deepEqual(sort(items, 'modified'), ['old.md', 'new.txt']);
  });
});
