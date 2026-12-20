import assert from 'node:assert/strict';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import {
    ActionError,
    ActionItem,
    appliesTo,
    buildActionVars,
    detectShell,
    joinArgs,
    parseActionItems,
    parseEnvFile,
    quoteArg,
    relativeForMatching,
    resolveAction,
    resolveTemplate,
    splitArgs,
} from '../utils/actionItem';

const ws = path.resolve('/ws');
const root = { basePath: path.join(ws, 'scripts'), name: 'Scripts' };
const environment = { workspaceFolders: [ws], workspaceFolderNames: ['ws'], userHome: path.resolve('/home/me'), env: { FOO: 'bar' } };
const fileSubject = { path: path.join(root.basePath, 'sub', 'run.test.js'), kind: 'file' as const };
const folderSubject = { path: path.join(root.basePath, 'sub'), kind: 'folder' as const };
const rootSubject = { path: root.basePath, kind: 'folder' as const, isRoot: true };
const fileVars = () => buildActionVars(fileSubject, root, environment);
const folderVars = () => buildActionVars(folderSubject, root, environment);

const action = (overrides: Partial<ActionItem> = {}): ActionItem => ({
  command: 'node ${fileName}',
  args: [],
  target: 'file',
  include: [],
  exclude: [],
  env: {},
  envFile: [],
  terminal: 'new',
  focus: true,
  ...overrides,
});

describe('action item parsing', () => {
  it('accepts one object or an array and applies the defaults', () => {
    const [single] = parseActionItems({ command: 'node a.js' });
    assert.deepEqual(single, {
      name: undefined,
      command: 'node a.js',
      args: [],
      target: 'file',
      include: [],
      exclude: [],
      cwd: undefined,
      env: {},
      envFile: [],
      terminal: 'new',
      terminalName: undefined,
      focus: true,
    });
    assert.equal(parseActionItems([{ command: 'a' }, { command: 'b' }]).length, 2);
    assert.deepEqual(parseActionItems(undefined), []);
  });

  it('skips entries without a command and reports them', () => {
    const warnings: string[] = [];
    assert.deepEqual(parseActionItems([{ name: 'x' }, 'text', { command: 'ok' }], (w) => warnings.push(w)).map((a) => a.command), ['ok']);
    assert.equal(warnings.length, 2);
    assert.match(warnings[0], /actionItem\[0\].*command/);
  });

  it('falls back for invalid target and terminal values', () => {
    const warnings: string[] = [];
    const [parsed] = parseActionItems({ command: 'a', target: 'all', terminal: 'tab' }, (w) => warnings.push(w));
    assert.equal(parsed.target, 'file');
    assert.equal(parsed.terminal, 'new');
    assert.equal(warnings.length, 2);
  });

  it('prefixes globs so they match at any depth and keeps scalar env values', () => {
    const [parsed] = parseActionItems({
      command: 'a',
      include: ['*.js', '**/tests', './src/*.ts'],
      exclude: 'dist',
      env: { A: 'x', B: 1, C: true },
      envFile: ['.env', '/abs/.env'],
      args: ['--n', 2],
    });
    assert.deepEqual(parsed.include, ['**/*.js', '**/tests', '**/src/*.ts']);
    assert.deepEqual(parsed.exclude, ['**/dist']);
    assert.deepEqual(parsed.env, { A: 'x', B: '1', C: 'true' });
    assert.deepEqual(parsed.envFile, ['.env', '/abs/.env']);
    assert.deepEqual(parsed.args, ['--n', '2']);
  });
});

