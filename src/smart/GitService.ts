import * as vscode from 'vscode';
import { GitChange, GitChangesOutcome, GitProvider } from './types';

// Minimal subset of the built-in Git extension API (vscode.git, API version 1).
interface GitChangeShape {
  uri: vscode.Uri;
  renameUri: vscode.Uri | undefined;
  status: number;
}
interface GitRepositoryShape {
  rootUri: vscode.Uri;
  state: {
    mergeChanges: GitChangeShape[];
    indexChanges: GitChangeShape[];
    workingTreeChanges: GitChangeShape[];
    untrackedChanges?: GitChangeShape[];
    onDidChange: vscode.Event<void>;
  };
  status(): Promise<void>;
}
interface GitApiShape {
  state: 'uninitialized' | 'initialized';
  onDidChangeState: vscode.Event<'uninitialized' | 'initialized'>;
  repositories: GitRepositoryShape[];
  onDidOpenRepository: vscode.Event<GitRepositoryShape>;
  onDidCloseRepository: vscode.Event<GitRepositoryShape>;
}
interface GitExtensionShape {
  enabled: boolean;
  onDidChangeEnablement: vscode.Event<boolean>;
  getAPI(version: 1): GitApiShape;
}

// Values of the `Status` enum in git.d.ts
const STATUS_LABELS: Record<number, string> = {
  0: 'Staged: modified',
  1: 'Staged: added',
  2: 'Staged: deleted',
  3: 'Staged: renamed',
  4: 'Staged: copied',
  5: 'Modified',
  6: 'Deleted',
  7: 'Untracked',
  9: 'Intent to add',
  10: 'Intent to rename',
  11: 'Type changed',
  12: 'Conflict: added by us',
  13: 'Conflict: added by them',
  14: 'Conflict: deleted by us',
  15: 'Conflict: deleted by them',
  16: 'Conflict: both added',
  17: 'Conflict: both deleted',
  18: 'Conflict: both modified',
};
const DELETED_STATUSES = new Set([2, 6, 14, 15, 17]);
const IGNORED_STATUS = 8;
const INIT_TIMEOUT_MS = 10_000;
const CHANGE_DEBOUNCE_MS = 300;

/** Reads changes from the built-in Git extension. Degrades to `unavailable` when Git is missing or disabled. */
export class GitService implements GitProvider, vscode.Disposable {
  readonly #emitter = new vscode.EventEmitter<void>();
  readonly #disposables: vscode.Disposable[] = [];
  readonly #repoListeners = new Map<GitRepositoryShape, vscode.Disposable>();
  #api: GitApiShape | undefined;
  #apiPromise: Promise<GitApiShape | undefined> | undefined;
  #timer: NodeJS.Timeout | undefined;
  #enablementHooked = false;
  /** Fires (debounced) when any repository's state changes. */
  readonly onDidChange = this.#emitter.event;

  /** Starts listening only once a Git-based smart folder asks for data, so other users never activate Git. */
  async #connect(): Promise<GitApiShape | undefined> {
    if (this.#api) return this.#api;
    this.#apiPromise ??= this.#load();
    return this.#apiPromise;
  }

  async #load(): Promise<GitApiShape | undefined> {
    try {
      const extension = vscode.extensions.getExtension<GitExtensionShape>('vscode.git');
      if (!extension) return undefined;
      const exports = extension.isActive ? extension.exports : await extension.activate();
      if (!this.#enablementHooked) {
        this.#enablementHooked = true;
        this.#disposables.push(
          exports.onDidChangeEnablement(() => {
            // allow a later retry once the user enables Git
            if (!this.#api) this.#apiPromise = undefined;
            this.#schedule();
          }),
        );
      }
      if (!exports.enabled) return this.#finishLoad(undefined);
      const api = exports.getAPI(1);
      if (api.state !== 'initialized') {
        await new Promise<void>((resolve) => {
          const timeout = setTimeout(resolve, INIT_TIMEOUT_MS);
          const sub = api.onDidChangeState((state) => {
            if (state !== 'initialized') return;
            clearTimeout(timeout);
            sub.dispose();
            resolve();
          });
        });
      }
      api.repositories.forEach((repo) => this.#watchRepo(repo));
      this.#disposables.push(
        api.onDidOpenRepository((repo) => {
          this.#watchRepo(repo);
          this.#schedule();
        }),
        api.onDidCloseRepository((repo) => {
          this.#repoListeners.get(repo)?.dispose();
          this.#repoListeners.delete(repo);
          this.#schedule();
        }),
      );
      this.#api = api;
      return api;
    } catch {
      return this.#finishLoad(undefined);
    }
  }

  #finishLoad(api: GitApiShape | undefined) {
    this.#apiPromise = undefined;
    return api;
  }

  #watchRepo(repo: GitRepositoryShape) {
    if (this.#repoListeners.has(repo)) return;
    this.#repoListeners.set(
      repo,
      repo.state.onDidChange(() => this.#schedule()),
    );
  }

  #schedule() {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.#emitter.fire(), CHANGE_DEBOUNCE_MS);
  }

  async getChanges(kind: 'staged' | 'unstaged' | 'conflicts', force: boolean): Promise<GitChangesOutcome> {
    const api = await this.#connect();
    if (!api) return { status: 'unavailable', reason: 'The built-in Git extension is not available or is disabled.' };
    if (!api.repositories.length) return { status: 'unavailable', reason: 'No Git repository is open.' };

    const changes: GitChange[] = [];
    for (const repo of api.repositories) {
      // Git state is event-driven; a manual refresh asks Git to re-scan first
      if (force) await repo.status().catch(() => undefined);
      const { state } = repo;
      const source =
        kind === 'staged'
          ? state.indexChanges
          : kind === 'conflicts'
            ? state.mergeChanges
            : [...state.workingTreeChanges, ...(state.untrackedChanges ?? [])];
      for (const change of source) {
        if (change.status === IGNORED_STATUS) continue;
        changes.push({
          filePath: (change.renameUri ?? change.uri).fsPath,
          status: STATUS_LABELS[change.status] ?? (kind === 'conflicts' ? 'Conflict' : 'Changed'),
          // "deleted by us/them" conflicts can still leave a file on disk, so the query checks the disk instead
          deleted: kind !== 'conflicts' && DELETED_STATUSES.has(change.status),
        });
      }
    }
    return { status: 'ok', changes };
  }

  dispose() {
    clearTimeout(this.#timer);
    this.#repoListeners.forEach((d) => d.dispose());
    this.#repoListeners.clear();
    this.#disposables.forEach((d) => d.dispose());
    this.#emitter.dispose();
  }
}
