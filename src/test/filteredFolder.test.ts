import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { describeFilters, isFilteredEntry, normalizePatterns, validatePattern } from '../utils/filteredFolder';

describe('validatePattern', () => {
  it('accepts globs and rejects empty input', () => {
    assert.equal(validatePattern('*.md'), undefined);
    assert.equal(validatePattern('**/*.{ts,tsx}'), undefined);
    assert.ok(validatePattern('   '));
  });
});

describe('normalizePatterns', () => {
  it('trims, drops empties and removes duplicates in order', () => {
    assert.deepEqual(normalizePatterns([' *.md ', '', '*.test.tsx', '*.md']), ['*.md', '*.test.tsx']);
  });
});

describe('isFilteredEntry', () => {
  it('is true for a folder with its own include patterns', () => {
    assert.equal(isFilteredEntry({ include: ['*.md'] }), true);
    assert.equal(isFilteredEntry({ include: '*.md' }), true);
  });

  it('is true for a custom exclude list only', () => {
    assert.equal(isFilteredEntry({ exclude: ['legacy'] }), true);
  });

  it('is false for strings, smart folders and default values', () => {
    assert.equal(isFilteredEntry('${workspaceFolder}'), false);
    assert.equal(isFilteredEntry({ smart: { kind: 'largerThan' }, include: ['*.md'] }), false);
    assert.equal(isFilteredEntry({ include: ['*'] }), false);
    assert.equal(isFilteredEntry({ exclude: ['node_modules', 'dist', 'build', 'out'] }), false);
    assert.equal(isFilteredEntry({ include: [], exclude: [] }), false);
  });
});

describe('describeFilters', () => {
  it('lists include and custom exclude patterns', () => {
    assert.equal(describeFilters(['*.md', '*.test.tsx'], []), 'include: *.md, *.test.tsx');
    assert.equal(describeFilters(['*.md'], ['legacy']), 'include: *.md · exclude: legacy');
    assert.equal(describeFilters(['*'], ['node_modules', 'dist', 'build', 'out']), '');
  });
});