describe('action item matching', () => {
  it('honours the target', () => {
    assert.equal(appliesTo(action({ target: 'file' }), 'file', 'a.js'), true);
    assert.equal(appliesTo(action({ target: 'file' }), 'folder', 'sub'), false);
    assert.equal(appliesTo(action({ target: 'folder' }), 'folder', 'sub'), true);
    assert.equal(appliesTo(action({ target: 'both' }), 'file', 'a.js'), true);
    assert.equal(appliesTo(action({ target: 'both' }), 'folder', 'sub'), true);
  });

  it('applies include and then exclude', () => {
    const [parsed] = parseActionItems({ command: 'a', include: '*.js', exclude: '*.test.js' });
    assert.equal(appliesTo(parsed, 'file', 'sub/a.js'), true);
    assert.equal(appliesTo(parsed, 'file', 'sub/a.md'), false);
    assert.equal(appliesTo(parsed, 'file', 'sub/a.test.js'), false);
  });

  it('lets only the target decide for the root folder', () => {
    const [parsed] = parseActionItems({ command: 'a', target: 'folder', include: '*.js' });
    assert.equal(appliesTo(parsed, 'folder', relativeForMatching(root, rootSubject)), true);
    assert.equal(relativeForMatching(root, fileSubject), 'sub/run.test.js');
    assert.equal(relativeForMatching(root, { path: root.basePath, kind: 'file', isRoot: true }), 'scripts');
  });
});

describe('action item arguments', () => {
  it('splits on whitespace and keeps quoted values together', () => {
    assert.deepEqual(splitArgs('--config "my dir/a.ts" --runTestsByPath ${filePath}'), ['--config', 'my dir/a.ts', '--runTestsByPath', '${filePath}']);
    assert.deepEqual(splitArgs('  '), []);
    assert.deepEqual(splitArgs('a "" b'), ['a', '', 'b']);
  });

  it('joins arguments so that splitting gives them back', () => {
    const args = ['--name', 'two words', ''];
    assert.deepEqual(splitArgs(joinArgs(args)), args);
  });
});

describe('action item variables', () => {
  it('builds the file variables', () => {
    const { values } = fileVars();
    assert.equal(values.filePath, fileSubject.path);
    assert.equal(values.fileName, 'run.test.js');
    assert.equal(values.fileBaseName, 'run.test');
    assert.equal(values.fileExt, '.js');
    assert.equal(values.fileRelativePath, path.join('sub', 'run.test.js'));
    assert.equal(values.fileWorkspaceRelativePath, path.join('scripts', 'sub', 'run.test.js'));
    assert.equal(values.folderPath, folderSubject.path);
    assert.equal(values.folderName, 'sub');
    assert.equal(values.folderRelativePath, 'sub');
    assert.equal(values.rootPath, root.basePath);
    assert.equal(values.rootName, 'Scripts');
    assert.equal(values.workspaceFolder, ws);
    assert.equal(values.workspaceFolderBasename, 'ws');
  });

  it('leaves the file variables of a folder without a value', () => {
    const { values } = folderVars();
    assert.equal(values.filePath, undefined);
    assert.equal(values.folderPath, folderSubject.path);
    assert.equal(buildActionVars(rootSubject, root, environment).values.folderRelativePath, '.');
  });

  it('resolves variables, indexed workspace folders and environment variables', () => {
    assert.equal(resolveTemplate('node ${fileName} ${workspaceFolders[0]} ${env:FOO}', fileVars()), `node run.test.js ${ws} bar`);
    assert.equal(resolveTemplate('${workspaceFolder: Docs}', fileVars()), ws);
  });

  it('rejects unknown variables, missing values and file variables of a folder', () => {
    assert.throws(() => resolveTemplate('${nope}', fileVars()), (e: unknown) => e instanceof ActionError && /Unknown variable/.test(e.message));
    assert.throws(() => resolveTemplate('${env:MISSING}', fileVars()), ActionError);
    assert.throws(() => resolveTemplate('${workspaceFolders[3]}', fileVars()), ActionError);
    assert.throws(() => resolveTemplate('node ${fileName}', folderVars()), (e: unknown) => e instanceof ActionError && /only available for files/.test(e.message));
  });
});

