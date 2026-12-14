import assert from 'node:assert/strict';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import {
  buildRenamePlan,
  classifySelection,
  findNestedSelection,
  makeKey,
  orderForExecution,
  parsePattern,
  validateName,
  validateRenamePlan,
} from '../utils/bulkRename';

const dir = path.join('work', 'pics');
const file = (name: string) => path.join(dir, name);
const FILES = ['car.jpg', 'bike.png', 'truck.jpg'].map(file);
const key = makeKey(false);

const names = (sources: string[], pattern: string, opts: { kind?: 'file' | 'folder'; requireExtensionInPattern?: boolean } = {}) => {
  const result = buildRenamePlan(sources, pattern, { kind: opts.kind ?? 'file', requireExtensionInPattern: opts.requireExtensionInPattern ?? false });
  assert.ok(result.ok, result.ok ? '' : result.error);
  return result.entries.map((e) => e.newName);
};

describe('buildRenamePlan (extension preserved)', () => {
  const cases: Array<[string, string[]]> = [
    ['img', ['img_0.jpg', 'img_1.png', 'img_2.jpg']],
    ['img_${index}', ['img_0.jpg', 'img_1.png', 'img_2.jpg']],
    ['${name}', ['car.jpg', 'bike.png', 'truck.jpg']],
    ['${name}.${ext}', ['car.jpg', 'bike.png', 'truck.jpg']],
    ['${name}_${index}', ['car_0.jpg', 'bike_1.png', 'truck_2.jpg']],
    ['${name}_${index}.${ext}', ['car_0.jpg', 'bike_1.png', 'truck_2.jpg']],
    ['${index}.${ext}', ['0.jpg', '1.png', '2.jpg']],
    ['${index}', ['0.jpg', '1.png', '2.jpg']],
    ['${name}-${index+10}', ['car-10.jpg', 'bike-11.png', 'truck-12.jpg']],
  ];
  for (const [pattern, expected] of cases) {
    it(`"${pattern}"`, () => assert.deepEqual(names(FILES, pattern), expected));
  }

  it('auto-appends the index before a trailing .${ext}', () => {
    assert.deepEqual(names(FILES, 'x.${ext}'), ['x_0.jpg', 'x_1.png', 'x_2.jpg']);
  });

  it('tolerates whitespace and zero offsets', () => {
    assert.deepEqual(names(FILES, '${name}-${ index + 2 }'), ['car-2.jpg', 'bike-3.png', 'truck-4.jpg']);
    assert.deepEqual(names(FILES, '${index-0}'), ['0.jpg', '1.png', '2.jpg']);
  });

  it('rejects offsets that go negative', () => {
    const result = buildRenamePlan(FILES, '${index-1}', { kind: 'file', requireExtensionInPattern: false });
    assert.equal(result.ok, false);
  });
});

describe('buildRenamePlan (requireExtensionInPattern)', () => {
  const opts = { requireExtensionInPattern: true };
  it('drops the extension when ${ext} is missing', () => {
    assert.deepEqual(names(FILES, '${name}', opts), ['car', 'bike', 'truck']);
    assert.deepEqual(names(FILES, '${index}', opts), ['0', '1', '2']);
    assert.deepEqual(names(FILES, 'img', opts), ['img_0', 'img_1', 'img_2']);
  });
  it('keeps the extension when ${ext} is present', () => {
    assert.deepEqual(names(FILES, '${name}.${ext}', opts), ['car.jpg', 'bike.png', 'truck.jpg']);
    assert.deepEqual(names(FILES, '${index}.${ext}', opts), ['0.jpg', '1.png', '2.jpg']);
  });
});

describe('buildRenamePlan (folders and special names)', () => {
  it('never uses an extension for folders', () => {
    const folders = [path.join('w', 'src'), path.join('w', 'my.folder')];
    assert.deepEqual(names(folders, '${name}_${index}.${ext}', { kind: 'folder' }), ['src_0', 'my.folder_1']);
    assert.deepEqual(names(folders, 'dir', { kind: 'folder' }), ['dir_0', 'dir_1']);
    assert.deepEqual(names(folders, '${ext}', { kind: 'folder' }), ['_0', '_1']);
  });
  it('handles files without extension, dotfiles and multiple dots', () => {
    const sources = ['README', '.gitignore', 'a.tar.gz'].map(file);
    assert.deepEqual(names(sources, '${name}_${index}.${ext}'), ['README_0', '.gitignore_1', 'a.tar_2.gz']);
    assert.deepEqual(names(sources, 'f'), ['f_0', 'f_1', 'f_2.gz']);
  });
});

describe('parsePattern', () => {
  it('rejects unknown or malformed placeholders', () => {
    for (const bad of ['${foo}', '${name', '${index*2}', '${name+1}', '${process.exit()}']) {
      assert.equal(parsePattern(bad).ok, false, bad);
    }
  });
  it('keeps lone $ and braces as text', () => {
    assert.deepEqual(parsePattern('$a{b}'), { ok: true, tokens: [{ kind: 'text', value: '$a{b}' }] });
  });
});

