import micromatch from 'micromatch';
import { isCaseInsensitiveFileSystem } from '../constants';
import { isSafeBranch } from './gitLog';
import { DEFAULT_TIMELINE, TIMELINE_IDS, timelineLabel } from './timeline';
import {
    CompanionTemplate,
    DEFAULT_COMMIT_PAGE_SIZE,
    DEFAULT_CONTRIBUTOR_LEVEL,
    DEFAULT_LIMIT,
    DEFAULT_LIMIT_RECENT,
    MAX_COMMIT_PAGE_SIZE,
    MAX_CONTRIBUTOR_LEVEL,
    MAX_LIMIT,
    ParseResult,
    ResolvedSmart,
    SMART_KINDS,
    SmartKind,
} from './types';

const HOUR_MS = 3_600_000;
const SINCE_RE = /^\s*(\d+(?:\.\d+)?)\s*([hd])\s*$/i;
const SIZE_RE = /^\s*(\d+(?:\.\d+)?)\s*(kb|mb|gb)\s*$/i;
const SIZE_UNITS: Record<string, number> = { kb: 1024, mb: 1024 ** 2, gb: 1024 ** 3 };

/** Parses `"24h"` / `"7d"` into milliseconds. Returns undefined for invalid or non-positive values. */
export function parseSince(value: unknown): { ms: number; label: string } | undefined {
  if (typeof value !== 'string') return undefined;
  const m = SINCE_RE.exec(value);
  if (!m) return undefined;
  const amount = Number(m[1]);
  if (!(amount > 0)) return undefined;
  const unit = m[2].toLowerCase();
  const ms = amount * (unit === 'h' ? HOUR_MS : 24 * HOUR_MS);
  return Number.isFinite(ms) ? { ms, label: `${m[1]}${unit}` } : undefined;
}

/** Parses `"10MB"` into bytes (1024-based). Returns undefined for invalid or non-positive values. */
export function parseSize(value: unknown): { bytes: number; label: string } | undefined {
  if (typeof value !== 'string') return undefined;
  const m = SIZE_RE.exec(value);
  if (!m) return undefined;
  const amount = Number(m[1]);
  if (!(amount > 0)) return undefined;
  const unit = m[2].toLowerCase();
  const bytes = Math.floor(amount * SIZE_UNITS[unit]);
  return Number.isFinite(bytes) && bytes > 0 ? { bytes, label: `${m[1]}${unit.toUpperCase()}` } : undefined;
}

function resolveLimit(raw: unknown, fallback: number, warnings: string[]): number {
  if (raw === undefined || raw === null) return fallback;
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 1) {
    warnings.push(`Invalid "limit" (${JSON.stringify(raw)}); using ${fallback}.`);
    return fallback;
  }
  if (raw > MAX_LIMIT) {
    warnings.push(`"limit" ${raw} exceeds the maximum; using ${MAX_LIMIT}.`);
    return MAX_LIMIT;
  }
  return raw;
}

export function buildRegex(pattern: string, isRegex: boolean, caseSensitive: boolean): RegExp {
  const source = isRegex ? pattern : pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(source, caseSensitive ? '' : 'i');
}

const COMPANION_PLACEHOLDER_RE = /\{([^{}]*)\}/g;

/** Expands a companion template (`{name}.test.{ext}`) for a source file's name and extension. */
export function expandCompanion(template: string, name: string, ext: string): string {
  return template.replace(/\{name\}/g, () => name).replace(/\{ext\}/g, () => ext);
}

