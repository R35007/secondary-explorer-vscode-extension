import * as vscode from 'vscode';
import { Commands } from '../constants';
import { SavedWorkspaces } from '../SavedWorkspaces';
import { WorkspaceFolderSync } from '../WorkspaceFolderSync';
import { matchesCurrent } from '../utils/savedWorkspaces';
import type { SavedWorkspace } from '../utils/savedWorkspaces';

export class SavedWorkspacesProvider implements vscode.TreeDataProvider<SavedWorkspace>, vscode.Disposable {
  private readonly emitter = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.emitter.event;

  refresh() {
    this.emitter.fire();
  }

  getChildren(element?: SavedWorkspace): SavedWorkspace[] {
    return element ? [] : [...SavedWorkspaces.list()];
  }

  getTreeItem(workspace: SavedWorkspace): vscode.TreeItem {
    const current = SavedWorkspaces.capture();
    const activeId = SavedWorkspaces.activeId ?? SavedWorkspaces.getMatching(current)?.id;
    const isActive = activeId === workspace.id;
    const isDirty = isActive && !matchesCurrent(workspace, current);
    const isWatchedFolder = WorkspaceFolderSync.watchKind(workspace) === 'folder';
    const item = new vscode.TreeItem(workspace.name, vscode.TreeItemCollapsibleState.None);
    item.id = workspace.id;
    item.contextValue = [
      'savedWorkspace',
      isDirty ? 'dirty' : '',
      isWatchedFolder ? 'watched' : 'removable',
      workspace.source ? 'file' : '',
    ].filter(Boolean).join('.');
    item.iconPath = new vscode.ThemeIcon(isActive ? 'check' : 'folder-library');
    item.description = `${workspace.paths.length} ${workspace.paths.length === 1 ? 'path' : 'paths'}`;
    item.accessibilityInformation = {
      label: `${workspace.name}, ${workspace.paths.length} paths${isActive ? ', active' : ''}${isDirty ? ', unsaved changes' : ''}`,
      role: 'treeitem',
    };

    const tooltip = new vscode.MarkdownString(undefined, true);
    tooltip.appendText(`${workspace.name}\n${isActive ? 'Active. ' : ''}${isDirty ? 'Unsaved changes. ' : ''}Saved ${new Date(workspace.savedAt).toLocaleString()}`);
    item.tooltip = tooltip;

    item.command = { command: Commands.LoadSavedWorkspace, title: 'Load Saved Workspace', arguments: [workspace] };
    return item;
  }

  dispose() {
    this.emitter.dispose();
  }
}
