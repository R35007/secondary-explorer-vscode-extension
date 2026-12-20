import fsx from 'fs-extra';
import * as path from 'path';
import * as vscode from 'vscode';
import { TreeDataProvider } from './providers/TreeDataProvider';
import { NormalizedPaths, Settings } from './Settings';
import { Tags } from './Tags';
import { log, pathKey } from './utils';
import { resolveCommonGitDir, resolveGitDir } from './utils/worktree';

let activeWatchers: vscode.FileSystemWatcher[] = [];
let cleanupRegistered = false;
let refreshTimer: NodeJS.Timeout | undefined;
let structureChanged = false;
let includedRootChanged = false;
const changedFiles = new Set<string>();

function commonGitWorktrees(basePath: string) {
  const common = resolveCommonGitDir(basePath);
  return common ? { base: common, glob: 'worktrees/**' } : undefined;
}

// Builds and installs fire thousands of events; one refresh after the burst is enough
const REFRESH_DEBOUNCE_MS = 150;

function scheduleRefresh(provider: TreeDataProvider, fsPath?: string, reloadPaths = false) {
  if (fsPath === undefined) structureChanged = true;
  else changedFiles.add(fsPath);
  includedRootChanged ||= reloadPaths;
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    refreshTimer = undefined;
    if (structureChanged) {
      if (includedRootChanged) provider.loadPaths();
      provider.refresh();
    } else provider.refreshChangedFiles(changedFiles);
    structureChanged = false;
    includedRootChanged = false;
    changedFiles.clear();
  }, REFRESH_DEBOUNCE_MS);
}

export function registerPathWatchers(context: vscode.ExtensionContext, provider: TreeDataProvider, parsedPaths: NormalizedPaths[]) {
  // Dispose existing watchers before creating new ones
  activeWatchers.forEach((w) => w.dispose());
  activeWatchers = [];

  // Register a single cleanup disposable once for the lifetime of the extension
  if (!cleanupRegistered) {
    context.subscriptions.push({
      dispose: () => {
        clearTimeout(refreshTimer);
        structureChanged = false;
        includedRootChanged = false;
        changedFiles.clear();
        activeWatchers.forEach((w) => w.dispose());
      },
    });
    cleanupRegistered = true;
  }

  const watch = (base: string, glob: string) => {
    const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(base, glob));
    const onStructureChange = (uri: vscode.Uri) => {
      provider.smart.notifyFileEvent(uri);
      const name = pathKey(path.basename(uri.fsPath));
      const parent = pathKey(path.dirname(uri.fsPath));
      const reloadPaths = parsedPaths.some(
        (root) => pathKey(root.basePath) === parent && root.include.some((pattern) => {
          const key = pathKey(pattern);
          return key === name || key === `**/${name}`;
        }),
      );
      scheduleRefresh(provider, undefined, reloadPaths);
    };

    watcher.onDidCreate(onStructureChange);
    watcher.onDidDelete(onStructureChange);
    watcher.onDidChange((uri) => {
      provider.smart.notifyFileEvent(uri);
      scheduleRefresh(provider, uri.fsPath);
    });

    activeWatchers.push(watcher);
  };

  // Smart roots that scan the same folder as another root share its watcher
  const watched = new Set<string>();
  parsedPaths.forEach((entry) => {
    // A clipboard history has no folder; watching the home folder would be wasteful
    if (entry.smart?.kind === 'clipboardHistory') return;
    const key = pathKey(entry.basePath);
    if (watched.has(key)) return;
    watched.add(key);
    watch(entry.basePath, '**/*');
  });

  // The branch shown on a worktree root and the list of worktrees live in the Git folder, outside the watched root
  const watchedGit = new Set<string>();
  parsedPaths
    .filter((entry) => entry.worktree && !entry.smartKey)
    .forEach((entry) => {
      const gitDir = resolveGitDir(entry.basePath);
      const targets = [gitDir && { base: gitDir, glob: 'HEAD' }, commonGitWorktrees(entry.basePath)];
      targets.forEach((target) => {
        if (!target || watchedGit.has(`${pathKey(target.base)}|${target.glob}`)) return;
        watchedGit.add(`${pathKey(target.base)}|${target.glob}`);
        const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(target.base, target.glob));
        watcher.onDidCreate(() => scheduleRefresh(provider));
        watcher.onDidChange(() => scheduleRefresh(provider));
        watcher.onDidDelete(() => scheduleRefresh(provider));
        activeWatchers.push(watcher);
      });
    });

  // Tagged paths outside every root are not covered by the root watchers
  const outsideRoots = Tags.getAllTaggedPaths().filter((p) => !Settings.getContainingRoot(p, parsedPaths));
  outsideRoots.forEach((tagged) => {
    if (fsx.pathExistsSync(tagged) && fsx.statSync(tagged).isDirectory()) watch(tagged, '**/*');
    // Catches the tagged item itself being created, renamed or deleted
    const parent = path.dirname(tagged);
    if (fsx.pathExistsSync(parent)) watch(parent, path.basename(tagged));
  });

  log(`Path watchers registered for ${parsedPaths.length} path(s) and ${outsideRoots.length} tagged path(s)`);
}
