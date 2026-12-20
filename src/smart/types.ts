import type { ContributorSummary } from './contributors';
import type { MergeMode } from './gitLog';
import type { TimelineId, WeekStart } from './timeline';

/** Smart folder configuration as written by the user in `secondaryExplorer.paths[].smart`. */
export type SmartKind =
  | 'recentlyModified'
  | 'recentlyOpened'
  | 'gitUnStagedChanges'
  | 'gitStagedChanges'
  | 'gitConflicts'
  | 'contains'
  | 'largerThan'
  | 'recentlyCreated'
  | 'olderThan'
  | 'missingCompanion'
  | 'topContributors'
  | 'clipboardHistory';

export const SMART_KINDS: readonly SmartKind[] = [
  'recentlyModified',
  'recentlyOpened',
  'gitUnStagedChanges',
  'gitStagedChanges',
  'gitConflicts',
  'contains',
  'largerThan',
  'recentlyCreated',
  'olderThan',
  'missingCompanion',
  'topContributors',
  'clipboardHistory',
];

export type SmartConfig =
  | { kind: 'recentlyModified'; since?: string; limit?: number }
  | { kind: 'recentlyOpened'; limit?: number }
  | { kind: 'clipboardHistory'; limit?: number }
  | { kind: 'gitUnStagedChanges' }
  | { kind: 'gitStagedChanges' }
  | { kind: 'gitConflicts' }
  | { kind: 'contains'; pattern: string; isRegex?: boolean; caseSensitive?: boolean; limit?: number }
  | { kind: 'largerThan'; size: string; limit?: number }
  | { kind: 'recentlyCreated'; since?: string; limit?: number; respectGitignore?: boolean; useGitHistory?: boolean }
  | { kind: 'olderThan'; days: number; limit?: number; respectGitignore?: boolean }
  | { kind: 'missingCompanion'; source: string; companion: string; limit?: number; respectGitignore?: boolean }
  | {
      kind: 'topContributors';
      level?: number;
      timeline?: string;
      messagePattern?: string;
      merges?: string;
      branch?: string;
      weekStartsOn?: string;
      commitPageSize?: number;
      includeContributors?: string[];
      excludeContributors?: string[];
    };

/** A `companion` template compiled for matching. */
export interface CompanionTemplate {
  template: string;
  /** Matches a file name that is itself a companion produced by the template. */
  matcher: RegExp;
  usesExt: boolean;
}

/** Validated smart configuration with normalized, ready-to-use values. */
export type ResolvedSmart =
  | { kind: 'recentlyModified'; sinceMs: number; sinceLabel: string; limit: number }
  | { kind: 'recentlyOpened'; limit: number }
  | { kind: 'clipboardHistory'; limit: number }
  | { kind: 'gitUnStagedChanges' }
  | { kind: 'gitStagedChanges' }
  | { kind: 'gitConflicts' }
  | { kind: 'contains'; pattern: string; isRegex: boolean; caseSensitive: boolean; limit: number; signature: string }
  | { kind: 'largerThan'; minBytes: number; sizeLabel: string; limit: number }
  | { kind: 'recentlyCreated'; sinceMs: number; sinceLabel: string; limit: number; respectGitignore: boolean; useGitHistory: boolean }
  | { kind: 'olderThan'; days: number; limit: number; respectGitignore: boolean }
  | {
      kind: 'missingCompanion';
      source: string;
      companion: CompanionTemplate;
      limit: number;
      respectGitignore: boolean;
    }
  | {
      kind: 'topContributors';
      /** How many contributors are shown. */
      level: number;
      timeline: TimelineId;
      /** Glob matched against commit subjects; `*` matches every commit. */
      messagePattern: string;
      merges: MergeMode;
      /** `HEAD`, `--all`, or a branch name. */
      branch: string;
      weekStartsOn: WeekStart;
      /** Commits listed under a contributor before a "Show more" row. */
      commitPageSize: number;
      /** Email or name globs; when not empty only matching contributors are counted. */
      includeContributors: string[];
      /** Email or name globs of contributors that are never counted; wins over `includeContributors`. */
      excludeContributors: string[];
    };

export type ParseResult = { ok: true; value: ResolvedSmart; warnings: string[] } | { ok: false; error: string };

export interface SmartRoot {
  /** Stable key such as `smart:today`. */
  smartKey: string;
  rootIndex: number;
  basePath: string;
  include: string[];
  exclude: string[];
}

export interface SmartResult {
  filePath: string;
  mtimeMs?: number;
  size?: number;
  /** Extra tooltip text, e.g. a Git status or the first matching line. */
  detail?: string;
}

/** What a `topContributors` query adds to an `ok` outcome (its `results` stay empty). */
export interface ContributorsResult {
  /** Top-level folder of the repository, the base of every path Git reports. */
  repoRoot: string;
  summary: ContributorSummary;
  rangeLabel: string;
}

/** One copied text kept by the Clipboard History smart folder. */
export interface ClipboardEntry {
  id: string;
  text: string;
  copiedAt: number;
  /** Name with extension of the file whose whole content was copied. */
  source?: string;
}

export type QueryOutcome =
  | { status: 'ok'; results: SmartResult[]; truncated: boolean; notes: string[]; contributors?: ContributorsResult; clipboard?: ClipboardEntry[] }
  | { status: 'unavailable'; reason: string }
  | { status: 'aborted' };

export interface QueryContext {
  signal: AbortSignal;
  /** True for a manual refresh: bypass cheap caches and ask Git to re-scan. */
  force: boolean;
}

export interface GitChange {
  filePath: string;
  status: string;
  deleted: boolean;
}

export type GitChangesOutcome = { status: 'ok'; changes: GitChange[] } | { status: 'unavailable'; reason: string };

export interface GitProvider {
  getChanges(kind: 'staged' | 'unstaged' | 'conflicts', force: boolean): Promise<GitChangesOutcome>;
}

export type ContainsConfig = Extract<ResolvedSmart, { kind: 'contains' }>;

export interface ContentMatcher {
  /** Returns the candidates that contain the pattern, in candidate order, up to the configured limit. */
  search(
    root: SmartRoot,
    cfg: ContainsConfig,
    candidates: SmartResult[],
    ctx: QueryContext,
  ): Promise<{ results: SmartResult[]; truncated: boolean; notes: string[] }>;
}

export interface SmartDeps {
  recentFiles(): string[];
  clipboardHistory(): ClipboardEntry[];
  git: GitProvider;
  content: ContentMatcher;
  now(): number;
  /** Epoch ms of the commit that added a tracked file, or undefined when untracked or Git is unavailable. */
  gitCreatedAt(filePath: string, signal: AbortSignal): Promise<number | undefined>;
}

export interface SmartQuery<K extends SmartKind = SmartKind> {
  readonly kind: K;
  run(root: SmartRoot, cfg: Extract<ResolvedSmart, { kind: K }>, deps: SmartDeps, ctx: QueryContext): Promise<QueryOutcome>;
}

export const DEFAULT_LIMIT_RECENT = 50;
export const DEFAULT_LIMIT = 200;
export const MAX_LIMIT = 1000;
export const DEFAULT_CONTRIBUTOR_LEVEL = 5;
export const MAX_CONTRIBUTOR_LEVEL = 100;
export const DEFAULT_COMMIT_PAGE_SIZE = 50;
export const MAX_COMMIT_PAGE_SIZE = 500;
