import * as path from 'path';
import { isInside, passesIncludeExclude } from '../smart/pathUtil';

export type ActionTarget = 'file' | 'folder' | 'both';
export type TerminalMode = 'new' | 'reuse';
export type ShellKind = 'posix' | 'powershell' | 'cmd';

/** A validated `actionItem` entry. `include` and `exclude` are already prefixed for matching against a root-relative path. */
export type ActionItem = {
  name?: string;
  command: string;
  args: string[];
  target: ActionTarget;
  include: string[];
  exclude: string[];
  cwd?: string;
  env: Record<string, string>;
  envFile: string[];
  terminal: TerminalMode;
  terminalName?: string;
  focus: boolean;
};

/** The `actionItem` setting as written by the user, before validation. */
export type ActionItemSetting = {
  name?: string;
  command: string;
  args?: string[];
  target?: ActionTarget;
  include?: string | string[];
  exclude?: string | string[];
  cwd?: string;
  env?: Record<string, string>;
  envFile?: string | string[];
  terminal?: TerminalMode;
  terminalName?: string;
  focus?: boolean;
};

export type ActionSubject = { path: string; kind: 'file' | 'folder'; isRoot?: boolean };
export type ActionRoot = { basePath: string; name: string };
export type ActionEnvironment = {
  workspaceFolders: string[];
  workspaceFolderNames: string[];
  userHome: string;
  env: Record<string, string | undefined>;
};

/** `undefined` marks a variable that exists but has no value for this item, e.g. a file variable of a folder. */
export type ActionVars = {
  values: Record<string, string | undefined>;
  workspaceFolders: string[];
  env: Record<string, string | undefined>;
};

export type ResolvedAction = {
  commandLine: string;
  cwd: string;
  env: Record<string, string>;
  envFiles: string[];
  terminalName: string;
  terminal: TerminalMode;
  focus: boolean;
};

/** A message that is safe to show to the user as it is. */
export class ActionError extends Error {}

const TARGETS: readonly ActionTarget[] = ['file', 'folder', 'both'];
const TERMINAL_MODES: readonly TerminalMode[] = ['new', 'reuse'];

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const isScalar = (value: unknown): value is string | number | boolean => ['string', 'number', 'boolean'].includes(typeof value);

