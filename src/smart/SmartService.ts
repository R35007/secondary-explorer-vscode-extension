import * as vscode from 'vscode';
import { NormalizedPaths } from '../Settings';
import { log } from '../utils';
import { ContentCache } from './contentCache';
import { createStreamMatcher } from './contentSearch';
import { GitService } from './GitService';
import { GitCreatedCache } from './gitHistory';
import { isExcluded, isInside, pathKey, relativeTo } from './pathUtil';
import { runSmartQuery } from './queries';
import { Semaphore } from './pool';
import { ClipboardEntry, QueryOutcome, ResolvedSmart, SmartDeps, SmartKind, SmartRoot } from './types';

const MAX_CONCURRENT_QUERIES = 2;
const MAX_RETRIES = 3;
const FLUSH_DELAY_MS = 400;
const FLUSH_MAX_WAIT_MS = 2000;

/** Kinds whose results depend on file contents or metadata, and so react to file-system events. */
const FILE_EVENT_KINDS = new Set<SmartKind>(['recentlyModified', 'largerThan', 'contains', 'recentlyCreated', 'olderThan', 'missingCompanion']);
const GIT_KINDS = new Set<SmartKind>(['gitUnStagedChanges', 'gitStagedChanges', 'gitConflicts']);

interface Entry {
  hash: string;
  root: SmartRoot;
  smart: ResolvedSmart;
  dirty: boolean;
  force: boolean;
  snapshot?: QueryOutcome;
  promise?: Promise<QueryOutcome>;
  controller?: AbortController;
}

/**
 * Runs smart-folder queries lazily and caches one result per root.
 * Results are recomputed only after something relevant changed (or on a manual refresh), and a root is never scanned twice at once.
 */
export class SmartService implements vscode.Disposable {
  readonly #entries = new Map<string, Entry>();
  readonly #emitter = new vscode.EventEmitter<string[]>();
  readonly #limiter = new Semaphore(MAX_CONCURRENT_QUERIES);
  readonly #contentCache = new ContentCache();
  readonly #deps: SmartDeps;
  #pending = new Set<string>();
  #pendingDirty = new Set<string>();
  #flushTimer: NodeJS.Timeout | undefined;
  #firstPendingAt = 0;

  /** Fires (debounced) with the smart keys whose results are out of date. */
  readonly onDidInvalidate = this.#emitter.event;

  constructor(
    recentFiles: () => string[],
    clipboardHistory: () => ClipboardEntry[],
    private readonly git: GitService,
  ) {
    const gitCreated = new GitCreatedCache();
    this.#deps = {
      recentFiles,
      clipboardHistory,
      git,
      content: createStreamMatcher(this.#contentCache),
      now: Date.now,
      gitCreatedAt: (filePath, signal) => gitCreated.get(filePath, signal),
    };
  }

  /** Called whenever the configuration changes. Drops entries of removed roots and resets entries whose definition changed. */
  setRoots(roots: NormalizedPaths[]) {
    const keys = new Set<string>();
    for (const root of roots) {
      if (root.smartKey && root.smart) {
        keys.add(root.smartKey);
        this.#ensure(root);
      }
    }
    for (const key of [...this.#entries.keys()]) {
      if (keys.has(key)) continue;
      this.#entries.get(key)?.controller?.abort();
      this.#entries.delete(key);
    }
    const signatures = new Set<string>();
    for (const { smart } of this.#entries.values()) if (smart.kind === 'contains') signatures.add(smart.signature);
    this.#contentCache.retainSignatures(signatures);
  }

  #ensure(root: NormalizedPaths): Entry | undefined {
    if (!root.smartKey || !root.smart) return undefined;
    const smartRoot: SmartRoot = {
      smartKey: root.smartKey,
      rootIndex: root.rootIndex,
      basePath: root.basePath,
      include: root.include ?? [],
      exclude: root.exclude ?? [],
    };
    const hash = JSON.stringify([smartRoot.basePath, smartRoot.include, smartRoot.exclude, root.smart]);
    const existing = this.#entries.get(root.smartKey);
    if (existing?.hash === hash) return existing;
    existing?.controller?.abort();
    const entry: Entry = { hash, root: smartRoot, smart: root.smart, dirty: true, force: false };
    this.#entries.set(root.smartKey, entry);
    return entry;
  }

  /** Last computed result for a root without triggering a query. */
  peek(smartKey: string): QueryOutcome | undefined {
    return this.#entries.get(smartKey)?.snapshot;
  }

  async get(root: NormalizedPaths): Promise<QueryOutcome> {
    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
      const entry = this.#ensure(root);
      if (!entry) return { status: 'unavailable', reason: 'This smart folder has an invalid configuration.' };

      // Content queries are slow, so show the previous list while it recomputes
      if (entry.smart.kind === 'contains' && entry.snapshot?.status === 'ok' && !entry.force) {
        if (entry.dirty) {
          void this.#start(entry).then((outcome) => {
            if (outcome.status !== 'aborted') this.#queue([root.smartKey!], false);
          });
        }
        return entry.snapshot;
      }
      if (!entry.dirty && !entry.promise && entry.snapshot) return entry.snapshot;

