import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { compileQuickFilter } from '../utils/quickFilter';

const compile = (glob: string) => {
  const { filter, error } = compileQuickFilter(glob);
  assert.ok(filter, error);
  return filter;
};

describe('compileQuickFilter', () => {
  it('matches a displayed label only for a glob without a slash', () => {
    assert.equal(compile('review_*').matchesLabel('review_SKILL.md'), true);
    assert.equal(compile('review_*').matchesLabel('other.md'), false);
    assert.equal(compile('docs/*.md').matchesLabel('docs/a.md'), false);
  });

  it('matches a glob without a slash against the file name at any depth', () => {
    const filter = compile('*.md');
    assert.equal(filter.matches('C:\\docs\\guide\\README.md'), true);
    assert.equal(filter.matches('/docs/readme.mdx'), false);
  });

  it('supports braces and dotfiles', () => {
    const filter = compile('*{test,spec}*');
    assert.equal(filter.matches('/src/a.test.ts'), true);
    assert.equal(filter.matches('/src/a.spec.ts'), true);
    assert.equal(filter.matches('/src/a.ts'), false);
    assert.equal(compile('.env*').matches('/app/.env.local'), true);
  });

  it('matches a glob with a slash against the path', () => {
    const filter = compile('src/**/*.ts');
    assert.equal(filter.matches('/repo/src/utils/a.ts'), true);
    assert.equal(filter.matches('/repo/lib/a.ts'), false);
  });

  it('rejects empty input and trims the glob', () => {
    assert.ok(compileQuickFilter('   ').error);
    assert.equal(compile('  *.md ').glob, '*.md');
  });
});
