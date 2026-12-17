import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildDisplayVars, computeFileDisplayNames, evaluateDisplayName, hasDisplayName } from '../utils/displayName';

const file = (fsPath: string, position = { fileIndex: 0, folderIndex: 0, depth: 0 }) => buildDisplayVars('file', fsPath, position);
const folder = (fsPath: string, position = { fileIndex: 0, folderIndex: 0, depth: 0 }) => buildDisplayVars('folder', fsPath, position);

describe('display names', () => {
  it('treats an unset or blank pattern as no custom display name', () => {
    assert.equal(hasDisplayName(undefined), false);
    assert.equal(hasDisplayName('  '), false);
    assert.equal(hasDisplayName('${name}'), true);
  });

  it('builds the file variables', () => {
    assert.deepEqual(file('/skills/review/SKILL.md', { fileIndex: 2, folderIndex: 1, depth: 1 }), {
      dirname: 'review',
      name: 'SKILL',
      ext: 'md',
      dotExt: '.md',
      fileIndex: 2,
      folderIndex: 1,
      depth: 1,
    });
  });

  it('handles files without an extension, dotfiles and several dots', () => {
    assert.equal(evaluateDisplayName('${name}${dotExt}', file('/a/LICENSE')), 'LICENSE');
    assert.equal(evaluateDisplayName('${name}|${ext}', file('/a/LICENSE')), 'LICENSE|');
    assert.equal(evaluateDisplayName('${name}${dotExt}', file('/a/.gitignore')), '.gitignore');
    assert.equal(evaluateDisplayName('${name}|${ext}', file('/a/app.test.ts')), 'app.test|ts');
  });

  it('evaluates expressions', () => {
    assert.equal(evaluateDisplayName('${dirname}_${name}${dotExt}', file('/skills/review/SKILL.md')), 'review_SKILL.md');
    assert.equal(evaluateDisplayName('${dirname.toUpperCase()} ${name}', file('/skills/review/SKILL.md')), 'REVIEW SKILL');
    assert.equal(evaluateDisplayName('${fileIndex + 10}', file('/a/b.md', { fileIndex: 1, folderIndex: 0, depth: 0 })), '11');
  });

  it('leaves the file-only variables of a folder empty instead of failing', () => {
    const vars = folder('/a/src/utils', { fileIndex: 5, folderIndex: 3, depth: 1 });
    assert.equal(evaluateDisplayName('${name} [${ext}${dotExt}${fileIndex}] ${folderIndex}/${depth}', vars), 'utils [] 3/1');
    assert.equal(evaluateDisplayName('${ext.toUpperCase()}${dirname}', vars), 'src');
  });

  it('throws for an unknown variable, a syntax error and an empty result', () => {
    assert.throws(() => evaluateDisplayName('${nope}', file('/a/b.md')));
    assert.throws(() => evaluateDisplayName('${name', file('/a/b.md')));
    assert.throws(() => evaluateDisplayName('${ext}', file('/a/LICENSE')), /empty/);
  });

  it('computes display names for a batch of files', () => {
    const names = computeFileDisplayNames('/root', ['/root/a/SKILL.md', '/root/b/SKILL.md', '/root/b/x.md'], '${dirname}_${name}${dotExt}@${fileIndex}/${folderIndex}/${depth}');
    assert.equal(names.get('/root/a/SKILL.md'), 'a_SKILL.md@0/0/1');
    assert.equal(names.get('/root/b/SKILL.md'), 'b_SKILL.md@0/1/1');
    assert.equal(names.get('/root/b/x.md'), 'b_x.md@1/1/1');
    assert.equal(computeFileDisplayNames('/root', ['/root/a/b.md'], '${nope}').size, 0);
  });
});