      // Single-flight: joins a query that is already running
      const outcome = await this.#start(entry);
      if (outcome.status !== 'aborted') return outcome;
    }
    return { status: 'aborted' };
  }

  #start(entry: Entry): Promise<QueryOutcome> {
    if (entry.promise) return entry.promise;
    const controller = new AbortController();
    entry.controller = controller;
    const force = entry.force;
    entry.force = false;
    entry.dirty = false;

    const promise = (async (): Promise<QueryOutcome> => {
      let outcome: QueryOutcome;
      try {
        outcome = await this.#limiter.run(async () =>
          vscode.window.withProgress({ location: { viewId: 'secondaryExplorerView' } }, () =>
            runSmartQuery(entry.root, entry.smart, this.#deps, { signal: controller.signal, force }),
          ),
        );
      } catch (err) {
        log(`Smart folder "${entry.root.smartKey}" failed: ${String(err)}`);
        outcome = { status: 'unavailable', reason: `The query failed: ${err instanceof Error ? err.message : String(err)}` };
      }
      if (controller.signal.aborted) return { status: 'aborted' };
      entry.snapshot = outcome;
      entry.promise = undefined;
      // Something changed while the query was running
      if (entry.dirty) this.#queue([entry.root.smartKey], false);
      return outcome;
    })();
    entry.promise = promise;
    return promise;
  }

  /** Reacts to a file created, changed or deleted anywhere under a watched path. Results are marked stale when the debounce fires. */
  notifyFileEvent(uri: vscode.Uri) {
    const filePath = uri.fsPath;
    if (/(^|[\\/])\.git([\\/]|$)/.test(filePath)) return;
    const affected: string[] = [];
    for (const [key, entry] of this.#entries) {
      if (!FILE_EVENT_KINDS.has(entry.smart.kind) || !isInside(entry.root.basePath, filePath)) continue;
      if (isExcluded(relativeTo(entry.root.basePath, filePath), entry.root.exclude)) continue;
      affected.push(key);
    }
    if (affected.length) {
      this.#contentCache.invalidateFile(pathKey(filePath));
      this.#queue(affected, true);
    }
  }

  /** The list of recently opened files, the clipboard history, or the Git state, changed. */
  invalidateKinds(kinds: 'recentlyOpened' | 'clipboardHistory' | 'git') {
    const affected: string[] = [];
    for (const [key, entry] of this.#entries) {
      const match = kinds === 'git' ? GIT_KINDS.has(entry.smart.kind) : entry.smart.kind === kinds;
      if (match) affected.push(key);
    }
    if (affected.length) this.#queue(affected, true);
  }

  /** Manual refresh: recompute every smart root on next read. Cancels queries that are still running. */
  forceAll() {
    for (const key of this.#entries.keys()) this.#force(key);
  }

  /** Manual refresh of one root; also tells the tree to re-read it. */
  forceRoot(smartKey: string) {
    this.#force(smartKey);
    this.#queue([smartKey], false, true);
  }

  #force(key: string) {
    const entry = this.#entries.get(key);
    if (!entry) return;
    entry.controller?.abort();
    entry.promise = undefined;
    entry.dirty = true;
    entry.force = true;
  }

  /**
   * Batches invalidations. Entries are marked stale only when the debounce fires, so a burst of file events
   * (and the tree refreshes it causes elsewhere) cannot start a query per event.
   */
  #queue(keys: string[], markDirty: boolean, immediate = false) {
    keys.forEach((k) => {
      this.#pending.add(k);
      if (markDirty) this.#pendingDirty.add(k);
    });
    const now = Date.now();
    if (!this.#firstPendingAt) this.#firstPendingAt = now;
    clearTimeout(this.#flushTimer);
    // Trailing debounce with a maximum wait, so a constant stream of events cannot postpone the refresh forever
    const delay = immediate ? 0 : Math.max(0, Math.min(FLUSH_DELAY_MS, this.#firstPendingAt + FLUSH_MAX_WAIT_MS - now));
    this.#flushTimer = setTimeout(() => {
      const keysToFire = [...this.#pending];
      this.#pendingDirty.forEach((k) => {
        const entry = this.#entries.get(k);
        if (entry) entry.dirty = true;
      });
      this.#pending = new Set();
      this.#pendingDirty = new Set();
      this.#firstPendingAt = 0;
      if (keysToFire.length) this.#emitter.fire(keysToFire);
    }, delay);
  }

  dispose() {
    clearTimeout(this.#flushTimer);
    this.#entries.forEach((e) => e.controller?.abort());
    this.#entries.clear();
    this.#contentCache.clear();
    this.#emitter.dispose();
  }
}
