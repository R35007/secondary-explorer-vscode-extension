// The module 'vscode' contains the VS Code extensibility API
// Import the module and reference it with the alias vscode in your code below

import * as fsx from 'fs-extra';
import * as path from 'path';
import * as vscode from 'vscode';
import { Commands, COMMIT_SCHEME } from './constants';
import { CommitContentProvider } from './providers/CommitContentProvider';
import { registerCommands } from './commands';
import { UndoManager } from './UndoManager';
import { TreeDataProvider, TreeDragAndDropController, SavedWorkspacesProvider } from './providers';
import { registerPathWatchers } from './registerPathWatchers';
import { RecentFiles } from './RecentFiles';
import { ClipboardHistory } from './ClipboardHistory';
import { SavedWorkspaces } from './SavedWorkspaces';
import { Settings } from './Settings';
import { GitService } from './smart/GitService';
import { SmartService } from './smart/SmartService';
import { Tags } from './Tags';
import { hasLegacyPathTags, migrateLegacyTags } from './migrations/migrateLegacyTags';
import { log, setContext } from './utils';

export async function activate(context: vscode.ExtensionContext) {
  log('Activating Secondary Explorer extension…');

  // Register first so every later configuration listener sees fresh roots
  Settings.register(context);

  // Register before migrating so migration writes invalidate the tag index
  Tags.register(context);
  await migrateLegacyTags();

  // Restore context key logic for keybindings and view title icons
  await setContext('secondaryExplorer.hasSelection', false);
  await setContext('secondaryExplorer.hasConfiguredPaths', Settings.paths.length > 0);
  await setContext('secondaryExplorer.hasValidPaths', false);
  await setContext('secondaryExplorer.isFiltered', false);

  // The Properties menu entry only makes sense when its extension is installed
  const syncPropertiesContext = () => setContext('secondaryExplorer.hasPropertiesExtension', !!vscode.extensions.getExtension('Thinker.properties'));
  await syncPropertiesContext();
  context.subscriptions.push(vscode.extensions.onDidChange(() => void syncPropertiesContext()));

  RecentFiles.init(context);
  ClipboardHistory.init(context);
  const gitService = new GitService();
  const smartService = new SmartService(() => RecentFiles.list, () => ClipboardHistory.list, gitService);
  context.subscriptions.push(
    gitService,
    smartService,
    RecentFiles.onDidChange(() => smartService.invalidateKinds('recentlyOpened')),
    ClipboardHistory.onDidChange(() => smartService.invalidateKinds('clipboardHistory')),
    gitService.onDidChange(() => smartService.invalidateKinds('git')),
  );
  const provider = new TreeDataProvider(smartService);
  context.subscriptions.push(provider, vscode.workspace.registerTextDocumentContentProvider(COMMIT_SCHEME, new CommitContentProvider()));
  const undoManager = new UndoManager(() => Settings.undoHistoryDepth);
  const syncUndoContext = () => {
    void setContext('secondaryExplorer.canUndo', undoManager.canUndo);
    void setContext('secondaryExplorer.canRedo', undoManager.canRedo);
  };
  context.subscriptions.push(undoManager.onDidChange(syncUndoContext));
  syncUndoContext();
  const treeView = vscode.window.createTreeView('secondaryExplorerView', {
    treeDataProvider: provider,
    showCollapseAll: true,
    canSelectMany: true,
    dragAndDropController: new TreeDragAndDropController(provider, undoManager),
  });
  context.subscriptions.push(treeView);
  context.subscriptions.push(
    provider.onDidChangeFilter((filter) => {
      treeView.message = filter ? `Filtered by "${filter.glob}". Use Clear Quick Filter to show everything.` : undefined;
    }),
  );

  const commands = registerCommands(context, treeView, provider, undoManager);
  const revealInSecondaryExplorer = commands[Commands.RevealInSecondaryExplorer];

  SavedWorkspaces.register(context);
  // The saved workspaces file wins over the settings, so apply the active entry on startup
  void SavedWorkspaces.syncActiveToSettings();
  const workspacesProvider = new SavedWorkspacesProvider(context.extensionUri);
  context.subscriptions.push(
    workspacesProvider,
    vscode.window.createTreeView('secondaryExplorerWorkspacesView', { treeDataProvider: workspacesProvider }),
    SavedWorkspaces.onDidChange(() => workspacesProvider.refresh()),
    Tags.onDidChange(() => workspacesProvider.refresh()),
    vscode.workspace.onDidChangeWorkspaceFolders(() => workspacesProvider.refresh()),
    // Settings changes can make the active workspace dirty or change which paths are already in the explorer.
    vscode.workspace.onDidChangeConfiguration((e) => e.affectsConfiguration('secondaryExplorer') && workspacesProvider.refresh()),
  );

  if (provider.allPaths.length || Tags.getAllTaggedPaths().length) {
    registerPathWatchers(context, provider, provider.allPaths);
  }

  // Dynamically set the view title: the folder name for a single root, else the saved workspace name or a generic workspace title
  function updateViewTitle() {
    const [only] = provider.allPaths;
    const single = provider.hasSingleRoot && fsx.statSync(only.basePath).isDirectory();
    const saved = SavedWorkspaces.activeId ? SavedWorkspaces.get(SavedWorkspaces.activeId) : undefined;

    treeView.description = single ? only.basePath : undefined;
    if (single) treeView.title = only.name || path.basename(only.basePath);
    else if (saved) treeView.title = saved.name;
    else treeView.title = provider.allPaths.length > 1 ? 'Untitled (Workspace)' : 'Secondary Explorer';
  }

  updateViewTitle();
  context.subscriptions.push(
    SavedWorkspaces.onDidChange(updateViewTitle),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (
        e.affectsConfiguration('secondaryExplorer.paths') ||
        e.affectsConfiguration('secondaryExplorer.showInvalidPaths') ||
        e.affectsConfiguration('secondaryExplorer.viewAsList') ||
        e.affectsConfiguration('secondaryExplorer.showEmptyDirectories') ||
        e.affectsConfiguration('secondaryExplorer.showUntaggedAtRoot') ||
        e.affectsConfiguration('secondaryExplorer.addFoldersOnly') ||
        e.affectsConfiguration('secondaryExplorer.rootPathSortOrder') ||
        e.affectsConfiguration('secondaryExplorer.itemsSortOrderPattern') ||
        e.affectsConfiguration('secondaryExplorer.itemDetails') ||
        e.affectsConfiguration('secondaryExplorer.itemDetailsVisibility') ||
        e.affectsConfiguration('secondaryExplorer.itemsSortBy')
      ) {
        log('Configuration changed, refreshing view');

        if (e.affectsConfiguration('secondaryExplorer.paths')) {
          if (hasLegacyPathTags()) {
            void migrateLegacyTags();
          }
          provider.loadPaths();
          registerPathWatchers(context, provider, provider.allPaths);
          updateViewTitle();
        } else if (e.affectsConfiguration('secondaryExplorer.showInvalidPaths')) {
          Settings.invalidateParsedPaths();
          updateViewTitle();
        }

        provider.refresh();
      }
    }),
    // Tagged paths outside every root need their own watchers
    Tags.onDidChange(() => registerPathWatchers(context, provider, provider.allPaths)),
    // Paths using ${workspaceFolder} variables resolve differently when workspace folders change
    vscode.workspace.onDidChangeWorkspaceFolders(() => {
      log('Workspace folders changed, refreshing view');
      provider.loadPaths();
      registerPathWatchers(context, provider, provider.allPaths);
      updateViewTitle();
      provider.refresh();
    }),
  );

  context.subscriptions.push(treeView.onDidChangeSelection((e) => setContext('secondaryExplorer.hasSelection', e.selection.length > 0)));

  const activeTabUri = () => {
    const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
    if (input instanceof vscode.TabInputText || input instanceof vscode.TabInputCustom || input instanceof vscode.TabInputNotebook) return input.uri;
    if (input instanceof vscode.TabInputTextDiff || input instanceof vscode.TabInputNotebookDiff) return input.modified;
    return undefined;
  };
  const autoRevealActiveEditor = async () => {
    if (!Settings.autoReveal || !treeView.visible) return;
    const uri = activeTabUri();
    if (uri?.scheme !== 'file') return;
    await revealInSecondaryExplorer(uri);
  };
  let activeTab = vscode.window.tabGroups.activeTabGroup.activeTab;
  let activeUri = activeTabUri()?.toString();
  const onActiveTabChanged = () => {
    const nextTab = vscode.window.tabGroups.activeTabGroup.activeTab;
    const nextUri = activeTabUri()?.toString();
    if (nextTab === activeTab && nextUri === activeUri) return;
    activeTab = nextTab;
    activeUri = nextUri;
    void autoRevealActiveEditor();
  };
  context.subscriptions.push(
    vscode.window.tabGroups.onDidChangeTabs(onActiveTabChanged),
    vscode.window.tabGroups.onDidChangeTabGroups(onActiveTabChanged),
    treeView.onDidChangeVisibility((e) => e.visible && void autoRevealActiveEditor()),
    vscode.workspace.onDidChangeConfiguration((e) => e.affectsConfiguration('secondaryExplorer.autoReveal') && void autoRevealActiveEditor()),
  );
  void autoRevealActiveEditor();

  // Relative times ("2h ago") only change when the tree re-renders, so refresh when the user comes back to it
  const refreshRelativeTimes = () => {
    if (treeView.visible && provider.showsRelativeTime) provider.refresh();
  };
  context.subscriptions.push(
    treeView.onDidChangeVisibility((e) => e.visible && refreshRelativeTimes()),
    vscode.window.onDidChangeWindowState((state) => state.focused && refreshRelativeTimes()),
  );

  await setContext('secondaryExplorer.isActivated', true);
  log('Secondary Explorer extension activated successfully');
}

export function deactivate() {
  log('Secondary Explorer extension deactivated');
}
