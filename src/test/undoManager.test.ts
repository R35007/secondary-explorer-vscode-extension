import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { describeAction, UndoAction, UndoManager } from '../UndoManager';

const move = (name: string): UndoAction => ({ type: 'move', items: [{ from: `/a/${name}`, to: `/b/${name}` }] });
const labels = (entries: Array<{ label: string }>) => entries.map((e) => e.label);

describe('UndoManager', () => {
  it('keeps several actions so each can be undone in turn', () => {
    const manager = new UndoManager();
    manager.push(move('one'));
    manager.push(move('two'));

    assert.equal(manager.undo()?.action.type, 'move');
    assert.equal(manager.history().undo.length, 1);
    assert.equal(manager.canRedo, true);
  });

  it('drops the oldest entries beyond the maximum depth', () => {
    const manager = new UndoManager(() => 2);
    manager.push(move('one'));
    manager.push(move('two'));
    manager.push(move('three'));

    assert.deepEqual(labels(manager.history().undo), ['Moved "three" to b', 'Moved "two" to b']);
  });

  it('applies a smaller depth on the next push', () => {
    let depth = 5;
    const manager = new UndoManager(() => depth);
    for (const name of ['a', 'b', 'c']) manager.push(move(name));
    depth = 1;
    manager.push(move('d'));

    assert.equal(manager.history().undo.length, 1);
  });

  it('restores an undone entry on redo and clears redo on a new push', () => {
    const manager = new UndoManager();
    manager.push(move('one'));
    manager.undo();
    assert.equal(manager.peek('redo')?.label, 'Moved "one" to b');

    manager.redo();
    assert.equal(manager.canUndo, true);
    assert.equal(manager.canRedo, false);

    manager.undo();
    manager.push(move('two'));
    assert.equal(manager.canRedo, false);
  });

  it('lists history newest first and redo with the next entry first', () => {
    const manager = new UndoManager();
    for (const name of ['a', 'b', 'c']) manager.push(move(name));
    manager.undo();
    manager.undo();

    const { undo, redo } = manager.history();
    assert.deepEqual(labels(undo), ['Moved "a" to b']);
    assert.deepEqual(labels(redo), ['Moved "b" to b', 'Moved "c" to b']);
  });

  it('discards only the newest entry of a stack', () => {
    const manager = new UndoManager();
    manager.push(move('one'));
    manager.push(move('two'));
    manager.discard('undo');

    assert.deepEqual(labels(manager.history().undo), ['Moved "one" to b']);
    assert.equal(manager.canRedo, false);
  });

  it('notifies listeners until they are disposed', () => {
    const manager = new UndoManager();
    let calls = 0;
    const subscription = manager.onDidChange(() => calls++);

    manager.push(move('one'));
    manager.undo();
    manager.undo();
    assert.equal(calls, 2);

    subscription.dispose();
    manager.redo();
    assert.equal(calls, 2);
  });

  it('records when each operation happened', () => {
    const manager = new UndoManager();
    manager.push(move('one'), 1234);
    assert.equal(manager.peek('undo')?.timestamp, 1234);
  });
});

describe('describeAction', () => {
  it('names a single item and counts several', () => {
    assert.equal(describeAction(move('a.txt')), 'Moved "a.txt" to b');
    const many: UndoAction = {
      type: 'copy',
      items: [
        { from: '/a/x', to: '/docs/x' },
        { from: '/a/y', to: '/docs/y' },
        { from: '/a/z', to: '/docs/z' },
      ],
    };
    assert.equal(describeAction(many), 'Copied 3 items to docs');
  });

  it('describes renames and creations', () => {
    assert.equal(describeAction({ type: 'rename', oldPath: '/a/old.md', newPath: '/a/new.md' }), 'Renamed "old.md" to "new.md"');
    assert.equal(describeAction({ type: 'bulkRename', items: [{ from: '/a/1', to: '/a/2' }, { from: '/a/3', to: '/a/4' }] }), 'Renamed 2 items');
    assert.equal(describeAction({ type: 'create', kind: 'folder', path: '/a/new', createdRoot: '/a/new' }), 'Created folder "new"');
  });
});