/** Validates and compiles a companion template. Returns an error message for invalid templates. */
export function parseCompanion(raw: unknown): { ok: true; value: CompanionTemplate } | { ok: false; error: string } {
  if (typeof raw !== 'string' || !raw.trim()) {
    return { ok: false, error: '"companion" is required: a file name template such as {name}.test.{ext}.' };
  }
  const template = raw.trim();
  if (/[\\/]/.test(template)) {
    return { ok: false, error: '"companion" must be a file name in the same folder (no path separators).' };
  }
  for (const m of template.matchAll(COMPANION_PLACEHOLDER_RE)) {
    if (m[1] !== 'name' && m[1] !== 'ext') {
      return { ok: false, error: `Unknown placeholder {${m[1]}} in "companion"; use {name} and {ext}.` };
    }
  }
  if (/[{}]/.test(template.replace(COMPANION_PLACEHOLDER_RE, ''))) {
    return { ok: false, error: '"companion" has an unmatched brace; use {name} and {ext} only.' };
  }
  if (!template.includes('{name}')) return { ok: false, error: '"companion" must contain {name}.' };

  const pattern = template
    .split(/(\{name\}|\{ext\})/)
    .map((part) => (part === '{name}' || part === '{ext}' ? '(.+)' : part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
    .join('');
  return {
    ok: true,
    value: { template, matcher: new RegExp(`^${pattern}$`, isCaseInsensitiveFileSystem ? 'i' : ''), usesExt: template.includes('{ext}') },
  };
}

export function parseSource(raw: unknown): { ok: true; value: string } | { ok: false; error: string } {
  if (typeof raw !== 'string' || !raw.trim()) {
    return { ok: false, error: '"source" is required: a glob such as **/*.{ts,tsx}.' };
  }
  try {
    micromatch.makeRe(raw.trim());
  } catch (err) {
    return { ok: false, error: `"source" is not a valid glob: ${(err as Error).message}` };
  }
  return { ok: true, value: raw.trim() };
}

/** Validates the raw `smart` setting value. Never throws. */
export function parseSmart(raw: unknown): ParseResult {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: '"smart" must be an object.' };
  const cfg = raw as Record<string, unknown>;
  const kind = cfg.kind as SmartKind;
  if (!SMART_KINDS.includes(kind)) {
    return { ok: false, error: `Unknown smart kind ${JSON.stringify(cfg.kind)}. Expected one of: ${SMART_KINDS.join(', ')}.` };
  }
  const warnings: string[] = [];
  const resolveSince = () => {
    let since = parseSince(cfg.since ?? '24h');
    if (!since) {
      warnings.push(`Invalid "since" (${JSON.stringify(cfg.since)}); expected e.g. "24h" or "7d". Using 24h.`);
      since = parseSince('24h')!;
    }
    return since;
  };
  const resolveGitignore = () => {
    if (cfg.respectGitignore !== undefined && typeof cfg.respectGitignore !== 'boolean') {
      warnings.push(`Invalid "respectGitignore" (${JSON.stringify(cfg.respectGitignore)}); using false.`);
    }
    return cfg.respectGitignore === true;
  };

  let value: ResolvedSmart;
  switch (kind) {
    case 'recentlyModified': {
      const since = resolveSince();
      value = { kind, sinceMs: since.ms, sinceLabel: since.label, limit: resolveLimit(cfg.limit, DEFAULT_LIMIT_RECENT, warnings) };
      break;
    }
    case 'recentlyOpened':
      value = { kind, limit: resolveLimit(cfg.limit, DEFAULT_LIMIT, warnings) };
      break;
    case 'clipboardHistory':
      value = { kind, limit: resolveLimit(cfg.limit, DEFAULT_LIMIT_RECENT, warnings) };
      break;
    case 'gitUnStagedChanges':
    case 'gitStagedChanges':
    case 'gitConflicts':
      value = { kind };
      break;
    case 'recentlyCreated': {
      const since = resolveSince();
      value = {
        kind,
        sinceMs: since.ms,
        sinceLabel: since.label,
        limit: resolveLimit(cfg.limit, DEFAULT_LIMIT_RECENT, warnings),
        respectGitignore: resolveGitignore(),
        useGitHistory: cfg.useGitHistory === true,
      };
      break;
    }
    case 'olderThan': {
      if (typeof cfg.days !== 'number' || !Number.isFinite(cfg.days)) {
        return { ok: false, error: `"days" is required and must be a number (got ${JSON.stringify(cfg.days)}).` };
      }
      if (cfg.days <= 0) return { ok: false, error: `"days" must be greater than 0 (got ${cfg.days}).` };
      value = { kind, days: cfg.days, limit: resolveLimit(cfg.limit, DEFAULT_LIMIT, warnings), respectGitignore: resolveGitignore() };
      break;
    }
    case 'missingCompanion': {
      const source = parseSource(cfg.source);
      if (!source.ok) return source;
      const companion = parseCompanion(cfg.companion);
      if (!companion.ok) return companion;
      value = {
        kind,
        source: source.value,
        companion: companion.value,
        limit: resolveLimit(cfg.limit, DEFAULT_LIMIT, warnings),
        respectGitignore: resolveGitignore(),
      };
      break;
    }
    case 'contains': {
      if (typeof cfg.pattern !== 'string' || !cfg.pattern.length) return { ok: false, error: '"pattern" is required for "contains".' };
      const isRegex = cfg.isRegex === undefined ? true : cfg.isRegex === true;
      const caseSensitive = cfg.caseSensitive === true;
      try {
        buildRegex(cfg.pattern, isRegex, caseSensitive);
      } catch (err) {
        return { ok: false, error: `Invalid regular expression "${cfg.pattern}": ${(err as Error).message}` };
      }
      value = {
        kind,
        pattern: cfg.pattern,
        isRegex,
        caseSensitive,
        limit: resolveLimit(cfg.limit, DEFAULT_LIMIT, warnings),
        signature: `${isRegex ? 'r' : 't'}${caseSensitive ? 'c' : 'i'}\u0000${cfg.pattern}`,
      };
      break;
    }
    case 'largerThan': {
      const size = parseSize(cfg.size);
      if (!size) return { ok: false, error: `Invalid "size" (${JSON.stringify(cfg.size)}); expected e.g. "10MB" (KB, MB or GB).` };
      value = { kind, minBytes: size.bytes, sizeLabel: size.label, limit: resolveLimit(cfg.limit, DEFAULT_LIMIT, warnings) };
      break;
    }
    case 'topContributors': {
      const pick = <T extends string>(raw: unknown, allowed: readonly T[], fallback: T, name: string): T => {
        if (raw === undefined || raw === null) return fallback;
        if (typeof raw === 'string' && (allowed as readonly string[]).includes(raw)) return raw as T;
        warnings.push(`Invalid "${name}" (${JSON.stringify(raw)}); expected one of ${allowed.join(', ')}. Using ${fallback}.`);
        return fallback;
      };
      const integer = (raw: unknown, fallback: number, max: number, name: string) => {
        if (raw === undefined || raw === null) return fallback;
        if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 1) {
          warnings.push(`Invalid "${name}" (${JSON.stringify(raw)}); using ${fallback}.`);
          return fallback;
        }
        if (raw > max) {
          warnings.push(`"${name}" ${raw} exceeds the maximum; using ${max}.`);
          return max;
        }
        return raw;
      };
      let branch = 'HEAD';
      if (cfg.branch !== undefined && cfg.branch !== null) {
        if (typeof cfg.branch === 'string' && isSafeBranch(cfg.branch.trim())) branch = cfg.branch.trim();
        else warnings.push(`Invalid "branch" (${JSON.stringify(cfg.branch)}); using HEAD.`);
      }
      const messagePattern = typeof cfg.messagePattern === 'string' && cfg.messagePattern.trim() ? cfg.messagePattern.trim() : '*';
      if (cfg.messagePattern !== undefined && typeof cfg.messagePattern !== 'string') {
        warnings.push(`Invalid "messagePattern" (${JSON.stringify(cfg.messagePattern)}); using *.`);
      }
      const patternList = (raw: unknown, name: string): string[] => {
        if (raw === undefined || raw === null) return [];
        if (!Array.isArray(raw)) {
          warnings.push(`Invalid "${name}" (${JSON.stringify(raw)}); expected a list of emails or names. Ignoring it.`);
          return [];
        }
        const valid = raw.filter((entry): entry is string => typeof entry === 'string' && entry.trim() !== '').map((entry) => entry.trim());
        if (valid.length !== raw.length) warnings.push(`"${name}" can only contain non-empty strings; the other entries are ignored.`);
        return valid;
      };
      value = {
        kind,
        includeContributors: patternList(cfg.includeContributors, 'includeContributors'),
        excludeContributors: patternList(cfg.excludeContributors, 'excludeContributors'),
        level: integer(cfg.level, DEFAULT_CONTRIBUTOR_LEVEL, MAX_CONTRIBUTOR_LEVEL, 'level'),
        timeline: pick(cfg.timeline, TIMELINE_IDS, DEFAULT_TIMELINE, 'timeline'),
        messagePattern,
        merges: pick(cfg.merges, ['exclude', 'include', 'only'] as const, 'exclude', 'merges'),
        branch,
        weekStartsOn: pick(cfg.weekStartsOn, ['monday', 'sunday'] as const, 'monday', 'weekStartsOn'),
        commitPageSize: integer(cfg.commitPageSize, DEFAULT_COMMIT_PAGE_SIZE, MAX_COMMIT_PAGE_SIZE, 'commitPageSize'),
      };
      break;
    }
  }
  return { ok: true, value, warnings };
}

