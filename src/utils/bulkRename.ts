import * as path from 'path';
import { isWindows as defaultIsWindows, windowsInvalidName } from '../constants';

// Pure helpers for bulk rename. Must not import `vscode` so they can run under `node --test`.

export const DEFAULT_BULK_RENAME_PATTERN = '${name}_${index}.${ext}';

export const BULK_RENAME_PLACEHOLDERS = '${name} ${index} ${index+N} ${index-N} ${ext}';

export type SelectionKind = 'file' | 'folder';

export type Token = { kind: 'text'; value: string } | { kind: 'name' } | { kind: 'ext' } | { kind: 'index'; offset: number };

export interface PlanEntry {
  src: string;
  dest: string;
  dir: string;
  oldName: string;
  newName: string;
}

export interface Step {
  from: string;
  to: string;
}

export type ParseResult = { ok: true; tokens: Token[] } | { ok: false; error: string };
export type BuildResult = { ok: true; entries: PlanEntry[] } | { ok: false; error: string };

const PLACEHOLDER = /^\$\{\s*(?:(name|ext)|(index)(?:\s*([+-])\s*(\d{1,9}))?)\s*\}/;
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
const MAX_NAME_LENGTH = 255;

export function parsePattern(pattern: string): ParseResult {
  const tokens: Token[] = [];
  let text = '';
  let i = 0;

  while (i < pattern.length) {
    if (pattern.startsWith('${', i)) {
      const match = PLACEHOLDER.exec(pattern.slice(i));
      if (!match) {
        const close = pattern.indexOf('}', i);
        const snippet = close === -1 ? pattern.slice(i) : pattern.slice(i, close + 1);
        return { ok: false, error: `Unknown or malformed placeholder "${snippet}". Use ${BULK_RENAME_PLACEHOLDERS}.` };
      }
      if (text) tokens.push({ kind: 'text', value: text });
      text = '';
      if (match[1] === 'name') tokens.push({ kind: 'name' });
      else if (match[1] === 'ext') tokens.push({ kind: 'ext' });
      else tokens.push({ kind: 'index', offset: match[3] ? (match[3] === '-' ? -1 : 1) * Number(match[4]) : 0 });
      i += match[0].length;
    } else {
      text += pattern[i];
      i++;
    }
  }

  if (text) tokens.push({ kind: 'text', value: text });
  return { ok: true, tokens };
}

/** Splits a base name into name and extension (without the dot). Folders never have an extension. */
export function splitName(fileName: string, kind: SelectionKind): { name: string; ext: string } {
  if (kind === 'folder') return { name: fileName, ext: '' };
  const ext = path.extname(fileName).slice(1);
  return { name: ext ? fileName.slice(0, -(ext.length + 1)) : fileName, ext };
}

/** Adds `_${index}` (before a trailing `.${ext}`) when nothing else would make the names unique. */
function withAutoIndex(tokens: Token[]): Token[] {
  if (tokens.some((t) => t.kind === 'index' || t.kind === 'name')) return tokens;

  const last = tokens[tokens.length - 1];
  const beforeLast = tokens[tokens.length - 2];
  const index: Token[] = [{ kind: 'text', value: '_' }, { kind: 'index', offset: 0 }];

  if (last?.kind === 'ext' && beforeLast?.kind === 'text' && beforeLast.value.endsWith('.')) {
    const stem = beforeLast.value.slice(0, -1);
    return [...tokens.slice(0, -2), ...(stem ? [{ kind: 'text', value: stem } as Token] : []), ...index, { kind: 'text', value: '.' }, last];
  }
  return [...tokens, ...index];
}

function render(tokens: Token[], parts: { name: string; ext: string; index: number }): { ok: true; value: string } | { ok: false; error: string } {
  let out = '';
  let prev: Token | undefined;

  for (const token of tokens) {
    if (token.kind === 'text') out += token.value;
    else if (token.kind === 'name') out += parts.name;
    else if (token.kind === 'index') {
      const value = parts.index + token.offset;
      if (value < 0) return { ok: false, error: 'Index offset produces a negative number.' };
      out += String(value);
    } else if (parts.ext) out += parts.ext;
    else if (prev?.kind === 'text' && prev.value.endsWith('.') && out.endsWith('.')) out = out.slice(0, -1);
    prev = token;
  }
  return { ok: true, value: out };
}

export function buildRenamePlan(
  sources: string[],
  pattern: string,
  options: { kind: SelectionKind; requireExtensionInPattern: boolean },
): BuildResult {
  const trimmed = pattern.trim();
  if (!trimmed) return { ok: false, error: 'Pattern is required.' };

  const parsed = parsePattern(trimmed);
  if (!parsed.ok) return parsed;

  const usesExt = parsed.tokens.some((t) => t.kind === 'ext');
  const tokens = withAutoIndex(parsed.tokens);
  const keepOriginalExt = !options.requireExtensionInPattern && !usesExt && options.kind === 'file';
  const entries: PlanEntry[] = [];

  for (let index = 0; index < sources.length; index++) {
    const src = sources[index];
    const oldName = path.basename(src);
    const dir = path.dirname(src);
    const { name, ext } = splitName(oldName, options.kind);

    const rendered = render(tokens, { name, ext, index });
    if (!rendered.ok) return rendered;

    const newName = keepOriginalExt && ext ? `${rendered.value}.${ext}` : rendered.value;
    entries.push({ src, dir, oldName, newName, dest: path.join(dir, newName) });
  }
  return { ok: true, entries };
}

