import { execFile } from 'child_process';
import * as path from 'path';
import { pathKey } from './pathUtil';

const GIT_TIMEOUT_MS = 10_000;
const MAX_CACHE_ENTRIES = 2000;

/** Caches when Git first added a file. That moment never changes, so entries stay valid for the session. */
export class GitCreatedCache {
  readonly #cache = new Map<string, number>();

  /** Epoch ms of the commit that added `filePath`, or undefined when it is untracked or Git cannot answer. */
  async get(filePath: string, signal: AbortSignal): Promise<number | undefined> {
    const key = pathKey(filePath);
    const cached = this.#cache.get(key);
    if (cached !== undefined) return cached;
    const addedMs = await firstCommitTime(filePath, signal);
    if (addedMs !== undefined) {
      if (this.#cache.size >= MAX_CACHE_ENTRIES) this.#cache.delete(this.#cache.keys().next().value as string);
      this.#cache.set(key, addedMs);
    }
    return addedMs;
  }
}

function firstCommitTime(filePath: string, signal: AbortSignal): Promise<number | undefined> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve(undefined);
    execFile(
      'git',
      ['log', '--diff-filter=A', '--follow', '--format=%ct', '--', path.basename(filePath)],
      { cwd: path.dirname(filePath), timeout: GIT_TIMEOUT_MS, windowsHide: true, signal, maxBuffer: 1024 * 1024 },
      (error, stdout) => {
        if (error) return resolve(undefined);
        // --follow can list several adds across renames; the last line is the earliest
        const last = stdout.trim().split(/\r?\n/).pop();
        const seconds = last ? Number(last) : NaN;
        resolve(Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : undefined);
      },
    );
  });
}
