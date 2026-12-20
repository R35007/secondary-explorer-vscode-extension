import { spawn } from 'child_process';
import * as fs from 'fs-extra';
import * as path from 'path';
import * as vscode from 'vscode';
import { FSItem } from '../FSItem';
import { log, pathKey } from '../utils';
import { resolveCommonGitDir, resolveGitDir } from '../utils/worktree';

const IGNORED_FRAGMENT = 'secondary-explorer-git-ignored';
const PLAIN_SCHEME = 'secondary-explorer-plain';

/**
 * Adds Git's ignored colour only to Secondary Explorer's own resource URIs. Only items below a configured root are
 * checked, and only when that root sits in a Git repository and is not ignored itself; roots are never dimmed.
 */
export class GitIgnoredDecorations implements vscode.FileDecorationProvider, vscode.Disposable {
  readonly #watchers = new Map<string, vscode.FileSystemWatcher[]>();
  /** Whether the contents of a root are checked, by root path; dropped when ignore rules change. */
  readonly #eligibleRoots = new Map<string, Promise<boolean>>();
  readonly #registration = vscode.window.registerFileDecorationProvider(this);
  #reportedError = false;
  #disposed = false;
  #refreshTimer: NodeJS.Timeout | undefined;

  constructor(private readonly refresh: () => void) {}

  provideFileDecoration(uri: vscode.Uri): vscode.FileDecoration | undefined {
    if (uri.scheme !== 'file' || uri.fragment !== IGNORED_FRAGMENT) return undefined;
    return {
      color: new vscode.ThemeColor('gitDecoration.ignoredResourceForeground'),
      tooltip: 'Ignored by Git',
    };
  }

  async decorate(items: FSItem[]): Promise<void> {
    const folders = new Map<string, string | undefined>();
    const repositories = new Map<string, FSItem[]>();
    for (const item of items) {
      if (!item.resourceUri || item.isSmartRoot || item.isMessage || item.isTag || this.isInsideSmartRoot(item)) continue;
      const folder = path.dirname(item.basePath);
      const repo = this.findRepository(folder, folders);
      if (!repo) continue;
      const group = repositories.get(repo) ?? [];
      group.push(item);
      repositories.set(repo, group);
    }

    await Promise.all([...repositories].map(async ([repo, group]) => {
      this.watchRepository(repo);
      let ignored = new Set<string>();
      try {
        ignored = await this.checkIgnored(repo, group.map((item) => item.basePath));
      } catch (error) {
        if (!this.#reportedError) {
          this.#reportedError = true;
          log(`Unable to check Git ignored files: ${String(error)}`);
        }
      }
      for (const item of group) {
        // Git never lists its own folder in .gitignore, but it is not project content either
        if (!ignored.has(pathKey(item.basePath)) && path.basename(item.basePath) !== '.git') continue;
        const dimmed = await this.isDimmable(item, folders);
        const uri = vscode.Uri.file(item.basePath);
        // The built-in Git extension dims ignored paths by their file URI, so rows that must stay normal get a URI it does not know
        item.resourceUri = dimmed ? uri.with({ fragment: IGNORED_FRAGMENT }) : uri.with({ scheme: PLAIN_SCHEME });
      }
    }));
  }

  /** Only items below a root are dimmed; the root itself, tagged paths outside every root and anything below an ignored root are not. */
  private async isDimmable(item: FSItem, folders: Map<string, string | undefined>): Promise<boolean> {
    if (item.isRoot) return false;
    // Resolved through the tree, because the same path can also be configured as a root of its own
    let root = item.parent;
    while (root && !root.isRoot && root.parent) root = root.parent;
    // A single root has no row, so its children hang below a synthetic parent that is not flagged as a root
    if (root && !root.isRoot && root.isTag) return false;
    if (!root || root.isSmartRoot) return false;
    return this.isEligibleRoot(root.basePath, folders);
  }

