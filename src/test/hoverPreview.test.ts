import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildTextSnippet, fenceFor, getImageDimensions, getTextLanguageId } from '../utils/hoverPreview';

describe('getImageDimensions', () => {
  it('reads PNG and GIF headers', () => {
    const png = Buffer.alloc(24);
    png.writeUInt32BE(0x89504e47, 0);
    png.writeUInt32BE(640, 16);
    png.writeUInt32BE(480, 20);
    assert.deepEqual(getImageDimensions(png, 'png'), { width: 640, height: 480 });

    const gif = Buffer.from('GIF89a\u0000\u0000\u0000\u0000\u0000', 'latin1');
    gif.writeUInt16LE(32, 6);
    gif.writeUInt16LE(16, 8);
    assert.deepEqual(getImageDimensions(gif, 'gif'), { width: 32, height: 16 });
  });

  it('skips other JPEG segments to find the frame header', () => {
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x01, 0x2c, 0x00, 0xc8, 0x03]);
    assert.deepEqual(getImageDimensions(jpeg, 'jpg'), { width: 200, height: 300 });
  });

  it('reads WebP lossy and extended headers', () => {
    const lossy = Buffer.alloc(30);
    lossy.write('RIFF', 0, 'ascii');
    lossy.write('WEBP', 8, 'ascii');
    lossy.write('VP8 ', 12, 'ascii');
    lossy.writeUInt16LE(120, 26);
    lossy.writeUInt16LE(80, 28);
    assert.deepEqual(getImageDimensions(lossy, 'webp'), { width: 120, height: 80 });

    const extended = Buffer.alloc(30);
    extended.write('RIFF', 0, 'ascii');
    extended.write('WEBP', 8, 'ascii');
    extended.write('VP8X', 12, 'ascii');
    extended.writeUIntLE(999, 24, 3);
    extended.writeUIntLE(499, 27, 3);
    assert.deepEqual(getImageDimensions(extended, 'webp'), { width: 1000, height: 500 });
  });

  it('reads SVG size from attributes or the viewBox and ignores percentages', () => {
    assert.deepEqual(getImageDimensions(Buffer.from('<svg width="24px" height="12">'), 'svg'), { width: 24, height: 12 });
    assert.deepEqual(getImageDimensions(Buffer.from('<svg width="100%" viewBox="0 0 48 32">'), 'svg'), { width: 48, height: 32 });
    assert.equal(getImageDimensions(Buffer.from('<svg width="100%">'), 'svg'), undefined);
  });

  it('returns undefined for truncated or mismatched data', () => {
    assert.equal(getImageDimensions(Buffer.from([1, 2, 3]), 'png'), undefined);
    assert.equal(getImageDimensions(Buffer.from([1, 2, 3, 4]), 'jpg'), undefined);
  });
});

describe('buildTextSnippet', () => {
  it('keeps the first lines and marks longer files as truncated', () => {
    const text = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`).join('\n');
    const snippet = buildTextSnippet(Buffer.from(text), false);
    assert.equal(snippet?.text.split('\n').length, 15);
    assert.equal(snippet?.truncated, true);
  });

  it('does not truncate a short, complete file', () => {
    assert.deepEqual(buildTextSnippet(Buffer.from('a\r\nb\r\n'), false), { text: 'a\nb', truncated: false });
  });

  it('rejects binary content', () => {
    assert.equal(buildTextSnippet(Buffer.from([0x41, 0x00, 0x42]), false), undefined);
  });
});

describe('fenceFor and getTextLanguageId', () => {
  it('uses a fence longer than any backtick run in the text', () => {
    assert.equal(fenceFor('plain'), '```');
    assert.equal(fenceFor('a ```js``` b'), '````');
  });

  it('maps extensions to language ids', () => {
    assert.equal(getTextLanguageId('README.MD'), 'markdown');
    assert.equal(getTextLanguageId('app.tsx'), 'typescriptreact');
    assert.equal(getTextLanguageId('photo.png'), undefined);
  });
});