const SMART_KIND_LABELS: Record<SmartKind, string> = {
  topContributors: 'Top Contributors',
  recentlyModified: 'Recently Modified',
  recentlyOpened: 'Recently Opened',
  clipboardHistory: 'Clipboard History',
  gitUnStagedChanges: 'Git Changes',
  gitStagedChanges: 'Git Staged Changes',
  gitConflicts: 'Git Conflicts',
  contains: 'Contains Text',
  largerThan: 'Large Files',
  recentlyCreated: 'Recently Created',
  olderThan: 'Stale Files',
  missingCompanion: 'Missing Companion',
};

const SMART_KIND_ICONS: Record<SmartKind, string> = {
  topContributors: 'organization',
  recentlyModified: 'history',
  recentlyOpened: 'go-to-file',
  clipboardHistory: 'clippy',
  gitUnStagedChanges: 'source-control',
  gitStagedChanges: 'git-commit',
  gitConflicts: 'git-merge',
  contains: 'search',
  largerThan: 'database',
  recentlyCreated: 'new-file',
  olderThan: 'watch',
  missingCompanion: 'beaker',
};

export function smartKindIcon(kind: SmartKind): string {
  return SMART_KIND_ICONS[kind];
}

export function smartKindLabel(raw: unknown): string {
  const kind = (raw as { kind?: SmartKind } | undefined)?.kind;
  return (kind && SMART_KIND_LABELS[kind]) || 'Smart Folder';
}

