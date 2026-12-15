import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, it } from 'node:test';
import { parseCodeWorkspace, workspaceNameFromFile } from '../utils/codeWorkspace';

const file = path.resolve('/work/space/app.code-workspace');

describe('code workspace files', () => {
  it('reads JSONC with comments and trailing commas', () => {
    const text = `{
      // folders
      "folders": [
        { "path": "api", "name": "API" },
        { "path": "../shared" /* inline */ },
      ],
      "settings": { "url": "http://x//y" },
    }`;
    const result = parseCodeWorkspace(text, file);
    assert.ok(result.ok);
    assert.deepEqual(result.paths, [{ basePath: path.resolve('/work/space/api'), name: 'API' }, path.resolve('/work/shared')]);
  });

  it('keeps absolute folders and skips remote ones', () => {
    const abs = path.resolve('/other/place');
    const result = parseCodeWorkspace(JSON.stringify({ folders: [{ path: abs }, { uri: 'vscode-remote://x/y' }] }), file);
    assert.ok(result.ok);
    assert.deepEqual(result.paths, [abs]);
    assert.equal(result.skippedFolders, 1);
  });

  it('fails with a reason for broken, empty and remote-only files', () => {
    for (const text of ['{ "folders": [', '[]', '{}', '{"folders": []}', '{"folders": [{"uri": "vscode-remote://x"}]}']) {
      const result = parseCodeWorkspace(text, file);
      assert.equal(result.ok, false, text);
      assert.ok(!result.ok && result.error);
    }
  });

  it('names a workspace after its file', () => {
    assert.equal(workspaceNameFromFile('/a/My App.code-workspace'), 'My App');
    assert.equal(workspaceNameFromFile('/a/.code-workspace'), '.code-workspace');
  });
});
