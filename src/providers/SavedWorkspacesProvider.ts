import fsx from 'fs-extra';
import * as path from 'path';
import * as vscode from 'vscode';
import { Commands } from '../constants';
import { SavedWorkspaces } from '../SavedWorkspaces';
import { Settings } from '../Settings';
import { entryIcon, entryIdentity, entryName, isSmartEntry, resolveEntryPath, smartEntryIcon, smartEntryLabel } from '../savedWorkspacePaths';
import { pathKey } from '../utils';
import { resolveConfiguredIcon } from '../utils/emoji';
import { matchesCurrent } from '../utils/savedWorkspaces';
import type { SavedWorkspace } from '../utils/savedWorkspaces';

export type SavedPathType = 'folder' | 'file' | 'smart' | 'missing' | 'unresolved';

/** One entry of a saved workspace's `paths`, shown below the workspace. */
export type SavedWorkspacePath = {
  kind: 'path';
  workspaceId: string;
  index: number;
  entry: unknown;
  resolved?: string;
  type: SavedPathType;
  inExplorer: boolean;
  inVSCode: boolean;
};

export type SavedWorkspaceNode = SavedWorkspace | SavedWorkspacePath;

export const isPathNode = (node: unknown): node is SavedWorkspacePath => !!node && typeof node === 'object' && (node as { kind?: unknown }).kind === 'path';

const ICONS: Record<SavedPathType, string> = { folder: 'folder', file: 'file', smart: 'search', missing: 'warning', unresolved: 'warning' };
const KIND_LABELS: Record<SavedPathType, string> = {
  folder: 'folder',
  file: 'file',
  smart: 'smart folder',
  missing: 'not found',
  unresolved: 'cannot be resolved in this window',
};

async function classify(entry: unknown): Promise<{ type: SavedPathType; resolved?: string }> {
  if (isSmartEntry(entry)) return { type: 'smart' };
  const resolved = resolveEntryPath(entry);
  if (!resolved) return { type: 'unresolved' };
  try {
    return { type: (await fsx.stat(resolved)).isDirectory() ? 'folder' : 'file', resolved };
  } catch {
    return { type: 'missing', resolved };
  }
}

export class SavedWorkspacesProvider implements vscode.TreeDataProvider<SavedWorkspaceNode>, vscode.Disposable {
  private readonly emitter = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.emitter.event;
  private readonly workspaceIcon: vscode.Uri;

  constructor(private readonly extensionUri: vscode.Uri) {
    this.workspaceIcon = vscode.Uri.joinPath(extensionUri, 'images', 'logo.png');
  }

  refresh() {
    this.emitter.fire();
  }

  getChildren(element?: SavedWorkspaceNode): SavedWorkspaceNode[] | Promise<SavedWorkspaceNode[]> {
    if (!element) return [...SavedWorkspaces.list()];
    if (isPathNode(element)) return [];
    return this.getPathNodes(element);
  }

  getParent(element: SavedWorkspaceNode): SavedWorkspace | undefined {
    return isPathNode(element) ? SavedWorkspaces.get(element.workspaceId) : undefined;
  }

  private async getPathNodes(workspace: SavedWorkspace): Promise<SavedWorkspacePath[]> {
    const inExplorer = new Set(Settings.paths.map(entryIdentity));
    const inVSCode = new Set((vscode.workspace.workspaceFolders ?? []).map((folder) => pathKey(folder.uri.fsPath)));
    return Promise.all(
      workspace.paths.map(async (entry, index) => {
        const { type, resolved } = await classify(entry);
        return {
          kind: 'path' as const,
          workspaceId: workspace.id,
          index,
          entry,
          resolved,
          type,
          inExplorer: inExplorer.has(entryIdentity(entry)),
          inVSCode: !!resolved && inVSCode.has(pathKey(resolved)),
        };
      }),
    );
  }

  getTreeItem(node: SavedWorkspaceNode): vscode.TreeItem {
    return isPathNode(node) ? this.getPathItem(node) : this.getWorkspaceItem(node);
  }

  private getWorkspaceItem(workspace: SavedWorkspace): vscode.TreeItem {
    const current = SavedWorkspaces.capture();
    const activeId = SavedWorkspaces.activeId ?? SavedWorkspaces.getMatching(current)?.id;
    const isActive = activeId === workspace.id;
    const isDirty = isActive && !matchesCurrent(workspace, current);
    const item = new vscode.TreeItem(
      workspace.name,
      workspace.paths.length ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.None,
    );
    item.id = workspace.id;
    item.contextValue = ['savedWorkspace', isDirty ? 'dirty' : '', workspace.source ? 'file' : ''].filter(Boolean).join('.');
    item.iconPath = this.workspaceIcon;
    const pathCount = `${workspace.paths.length} ${workspace.paths.length === 1 ? 'path' : 'paths'}`;
    item.description = isActive ? `${pathCount} · active` : pathCount;
    item.accessibilityInformation = {
      label: `${workspace.name}, ${workspace.paths.length} paths${isActive ? ', active' : ''}${isDirty ? ', unsaved changes' : ''}`,
      role: 'treeitem',
    };

    const tooltip = new vscode.MarkdownString(undefined, true);
    tooltip.appendText(`${workspace.name}\n${isActive ? 'Active. ' : ''}${isDirty ? 'Unsaved changes. ' : ''}Saved ${new Date(workspace.savedAt).toLocaleString()}`);
    item.tooltip = tooltip;
    return item;
  }

  private getPathItem(node: SavedWorkspacePath): vscode.TreeItem {
    const { entry, resolved, type } = node;
    const raw = typeof entry === 'string' ? entry : undefined;
    const label = entryName(entry) ?? (resolved ? path.basename(resolved) || resolved : type === 'smart' ? 'Smart folder' : (raw ?? JSON.stringify(entry)));
    const item = new vscode.TreeItem(label, vscode.TreeItemCollapsibleState.None);
    item.id = `${node.workspaceId}/${node.index}`;
    const configured = type === 'missing' || type === 'unresolved' ? undefined : entryIcon(entry);
    const configuredIcon = configured && resolveConfiguredIcon(this.extensionUri, configured);
    if (configuredIcon) item.iconPath = configuredIcon;
    else if (type === 'file' && resolved) {
      // The file icon theme picks the icon from the resource URI, as in the explorer
      item.resourceUri = vscode.Uri.file(resolved);
      item.iconPath = vscode.ThemeIcon.File;
    } else item.iconPath = new vscode.ThemeIcon(type === 'smart' ? smartEntryIcon(entry) : ICONS[type]);
    item.description = type === 'smart' ? smartEntryLabel(entry) : (resolved ?? raw);
    item.tooltip = resolved ?? (type === 'unresolved' ? `${label} (cannot be resolved in this window)` : label);
    // Paths that are not available here cannot be added anywhere, so they never get the "notIn" tokens
    const available = type !== 'missing' && type !== 'unresolved';
    item.contextValue = [
      'workspacePath',
      type,
      available && !node.inExplorer ? 'notInExplorer' : '',
      type === 'folder' && !node.inVSCode ? 'notInVSCode' : '',
    ]
      .filter(Boolean)
      .join('.');
    item.accessibilityInformation = {
      label: `${label}, ${type === 'smart' ? `${smartEntryLabel(entry)} smart folder` : KIND_LABELS[type]}${node.inExplorer ? ', already in Secondary Explorer' : ''}`,
      role: 'treeitem',
    };
    item.command = { command: Commands.OpenSavedPath, title: 'Open in Secondary Explorer', arguments: [node] };
    return item;
  }

  dispose() {
    this.emitter.dispose();
  }
}