describe('validateName', () => {
  it('rejects invalid names', () => {
    assert.ok(validateName('', false));
    assert.ok(validateName('..', false));
    assert.ok(validateName('a/b', false));
    assert.ok(validateName('a\\b', false));
    assert.ok(validateName('x'.repeat(256), false));
    assert.equal(validateName('ok.txt', false), undefined);
  });
  it('applies Windows rules only on Windows', () => {
    assert.ok(validateName('a:b', true));
    assert.ok(validateName('a?', true));
    assert.ok(validateName('name.', true));
    assert.ok(validateName('CON.txt', true));
    assert.equal(validateName('a:b', false), undefined);
  });
});

describe('validateRenamePlan', () => {
  const plan = (sources: string[], pattern: string, requireExtensionInPattern = false) => {
    const built = buildRenamePlan(sources, pattern, { kind: 'file', requireExtensionInPattern });
    assert.ok(built.ok);
    return built.entries;
  };
  const ctx = (existing: string[] = []) => ({ key, existingKeys: new Set(existing.map(key)), isWindows: false });

  it('reports no-ops as no changes', () => {
    const { changes, errors } = validateRenamePlan(plan(FILES, '${name}'), ctx());
    assert.equal(changes.length, 0);
    assert.equal(errors.length, 0);
  });

  it('detects duplicate targets in the batch', () => {
    const sources = ['a.jpg', 'a.png'].map(file);
    const { errors } = validateRenamePlan(plan(sources, '${name}', true), ctx());
    assert.equal(errors.length, 1);
  });

  it('detects collisions with existing files', () => {
    const { errors } = validateRenamePlan(plan(FILES, 'img'), ctx([file('img_1.png')]));
    assert.equal(errors.length, 1);
  });

  it('allows targets that another selected item vacates', () => {
    const sources = ['a.txt', 'b.txt'].map(file);
    const entries = [
      { src: sources[0], dest: sources[1], dir, oldName: 'a.txt', newName: 'b.txt' },
      { src: sources[1], dest: file('c.txt'), dir, oldName: 'b.txt', newName: 'c.txt' },
    ];
    const { errors } = validateRenamePlan(entries, ctx([sources[1]]));
    assert.deepEqual(errors, []);
  });

  it('rejects a target held by an unchanged selected item', () => {
    const entries = [
      { src: file('a.txt'), dest: file('b.txt'), dir, oldName: 'a.txt', newName: 'b.txt' },
      { src: file('b.txt'), dest: file('b.txt'), dir, oldName: 'b.txt', newName: 'b.txt' },
    ];
    assert.equal(validateRenamePlan(entries, ctx([file('b.txt')])).errors.length, 1);
  });

  it('flags invalid generated names', () => {
    const { errors } = validateRenamePlan(plan(FILES, 'a/b'), ctx());
    assert.ok(errors.length > 0);
  });
});

describe('orderForExecution', () => {
  const step = (from: string, to: string) => ({ from, to });
  const tmp = (i: number) => path.join(dir, `.__bulk_s_${i}`);

  it('renames independent items directly', () => {
    const steps = orderForExecution([{ src: file('a'), dest: file('x') }], key, 's');
    assert.deepEqual(steps, [step(file('a'), file('x'))]);
  });

  it('swaps through temporary names', () => {
    const steps = orderForExecution(
      [
        { src: file('a'), dest: file('b') },
        { src: file('b'), dest: file('a') },
      ],
      key,
      's',
    );
    assert.deepEqual(steps, [step(file('a'), tmp(0)), step(file('b'), tmp(1)), step(tmp(0), file('b')), step(tmp(1), file('a'))]);
  });

  it('renames the tail of a chain directly and hops the rest', () => {
    const steps = orderForExecution(
      [
        { src: file('a'), dest: file('b') },
        { src: file('b'), dest: file('c') },
      ],
      key,
      's',
    );
    assert.deepEqual(steps, [step(file('a'), tmp(0)), step(file('b'), file('c')), step(tmp(0), file('b'))]);
  });

  it('uses a temporary name for case-only changes', () => {
    const steps = orderForExecution([{ src: file('a.txt'), dest: file('A.txt') }], makeKey(true), 's');
    assert.equal(steps.length, 2);
  });
});

describe('selection helpers', () => {
  it('classifies selections', () => {
    assert.equal(classifySelection(['file', 'file']), 'file');
    assert.equal(classifySelection(['folder', 'folder']), 'folder');
    assert.equal(classifySelection(['file', 'folder']), 'mixed');
    assert.equal(classifySelection([]), 'empty');
  });

  it('finds nested selections', () => {
    assert.deepEqual(findNestedSelection(['/w/a', '/w/a/b', '/w/c'], key), { parent: '/w/a', child: '/w/a/b' });
    assert.equal(findNestedSelection(['/w/a', '/w/ab'], key), undefined);
  });
});