/** One-line human summary shown as the root description. */
export function describeSmart(smart: ResolvedSmart): string {
  switch (smart.kind) {
    case 'recentlyModified':
      return `modified in last ${smart.sinceLabel} · max ${smart.limit}`;
    case 'recentlyOpened':
      return `recently opened · max ${smart.limit}`;
    case 'clipboardHistory':
      return `copied text · max ${smart.limit}`;
    case 'gitUnStagedChanges':
      return 'unstaged changes';
    case 'gitStagedChanges':
      return 'staged changes';
    case 'gitConflicts':
      return 'merge conflicts';
    case 'contains':
      return `contains ${smart.isRegex ? '/' + smart.pattern + '/' : '"' + smart.pattern + '"'} · max ${smart.limit}`;
    case 'largerThan':
      return `larger than ${smart.sizeLabel} · max ${smart.limit}`;
    case 'recentlyCreated':
      return `created in last ${smart.sinceLabel} · max ${smart.limit}`;
    case 'olderThan':
      return `not modified for ${smart.days} day${smart.days === 1 ? '' : 's'} · max ${smart.limit}`;
    case 'missingCompanion':
      return `${smart.source} without ${smart.companion.template} · max ${smart.limit}`;
    case 'topContributors': {
      const parts = [`top ${smart.level}`, timelineLabel(smart.timeline).toLowerCase()];
      if (smart.messagePattern !== '*') parts.push(`"${smart.messagePattern}"`);
      if (smart.merges !== 'exclude') parts.push(smart.merges === 'only' ? 'merge commits only' : 'with merge commits');
      if (smart.branch !== 'HEAD') parts.push(smart.branch === '--all' ? 'all branches' : smart.branch);
      if (smart.includeContributors.length) parts.push(`${smart.includeContributors.length} included`);
      if (smart.excludeContributors.length) parts.push(`${smart.excludeContributors.length} excluded`);
      return parts.join(' · ');
    }
  }
}