export function validateName(name: string, isWindows = defaultIsWindows): string | undefined {
  if (!name) return 'Name is empty.';
  if (name === '.' || name === '..') return `"${name}" is not a valid name.`;
  if (/[\\/]/.test(name)) return `"${name}" contains a path separator.`;
  if (/[\u0000-\u001f]/.test(name)) return `"${name}" contains control characters.`;
  if (name.length > MAX_NAME_LENGTH) return `"${name.slice(0, 20)}…" is longer than ${MAX_NAME_LENGTH} characters.`;
  if (isWindows) {
    if (windowsInvalidName.test(name)) return `"${name}" contains invalid characters (< > : " | ? *).`;
    if (/[ .]$/.test(name)) return `"${name}" cannot end with a space or a dot.`;
    if (WINDOWS_RESERVED.test(name)) return `"${name}" is a reserved name.`;
  }
  return undefined;
}

export function makeKey(caseInsensitive: boolean) {
  return (p: string) => {
    const normalized = p.replace(/\\/g, '/');
    return caseInsensitive ? normalized.toLowerCase() : normalized;
  };
}

export interface ValidationContext {
  /** Keys (see `makeKey`) of target paths that already exist on disk. */
  existingKeys: Set<string>;
  key: (p: string) => string;
  isWindows?: boolean;
}

export function validateRenamePlan(entries: PlanEntry[], ctx: ValidationContext): { changes: PlanEntry[]; errors: string[] } {
  const errors: string[] = [];
  const changes = entries.filter((e) => e.dest !== e.src);
  const unchanged = entries.filter((e) => e.dest === e.src);
  const vacated = new Set(changes.map((e) => ctx.key(e.src)));
  const occupied = new Set(unchanged.map((e) => ctx.key(e.src)));
  const seen = new Map<string, PlanEntry>();

  for (const entry of changes) {
    const nameError = validateName(entry.newName, ctx.isWindows);
    if (nameError) {
      errors.push(nameError);
      continue;
    }

    const destKey = ctx.key(entry.dest);
    const clash = seen.get(destKey);
    if (clash) {
      errors.push(`"${clash.oldName}" and "${entry.oldName}" would both be named "${entry.newName}".`);
      continue;
    }
    seen.set(destKey, entry);

    if (occupied.has(destKey)) {
      errors.push(`"${entry.newName}" is already used by another selected item.`);
    } else if (destKey !== ctx.key(entry.src) && !vacated.has(destKey) && ctx.existingKeys.has(destKey)) {
      errors.push(`"${entry.newName}" already exists in "${path.basename(entry.dir) || entry.dir}".`);
    }
  }
  return { changes, errors };
}

/**
 * Orders renames so swaps, chains and case-only changes work: entries whose target is another entry's
 * source (or only differs by case) hop through a temporary name first.
 */
export function orderForExecution(entries: Array<Pick<PlanEntry, 'src' | 'dest'>>, key: (p: string) => string, tempSeed = 'tmp'): Step[] {
  const sourceKeys = new Set(entries.map((e) => key(e.src)));
  const direct: Step[] = [];
  const hopOut: Step[] = [];
  const hopIn: Step[] = [];

  entries.forEach((entry, i) => {
    const destKey = key(entry.dest);
    const conflicted = destKey === key(entry.src) || sourceKeys.has(destKey);
    if (!conflicted) {
      direct.push({ from: entry.src, to: entry.dest });
      return;
    }
    const temp = path.join(path.dirname(entry.src), `.__bulk_${tempSeed}_${i}`);
    hopOut.push({ from: entry.src, to: temp });
    hopIn.push({ from: temp, to: entry.dest });
  });

  return [...hopOut, ...direct, ...hopIn];
}

export function classifySelection(types: Array<SelectionKind>): SelectionKind | 'mixed' | 'empty' {
  if (!types.length) return 'empty';
  const first = types[0];
  return types.every((t) => t === first) ? first : 'mixed';
}

/** Returns the first selected path that sits inside another selected path, if any. */
export function findNestedSelection(paths: string[], key: (p: string) => string): { parent: string; child: string } | undefined {
  const keyed = paths.map((p) => ({ p, k: key(p).replace(/\/+$/, '') }));
  for (const child of keyed) {
    const parent = keyed.find((other) => other !== child && child.k.startsWith(`${other.k}/`));
    if (parent) return { parent: parent.p, child: child.p };
  }
  return undefined;
}
