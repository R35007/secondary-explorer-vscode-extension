import fg from 'fast-glob';
import type { Stats } from 'fs';
import * as path from 'path';
import type { GitignoreMatcher } from './gitignore';
import { isExcluded, isIncluded, pathKey, relativeTo } from './pathUtil';
import { SmartRoot } from './types';

export const SCAN_TIME_BUDGET_MS = 30_000;

export interface ScanEntry {
  filePath: string;
  stats: Stats;
}

export interface ScanOptions {
  signal: AbortSignal;
  timeBudgetMs?: number;
  /** Glob patterns to scan instead of `root.include`. Include filtering still applies. */
  patterns?: string[];
  /** Skips files ignored by `.gitignore` rules. */
  gitignore?: GitignoreMatcher;
}

export interface ScanSummary {
  scanned: number;
  timedOut: boolean;
  stoppedEarly: boolean;
}

/**
 * Streams the files of a smart root (honouring include/exclude and skipping `.git`), calling `visit` for each.
 * `visit` may return `false` to stop. Rejects nothing: abort/time budget end the scan and are reported in the summary.
 */
export async function scanFiles(root: SmartRoot, opts: ScanOptions, visit: (entry: ScanEntry) => boolean | void): Promise<ScanSummary> {
  const summary: ScanSummary = { scanned: 0, timedOut: false, stoppedEarly: false };
  const deadline = Date.now() + (opts.timeBudgetMs ?? SCAN_TIME_BUDGET_MS);
  const rootKey = pathKey(root.basePath);

  // "<pattern>/**" lets fast-glob skip excluded folders instead of walking them
  const ignore = [...root.exclude.flatMap((p) => [p, `${p}/**`]), '**/.git/**'];
  // An included folder brings its contents, hence the extra "<pattern>/**"
  const patterns = opts.patterns?.length
    ? opts.patterns
    : root.include.length
      ? [...root.include, ...root.include.map((p) => `${p}/**`)]
      : ['**/*'];
  const stream = fg.stream(patterns, {
    cwd: root.basePath,
    ignore,
    onlyFiles: true,
    dot: true,
    absolute: true,
    stats: true,
    suppressErrors: true,
    followSymbolicLinks: false,
  });

  try {
    for await (const raw of stream) {
      if (opts.signal.aborted) {
        summary.stoppedEarly = true;
        break;
      }
      if (Date.now() > deadline) {
        summary.timedOut = true;
        break;
      }
      const entry = raw as unknown as { path: string; stats?: Stats };
      if (!entry.stats) continue;
      const filePath = path.normalize(entry.path);
      const rel = pathKey(filePath).startsWith(rootKey + '/') ? relativeTo(root.basePath, filePath) : '';
      if (rel && (isExcluded(rel, root.exclude) || !isIncluded(rel, root.include))) continue;
      if (opts.gitignore?.isIgnored(filePath)) continue;
      summary.scanned++;
      if (visit({ filePath, stats: entry.stats }) === false) {
        summary.stoppedEarly = true;
        break;
      }
    }
  } finally {
    (stream as unknown as { destroy?: () => void }).destroy?.();
  }
  return summary;
}