/** Root-relative globs match at any depth, like the include and exclude of a path entry. */
function toGlobs(value: unknown, field: string, warn: (message: string) => void): string[] {
  const list = value === undefined || value === null ? [] : ([] as unknown[]).concat(value);
  const globs: string[] = [];
  for (const entry of list) {
    if (typeof entry !== 'string') {
      warn(`"${field}" must be a string or an array of strings`);
      continue;
    }
    const glob = entry.trim().replace(/\\/g, '/').replace(/^\.\//, '');
    if (glob) globs.push(glob.startsWith('**/') ? glob : `**/${glob}`);
  }
  return globs;
}

/** Validates the `actionItem` setting of one path entry. Invalid entries are skipped and reported through `warn`. */
export function parseActionItems(raw: unknown, warn: (message: string) => void = () => undefined): ActionItem[] {
  if (raw === undefined || raw === null || raw === '') return [];
  const entries = Array.isArray(raw) ? raw : [raw];
  const actions: ActionItem[] = [];

  entries.forEach((entry, index) => {
    const label = Array.isArray(raw) ? `actionItem[${index}]` : 'actionItem';
    const problem = (message: string) => warn(`${label}: ${message}`);
    if (!isRecord(entry)) return problem('must be an object');
    if (typeof entry.command !== 'string' || !entry.command.trim()) return problem('"command" is required');

    let target: ActionTarget = 'file';
    if (entry.target !== undefined) {
      if (TARGETS.includes(entry.target as ActionTarget)) target = entry.target as ActionTarget;
      else problem(`"target" must be one of ${TARGETS.join(', ')}; using "file"`);
    }

    let terminal: TerminalMode = 'new';
    if (entry.terminal !== undefined) {
      if (TERMINAL_MODES.includes(entry.terminal as TerminalMode)) terminal = entry.terminal as TerminalMode;
      else problem(`"terminal" must be one of ${TERMINAL_MODES.join(', ')}; using "new"`);
    }

    const args: string[] = [];
    if (entry.args !== undefined) {
      if (Array.isArray(entry.args) && entry.args.every(isScalar)) args.push(...entry.args.map(String));
      else problem('"args" must be an array of strings');
    }

    const env: Record<string, string> = {};
    if (entry.env !== undefined) {
      if (isRecord(entry.env)) {
        for (const [key, value] of Object.entries(entry.env)) {
          if (isScalar(value)) env[key] = String(value);
          else problem(`"env.${key}" must be a string`);
        }
      } else problem('"env" must be an object');
    }

    const envFile: string[] = [];
    for (const file of entry.envFile === undefined ? [] : ([] as unknown[]).concat(entry.envFile)) {
      if (typeof file === 'string' && file.trim()) envFile.push(file.trim());
      else problem('"envFile" must be a path or an array of paths');
    }

    const text = (value: unknown, field: string) => {
      if (value === undefined) return undefined;
      if (typeof value === 'string' && value.trim()) return value;
      problem(`"${field}" must be a non-empty string`);
      return undefined;
    };

    actions.push({
      name: text(entry.name, 'name'),
      command: entry.command.trim(),
      args,
      target,
      include: toGlobs(entry.include, 'include', problem),
      exclude: toGlobs(entry.exclude, 'exclude', problem),
      cwd: text(entry.cwd, 'cwd'),
      env,
      envFile,
      terminal,
      terminalName: text(entry.terminalName, 'terminalName'),
      focus: typeof entry.focus === 'boolean' ? entry.focus : true,
    });
  });

  return actions;
}

/** Splits typed text into arguments on whitespace; single or double quotes keep a value with spaces together. */
export function splitArgs(text: string): string[] {
  const args: string[] = [];
  let current = '';
  let quote: string | undefined;
  let started = false;
  for (const char of text) {
    if (quote) {
      if (char === quote) quote = undefined;
      else current += char;
    } else if (char === '"' || char === "'") {
      quote = char;
      started = true;
    } else if (/\s/.test(char)) {
      if (started) args.push(current);
      current = '';
      started = false;
    } else {
      current += char;
      started = true;
    }
  }
  if (started) args.push(current);
  return args;
}

/** The inverse of `splitArgs`, used to show existing arguments in an input box. */
export function joinArgs(args: readonly string[]): string {
  return args.map((arg) => (arg === '' || /[\s"']/.test(arg) ? `"${arg.replace(/"/g, '')}"` : arg)).join(' ');
}

/** Whether the action shows for an item. `relPath` is relative to the root; an empty one is the root folder itself, which only `target` decides. */
export function appliesTo(action: ActionItem, kind: 'file' | 'folder', relPath: string): boolean {
  if (action.target !== 'both' && action.target !== kind) return false;
  if (!relPath) return true;
  return passesIncludeExclude(relPath, action.include, action.exclude);
}

/** Root-relative path used for include and exclude. A root folder is empty and a root file is its name. */
export function relativeForMatching(root: ActionRoot, subject: ActionSubject): string {
  if (subject.isRoot) return subject.kind === 'folder' ? '' : path.basename(subject.path);
  return path.relative(root.basePath, subject.path).replace(/\\/g, '/');
}

const toNative = (p: string) => (path.sep === '\\' ? p.replace(/\//g, '\\') : p);

export function buildActionVars(subject: ActionSubject, root: ActionRoot, environment: ActionEnvironment): ActionVars {
  const itemPath = toNative(subject.path);
  const rootPath = toNative(root.basePath);
  const isFile = subject.kind === 'file';
  const folderPath = isFile ? path.dirname(itemPath) : itemPath;
  const relative = (from: string, to: string) => path.relative(from, to) || '';
  const workspaceFolders = environment.workspaceFolders.map(toNative);
  const containing = workspaceFolders.find((folder) => isInside(folder, itemPath));
  const fileOnly = (value: string) => (isFile ? value : undefined);
  const ext = path.extname(itemPath);
  const fileName = path.basename(itemPath);

  const values: Record<string, string | undefined> = {
    filePath: fileOnly(itemPath),
    fileName: fileOnly(fileName),
    fileBaseName: fileOnly(ext ? fileName.slice(0, -ext.length) : fileName),
    fileExt: fileOnly(ext),
    fileRelativePath: fileOnly(relative(rootPath, itemPath) || fileName),
    fileWorkspaceRelativePath: isFile && containing ? relative(containing, itemPath) : undefined,
    folderPath,
    folderName: path.basename(folderPath),
    folderRelativePath: relative(rootPath, folderPath) || '.',
    folderWorkspaceRelativePath: containing ? relative(containing, folderPath) || '.' : undefined,
    rootPath,
    rootName: root.name,
    workspaceFolder: workspaceFolders[0],
    workspaceFolderName: environment.workspaceFolderNames[0],
    workspaceFolderBasename: workspaceFolders[0] ? path.basename(workspaceFolders[0]) : undefined,
    userHome: environment.userHome ? toNative(environment.userHome) : undefined,
    pathSeparator: path.sep,
  };
  return { values, workspaceFolders, env: environment.env };
}

function lookupEnv(env: Record<string, string | undefined>, name: string): string | undefined {
  if (env[name] !== undefined) return env[name];
  if (path.sep !== '\\') return undefined;
  const key = Object.keys(env).find((candidate) => candidate.toLowerCase() === name.toLowerCase());
  return key === undefined ? undefined : env[key];
}

function lookup(expression: string, vars: ActionVars): string {
  const full = `\${${expression}}`;
  const trimmed = expression.trim();

  const envMatch = /^env:(.+)$/.exec(trimmed);
  if (envMatch) {
    const value = lookupEnv(vars.env, envMatch[1].trim());
    if (value === undefined) throw new ActionError(`The environment variable in ${full} is not set.`);
    return value;
  }

  const indexed = /^workspaceFolders\[(\d+)\]/.exec(trimmed);
  if (indexed) {
    const value = vars.workspaceFolders[Number(indexed[1])];
    if (value === undefined) throw new ActionError(`${full} does not match an open workspace folder.`);
    return value;
  }

  // A trailing `:label`, as in `${workspaceFolder: Docs}`, only names the folder in path settings
  const name = trimmed.replace(/\s*:.*$/, '');
  if (!(name in vars.values)) throw new ActionError(`Unknown variable ${full}.`);
  const value = vars.values[name];
  if (value === undefined) {
    throw new ActionError(
      /^file/.test(name) ? `${full} is only available for files. Set "target" to "file" or use a folder variable.` : `${full} has no value here.`,
    );
  }
  return value;
}

/** Replaces every `${name}`. With `shell`, a value is quoted for that shell unless the template already puts it in quotes. */
export function resolveTemplate(template: string, vars: ActionVars, shell?: ShellKind): string {
  let result = '';
  let open: string | undefined;
  for (let i = 0; i < template.length; i++) {
    const char = template[i];
    if (char === '$' && template[i + 1] === '{') {
      const end = template.indexOf('}', i + 2);
      if (end !== -1) {
        const value = lookup(template.slice(i + 2, end), vars);
        result += shell && !open ? quoteArg(value, shell) : value;
        i = end;
        continue;
      }
    }
    if (char === '"' || char === "'") {
      if (!open) open = char;
      else if (open === char) open = undefined;
    }
    result += char;
  }
  return result;
}

export function detectShell(shellPath: string | undefined): ShellKind {
  const name = path.basename((shellPath ?? '').replace(/\\/g, '/')).toLowerCase().replace(/\.exe$/, '');
  if (name === 'cmd') return 'cmd';
  if (name === 'powershell' || name === 'pwsh') return 'powershell';
  return 'posix';
}

/** Quotes a value only when the shell would split or interpret it; an empty value is always quoted. */
export function quoteArg(value: string, shell: ShellKind): string {
  if (shell === 'cmd') return value === '' || /[\s&|<>^()%!"]/.test(value) ? `"${value.replace(/"/g, '\\"')}"` : value;
  // A backslash is special for POSIX shells, which also run on Windows (Git Bash)
  const safe = shell === 'powershell' ? /^[\w@%+=:,./\\-]+$/ : /^[\w@%+=:,./-]+$/;
  if (safe.test(value)) return value;
  return `'${value.replace(/'/g, shell === 'powershell' ? "''" : `'\\''`)}'`;
}

/** Parses the text of a `.env` file. Values are taken literally; there is no `${VAR}` expansion. */
export function parseEnvFile(text: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const rawLine of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = /^(?:export\s+)?([A-Za-z_][\w.-]*)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    const [, key, rest] = match;
    const quote = rest[0];
    if (quote === '"' || quote === "'") {
      const end = rest.indexOf(quote, 1);
      if (end !== -1) {
        const inner = rest.slice(1, end);
        env[key] = quote === '"' ? inner.replace(/\\n/g, '\n').replace(/\\"/g, '"') : inner;
        continue;
      }
    }
    env[key] = rest.replace(/\s+#.*$/, '').trim();
  }
  return env;
}

/** Resolves the variables of an action for one item. Throws an `ActionError` when a variable cannot be resolved. */
export function resolveAction(action: ActionItem, vars: ActionVars, shell: ShellKind, rootPath: string): ResolvedAction {
  const raw = (template: string) => resolveTemplate(template, vars);
  const commandLine = [resolveTemplate(action.command, vars, shell), ...action.args.map((arg) => quoteArg(raw(arg), shell))].join(' ');
  const base = vars.values.workspaceFolder || rootPath;
  const absolute = (value: string) => path.resolve(base, value);

  return {
    // PowerShell needs the call operator to run a quoted path
    commandLine: shell === 'powershell' && /^['"]/.test(commandLine) ? `& ${commandLine}` : commandLine,
    cwd: absolute(raw(action.cwd ?? '${folderPath}')),
    env: Object.fromEntries(Object.entries(action.env).map(([key, value]) => [key, raw(value)])),
    envFiles: action.envFile.map((file) => absolute(raw(file))),
    terminalName: raw(action.terminalName ?? action.name ?? action.command),
    terminal: action.terminal,
    focus: action.focus,
  };
}