describe('shell quoting', () => {
  it('detects the shell from its path', () => {
    assert.equal(detectShell('C:\\Windows\\System32\\cmd.exe'), 'cmd');
    assert.equal(detectShell('C:\\Program Files\\PowerShell\\7\\pwsh.exe'), 'powershell');
    assert.equal(detectShell('/bin/zsh'), 'posix');
    assert.equal(detectShell(undefined), 'posix');
  });

  it('quotes only values that need it', () => {
    assert.equal(quoteArg('a/b.js', 'posix'), 'a/b.js');
    assert.equal(quoteArg('my file.js', 'posix'), "'my file.js'");
    assert.equal(quoteArg("it's", 'posix'), `'it'\\''s'`);
    assert.equal(quoteArg('C:\\a\\b.js', 'posix'), "'C:\\a\\b.js'");
    assert.equal(quoteArg('C:\\a\\b.js', 'powershell'), 'C:\\a\\b.js');
    assert.equal(quoteArg("it's", 'powershell'), "'it''s'");
    assert.equal(quoteArg('my file.js', 'cmd'), '"my file.js"');
    assert.equal(quoteArg('', 'posix'), "''");
  });

  it('quotes a substituted value but leaves a value that the template already quotes', () => {
    const vars = buildActionVars({ path: path.join(root.basePath, 'my file.js'), kind: 'file' }, root, environment);
    assert.equal(resolveTemplate('node ${fileName}', vars, 'posix'), "node 'my file.js'");
    assert.equal(resolveTemplate('node "${fileName}"', vars, 'posix'), 'node "my file.js"');
    assert.equal(resolveTemplate("node '${fileName}'", vars, 'posix'), "node 'my file.js'");
  });
});

describe('env files', () => {
  it('parses keys, quotes, comments and export', () => {
    const env = parseEnvFile(['# comment', '', 'A=1', 'export B = two words ', 'C="quoted # not a comment"', "D='raw \\n'", 'E=value # trailing', 'F="line\\nbreak"', 'bad line'].join('\n'));
    assert.deepEqual(env, { A: '1', B: 'two words', C: 'quoted # not a comment', D: 'raw \\n', E: 'value', F: 'line\nbreak' });
  });

  it('handles CRLF and a byte order mark', () => {
    assert.deepEqual(parseEnvFile('\uFEFFA=1\r\nB=2\r\n'), { A: '1', B: '2' });
  });
});

describe('resolving an action', () => {
  it('builds the command line with quoted arguments, cwd, env and files', () => {
    const resolved = resolveAction(
      action({
        command: 'node',
        args: ['${fileName}', '--root=${rootPath}'],
        cwd: '${workspaceFolder}',
        env: { ROOT: '${rootPath}' },
        envFile: ['.env', '${workspaceFolder}/other.env'],
        terminalName: 'run ${fileName}',
      }),
      fileVars(),
      'posix',
      root.basePath,
    );
    assert.equal(resolved.commandLine, `node run.test.js ${quoteArg(`--root=${root.basePath}`, 'posix')}`);
    assert.equal(resolved.cwd, ws);
    assert.deepEqual(resolved.env, { ROOT: root.basePath });
    assert.deepEqual(resolved.envFiles, [path.join(ws, '.env'), path.join(ws, 'other.env')]);
    assert.equal(resolved.terminalName, 'run run.test.js');
  });

  it('defaults cwd to the folder of the item and resolves a relative cwd against the workspace folder', () => {
    assert.equal(resolveAction(action(), fileVars(), 'posix', root.basePath).cwd, folderSubject.path);
    assert.equal(resolveAction(action({ cwd: 'packages/app' }), fileVars(), 'posix', root.basePath).cwd, path.join(ws, 'packages', 'app'));
  });

  it('adds the call operator for a quoted command in PowerShell', () => {
    const vars = buildActionVars({ path: path.join(root.basePath, 'my tool.exe'), kind: 'file' }, root, environment);
    assert.match(resolveAction(action({ command: '${filePath}' }), vars, 'powershell', root.basePath).commandLine, /^& '/);
  });

  it('throws when a variable of the action cannot be resolved', () => {
    assert.throws(() => resolveAction(action({ command: 'node ${fileName}' }), folderVars(), 'posix', root.basePath), ActionError);
  });
});
