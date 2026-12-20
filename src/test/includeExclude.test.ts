import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isIncluded, passesIncludeExclude } from '../smart/pathUtil';

describe('isIncluded', () => {
  it('includes everything when there are no include patterns', () => {
    assert.equal(isIncluded('src/a.ts', []), true);
  });

  it('keeps only matching files', () => {
    assert.equal(isIncluded('docs/readme.md', ['**/*.md']), true);
    assert.equal(isIncluded('docs/a.ts', ['**/*.md']), false);
  });

  it('brings the contents of an included folder', () => {
    assert.equal(isIncluded('docs/deep/a.ts', ['**/docs']), true);
    assert.equal(isIncluded('src/a.ts', ['**/docs']), false);
  });
});

describe('passesIncludeExclude', () => {
  const include = ['**/*.md', '**/docs'];

  it('applies exclude to what the include patterns kept', () => {
    assert.equal(passesIncludeExclude('a.md', include, ['**/draft*']), true);
    assert.equal(passesIncludeExclude('draft.md', include, ['**/draft*']), false);
    assert.equal(passesIncludeExclude('docs/a.ts', include, ['**/*.ts']), false);
    assert.equal(passesIncludeExclude('docs/a.txt', include, ['**/*.ts']), true);
  });

  it('never brings back a file the include patterns left out', () => {
    assert.equal(passesIncludeExclude('src/a.ts', include, []), false);
  });

  it('excludes everything inside an excluded folder', () => {
    assert.equal(passesIncludeExclude('docs/old/a.md', include, ['**/old']), false);
  });
});
