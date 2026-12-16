import fsx from 'fs-extra';
import * as path from 'path';
import * as vscode from 'vscode';
import { TreeDataProvider } from './providers/TreeDataProvider';
import { NormalizedPaths, Settings } from './Settings';
import { Tags } from './Tags';
import { log, pathKey } from './utils';

let activeWatchers: vscode.FileSystemWatcher[] = [];
let cleanupRegistered = false;
let refreshTimer: NodeJS.Timeout | undefined;
let structureChanged = false;
const changedFiles = new Set<string>();

// Builds and installs fire thousands of events; one refresh after the burst is enough
const REFRESH_DEBOUNCE_MS = 150;

function scheduleRefresh(provider: TreeDataProvider, fsPath?: string) {
  if (fsPath === undefined) structureChanged = true;
  else changedFiles.add(fsPath);
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    refreshTimer = undefined;
    if (structureChanged) provider.refresh();
    else provider.refreshChangedFiles(changedFiles);
    structureChanged = false;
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
      scheduleRefresh(provider);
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
    const key = pathKey(entry.basePath);
    if (watched.has(key)) return;
    watched.add(key);
    watch(entry.basePath, '**/*');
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
