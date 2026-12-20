import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { ClipboardEntry } from '../smart/types';
import {
    addClipboardEntry,
    clipboardLabel,
    countLines,
    formatCopiedAge,
    MAX_CLIPBOARD_ENTRY_CHARS,
    removeClipboardEntry,
} from '../utils/clipboardHistory';

let counter = 0;
const newId = () => `id${++counter}`;
const entry = (id: string, text: string, copiedAt = 0): ClipboardEntry => ({ id, text, copiedAt });

describe('addClipboardEntry', () => {
  it('puts the new text first', () => {
    const list = addClipboardEntry([entry('a', 'one')], 'two', 10, 5, newId);
    assert.deepEqual(
      list.map((e) => e.text),
      ['two', 'one'],
    );
    assert.equal(list[0].copiedAt, 5);
  });

  it('moves identical text to the top without duplicating it', () => {
    const list = addClipboardEntry([entry('a', 'one'), entry('b', 'two')], 'two', 10, 9, newId);
    assert.deepEqual(
      list.map((e) => e.text),
      ['two', 'one'],
    );
  });

  it('keeps at most max entries, dropping the oldest', () => {
    const list = addClipboardEntry([entry('a', 'one'), entry('b', 'two')], 'three', 2, 1, newId);
    assert.deepEqual(
      list.map((e) => e.text),
      ['three', 'one'],
    );
  });

  it('returns the same list for empty, whitespace-only and oversized text', () => {
    const list = [entry('a', 'one')];
    assert.equal(addClipboardEntry(list, '', 10, 1, newId), list);
    assert.equal(addClipboardEntry(list, ' \n\t ', 10, 1, newId), list);
    assert.equal(addClipboardEntry(list, 'x'.repeat(MAX_CLIPBOARD_ENTRY_CHARS + 1), 10, 1, newId), list);
  });

  it('keeps the whitespace of the copied text', () => {
    assert.equal(addClipboardEntry([], '  indented\n', 10, 1, newId)[0].text, '  indented\n');
  });

  it('stores the file name only when one is given', () => {
    assert.equal(addClipboardEntry([], 'body', 10, 1, newId, 'index.ts')[0].source, 'index.ts');
    assert.equal('source' in addClipboardEntry([], 'body', 10, 1, newId)[0], false);
  });
});

describe('removeClipboardEntry', () => {
  it('removes only the entry with the id', () => {
    const list = removeClipboardEntry([entry('a', 'one'), entry('b', 'two')], 'a');
    assert.deepEqual(
      list.map((e) => e.id),
      ['b'],
    );
  });
});

describe('clipboardLabel', () => {
  it('uses the first non-blank line', () => {
    assert.equal(clipboardLabel('\n  \n  hello   world \nsecond'), 'hello world');
  });

  it('shortens long lines with an ellipsis', () => {
    const label = clipboardLabel('a'.repeat(200));
    assert.equal(label.length, 80);
    assert.ok(label.endsWith('\u2026'));
  });
});

describe('countLines', () => {
  it('ignores trailing line breaks', () => {
    assert.equal(countLines('a'), 1);
    assert.equal(countLines('a\nb\r\nc\n'), 3);
  });
});

describe('formatCopiedAge', () => {
  it('formats the elapsed time', () => {
    const now = 10 * 24 * 3600 * 1000;
    assert.equal(formatCopiedAge(now - 5000, now), 'just now');
    assert.equal(formatCopiedAge(now - 5 * 60 * 1000, now), '5m ago');
    assert.equal(formatCopiedAge(now - 3 * 3600 * 1000, now), '3h ago');
    assert.equal(formatCopiedAge(now - 2 * 24 * 3600 * 1000, now), '2d ago');
  });
});
