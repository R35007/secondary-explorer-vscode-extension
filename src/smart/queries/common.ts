import { GitignoreMatcher, loadGitignore } from '../gitignore';
import { ScanSummary } from '../scan';
import { QueryContext, QueryOutcome, SmartResult, SmartRoot } from '../types';

export function scanNotes(summary: ScanSummary): string[] {
  return summary.timedOut ? ['The scan hit its time limit; results may be incomplete.'] : [];
}

export function finish(ctx: QueryContext, results: SmartResult[], truncated: boolean, notes: string[] = []): QueryOutcome {
  return ctx.signal.aborted ? { status: 'aborted' } : { status: 'ok', results, truncated, notes };
}

export function byMtimeDesc(a: SmartResult, b: SmartResult): number {
  return (b.mtimeMs ?? 0) - (a.mtimeMs ?? 0) || a.filePath.localeCompare(b.filePath);
}

export function bySizeDesc(a: SmartResult, b: SmartResult): number {
  return (b.size ?? 0) - (a.size ?? 0) || a.filePath.localeCompare(b.filePath);
}

export function byMtimeAsc(a: SmartResult, b: SmartResult): number {
  return (a.mtimeMs ?? 0) - (b.mtimeMs ?? 0) || a.filePath.localeCompare(b.filePath);
}

/** Orders by `createdMs` (newest first). */
export function byCreatedDesc(a: CreatedResult, b: CreatedResult): number {
  return b.createdMs - a.createdMs || a.filePath.localeCompare(b.filePath);
}

export interface CreatedResult extends SmartResult {
  createdMs: number;
  approximate: boolean;
}

/** Loads `.gitignore` rules when the smart folder opted in with `respectGitignore`. */
export async function loadIgnore(
  root: SmartRoot,
  cfg: { respectGitignore: boolean },
  ctx: QueryContext,
): Promise<GitignoreMatcher | undefined> {
  if (!cfg.respectGitignore) return undefined;
  const matcher = await loadGitignore(root.basePath, root.exclude, ctx.signal);
  return matcher.isEmpty ? undefined : matcher;
}

export function formatAge(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 60) return `${Math.max(minutes, 0)} minute${minutes === 1 ? '' : 's'} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.floor(hours / 24);
  return `${days} days ago`;
}