  private isInsideSmartRoot(item: FSItem): boolean {
    for (let current = item.parent; current; current = current.parent) {
      if (current.isSmartRoot) return true;
    }
    return false;
  }

  private isEligibleRoot(rootPath: string, folders: Map<string, string | undefined>): Promise<boolean> {
    const key = pathKey(rootPath);
    let eligible = this.#eligibleRoots.get(key);
    if (!eligible) {
      eligible = this.computeEligibleRoot(rootPath, folders);
      this.#eligibleRoots.set(key, eligible);
    }
    return eligible;
  }

  private async computeEligibleRoot(rootPath: string, folders: Map<string, string | undefined>): Promise<boolean> {
    const repo = this.findRepository(rootPath, folders);
    if (!repo) return false;
    if (pathKey(repo) === pathKey(rootPath)) return true;
    try {
      return !(await this.checkIgnored(repo, [rootPath])).has(pathKey(rootPath));
    } catch {
      return false;
    }
  }

  private findRepository(folder: string, cache: Map<string, string | undefined>): string | undefined {
    let current = folder;
    const visited: string[] = [];
    let repo: string | undefined;
    for (;;) {
      const key = pathKey(current);
      if (cache.has(key)) {
        repo = cache.get(key);
        break;
      }
      visited.push(key);
      if (fs.existsSync(path.join(current, '.git'))) {
        repo = current;
        break;
      }
      const parent = path.dirname(current);
      if (parent === current) break;
      current = parent;
    }
    visited.forEach((key) => cache.set(key, repo));
    return repo;
  }

  private checkIgnored(repo: string, paths: string[]): Promise<Set<string>> {
    return new Promise((resolve, reject) => {
      const child = spawn('git', ['check-ignore', '-z', '--stdin'], { cwd: repo, windowsHide: true });
      const output: Buffer[] = [];
      const errors: Buffer[] = [];
      child.stdout.on('data', (data: Buffer) => output.push(data));
      child.stderr.on('data', (data: Buffer) => errors.push(data));
      child.on('error', reject);
      child.on('close', (code) => {
        if (code !== 0 && code !== 1) {
          reject(new Error(Buffer.concat(errors).toString('utf8').trim() || `git check-ignore exited with code ${code}`));
          return;
        }
        resolve(new Set(Buffer.concat(output).toString('utf8').split('\0').filter(Boolean).map(pathKey)));
      });
      child.stdin.on('error', reject);
      child.stdin.end(paths.join('\0') + '\0');
    });
  }

  private watchRepository(repo: string): void {
    if (this.#disposed) return;
    const key = pathKey(repo);
    if (this.#watchers.has(key)) return;
    const gitDir = resolveGitDir(repo);
    const commonDir = resolveCommonGitDir(repo);
    const targets = [
      { base: repo, pattern: '**/.gitignore' },
      ...(gitDir ? [{ base: gitDir, pattern: 'index' }] : []),
      ...(commonDir ? [{ base: commonDir, pattern: 'info/exclude' }] : []),
    ];
    const scheduleRefresh = () => {
      this.#eligibleRoots.clear();
      clearTimeout(this.#refreshTimer);
      this.#refreshTimer = setTimeout(this.refresh, 150);
    };
    const watchers = targets.map(({ base, pattern }) => {
      const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(base, pattern));
      watcher.onDidCreate(scheduleRefresh);
      watcher.onDidChange(scheduleRefresh);
      watcher.onDidDelete(scheduleRefresh);
      return watcher;
    });
    this.#watchers.set(key, watchers);
  }

  reset(): void {
    this.#eligibleRoots.clear();
    clearTimeout(this.#refreshTimer);
    for (const watchers of this.#watchers.values()) watchers.forEach((watcher) => watcher.dispose());
    this.#watchers.clear();
  }

  dispose(): void {
    this.#disposed = true;
    this.reset();
    this.#registration.dispose();
  }
}
