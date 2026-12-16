import fsx from 'fs-extra';
import path from 'path';
import * as vscode from 'vscode';
import { WORKSPACE_FOLDER_PATHS_SETTING } from './constants';
import { SavedWorkspaces } from './SavedWorkspaces';
import { isPathInside, log, pathKey, resolveTagPath } from './utils';
import { isCodeWorkspaceFile } from './utils/codeWorkspace';
import type { SavedWorkspace } from './utils/savedWorkspaces';
import { findWorkspaceFiles, loadWorkspaceFiles } from './utils/workspaceDiscovery';

const LEGACY_SETTING = 'workspaceFolderPath';
const DEBOUNCE_MS = 400;

/**
 * Imports workspace files from configured folders and individual files. Deleted files leave their entries untouched.
 */
export class WorkspaceFolderSync {
  private static watchers: vscode.FileSystemWatcher[] = [];
  private static timer: NodeJS.Timeout | undefined;
  private static pending = new Map<string, string>();
  private static queueTail: Promise<void> = Promise.resolve();
  private static generation = 0;
  private static readonly emitter = new vscode.EventEmitter<void>();
  static readonly onDidChange = WorkspaceFolderSync.emitter.event;

  static register(context: vscode.ExtensionContext) {
    context.subscriptions.push(
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (
          e.affectsConfiguration(`secondaryExplorer.${WORKSPACE_FOLDER_PATHS_SETTING}`) ||
          e.affectsConfiguration(`secondaryExplorer.${LEGACY_SETTING}`)
        ) {
          void WorkspaceFolderSync.restart();
        }
      }),
      { dispose: () => WorkspaceFolderSync.stop() },
      WorkspaceFolderSync.emitter,
    );
    void WorkspaceFolderSync.restart();
  }

  /** Uses the old setting only until the new list is explicitly configured. */
  static configuredPaths(): string[] {
    const config = vscode.workspace.getConfiguration('secondaryExplorer');
    const configured = config.inspect<string[]>(WORKSPACE_FOLDER_PATHS_SETTING)?.globalValue;
    if (configured !== undefined) {
      if (!Array.isArray(configured)) {
        log(`Workspace folder sync: ${WORKSPACE_FOLDER_PATHS_SETTING} must be an array.`);
        return [];
      }
      return configured.filter((p): p is string => typeof p === 'string');
    }
    const legacy = config.get<string>(LEGACY_SETTING);
    return typeof legacy === 'string' && legacy.trim() ? [legacy] : [];
  }

  private static resolveConfiguredPath(raw: string): string | undefined {
    return resolveTagPath(raw.trim().replace(/^~(?=$|[\\/])/, '${userHome}'));
  }

  static watchKind(workspace: SavedWorkspace): 'folder' | 'file' | undefined {
    if (!workspace.source) return undefined;
    const file = workspace.source.path;
    let direct = false;
    for (const raw of WorkspaceFolderSync.configuredPaths()) {
      const configured = WorkspaceFolderSync.resolveConfiguredPath(raw);
      if (!configured) continue;
      if (pathKey(configured) === pathKey(file)) {
        direct = true;
      } else if (isPathInside(configured, file)) {
        try {
          if (fsx.statSync(configured).isDirectory()) return 'folder';
        } catch (err) {
          if (!(err instanceof Error && 'code' in err && (err.code === 'ENOENT' || err.code === 'ENOTDIR'))) {
            log(`Workspace folder sync: cannot inspect "${configured}": ${String(err)}`);
            return 'folder';
          }
        }
      }
    }
    return direct ? 'file' : undefined;
  }

  /** Stops watching an individual file and removes its saved entry without modifying the file itself. */
  static async removeDirectWorkspace(workspace: SavedWorkspace): Promise<boolean> {
    if (!workspace.source || WorkspaceFolderSync.watchKind(workspace) !== 'file') return false;
    const fileKey = pathKey(workspace.source.path);
    const paths = WorkspaceFolderSync.configuredPaths().filter((raw) => {
      const resolved = WorkspaceFolderSync.resolveConfiguredPath(raw);
      return !resolved || pathKey(resolved) !== fileKey;
    });
    WorkspaceFolderSync.stop();
    try {
      await vscode.workspace.getConfiguration('secondaryExplorer').update(WORKSPACE_FOLDER_PATHS_SETTING, paths, vscode.ConfigurationTarget.Global);
    } finally {
      await WorkspaceFolderSync.restart();
    }
    const removal = WorkspaceFolderSync.queueTail.then(async () => {
      if (WorkspaceFolderSync.watchKind(workspace)) return false;
      return SavedWorkspaces.remove(workspace.id);
    });
    WorkspaceFolderSync.queueTail = removal.then(
      () => undefined,
      (err) => log(`Workspace folder sync: failed to remove saved workspace: ${String(err)}`),
    );
    return removal;
  }

  private static stop() {
    WorkspaceFolderSync.generation++;
    WorkspaceFolderSync.watchers.forEach((watcher) => watcher.dispose());
    WorkspaceFolderSync.watchers = [];
    clearTimeout(WorkspaceFolderSync.timer);
    WorkspaceFolderSync.timer = undefined;
    WorkspaceFolderSync.pending.clear();
  }

  private static async restart() {
    WorkspaceFolderSync.stop();
    WorkspaceFolderSync.emitter.fire();
    const generation = WorkspaceFolderSync.generation;

    const seen = new Set<string>();
    const initialFiles = new Map<string, string>();
    for (const raw of WorkspaceFolderSync.configuredPaths()) {
      if (generation !== WorkspaceFolderSync.generation) return;
      const root = WorkspaceFolderSync.resolveConfiguredPath(raw);
      if (!root || seen.has(pathKey(root))) continue;
      seen.add(pathKey(root));
      let stat: fsx.Stats;
      try {
        stat = await fsx.stat(root);
      } catch (err) {
        log(`Workspace folder sync: cannot access "${root}": ${String(err)}`);
        continue;
      }
      if (generation !== WorkspaceFolderSync.generation) return;
      const isFolder = stat.isDirectory();
      if (!isFolder && !(stat.isFile() && isCodeWorkspaceFile(root))) continue;

      const fileKey = pathKey(root);
      const base = isFolder ? root : path.dirname(root);
      let watcher: vscode.FileSystemWatcher;
      try {
        watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(base), isFolder ? '**/*' : '*'));
      } catch (err) {
        log(`Workspace folder sync: cannot watch "${root}": ${String(err)}`);
        continue;
      }
      WorkspaceFolderSync.watchers.push(watcher);
      const matches = (uri: vscode.Uri) => isCodeWorkspaceFile(uri.fsPath) && (isFolder || pathKey(uri.fsPath) === fileKey);
      watcher.onDidCreate((uri) => {
        if (!matches(uri)) return;
        WorkspaceFolderSync.emitter.fire();
        WorkspaceFolderSync.queue(uri, generation);
      });
      watcher.onDidChange((uri) => matches(uri) && WorkspaceFolderSync.queue(uri, generation));
      watcher.onDidDelete((uri) => {
        if (!matches(uri)) return;
        log(`Workspace folder sync: ${uri.fsPath} was deleted. Its saved workspace is kept.`);
        WorkspaceFolderSync.emitter.fire();
      });
      WorkspaceFolderSync.emitter.fire();
      if (isFolder) {
        try {
          const files = await findWorkspaceFiles(root);
          if (generation !== WorkspaceFolderSync.generation) return;
          files.forEach((file) => initialFiles.set(pathKey(file), file));
        } catch (err) {
          log(`Workspace folder sync: cannot scan "${root}": ${String(err)}`);
        }
      } else {
        initialFiles.set(fileKey, root);
      }
    }
    if (generation === WorkspaceFolderSync.generation) WorkspaceFolderSync.enqueueImport([...initialFiles.values()], generation);
  }

  private static queue(uri: vscode.Uri, generation: number) {
    if (generation !== WorkspaceFolderSync.generation || !isCodeWorkspaceFile(uri.fsPath)) return;
    WorkspaceFolderSync.pending.set(pathKey(uri.fsPath), uri.fsPath);
    clearTimeout(WorkspaceFolderSync.timer);
    WorkspaceFolderSync.timer = setTimeout(() => {
      const files = [...WorkspaceFolderSync.pending.values()];
      WorkspaceFolderSync.pending.clear();
      WorkspaceFolderSync.enqueueImport(files, generation);
    }, DEBOUNCE_MS);
  }

  /** Imports run one after another so two batches never overwrite each other's write. */
  private static enqueueImport(files: string[], generation: number) {
    if (!files.length) return;
    WorkspaceFolderSync.queueTail = WorkspaceFolderSync.queueTail.then(async () => {
      if (generation !== WorkspaceFolderSync.generation) return;
      try {
        const parsed = await loadWorkspaceFiles(files);
        if (generation !== WorkspaceFolderSync.generation) return;
        const result = await SavedWorkspaces.importParsed(parsed, 'sync');
        if (!result) return;
        result.failed.forEach((f) => log(`Workspace folder sync: ${f.file}: ${f.error}`));
        if (result.added || result.updated) log(`Workspace folder sync: added ${result.added}, updated ${result.updated}.`);
      } catch (err) {
        log(`Workspace folder sync failed: ${String(err)}`);
      }
    });
  }
}
