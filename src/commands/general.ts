import * as fsx from 'fs-extra';
import * as path from 'path';
import * as vscode from 'vscode';
import { NO_TAGS } from '../constants';
import { FSItem } from '../FSItem';
import { TreeDataProvider } from '../providers/TreeDataProvider';
import { Settings } from '../Settings';
import { getSelectedItems, getSettingSaveTarget, log, pickPaths, pickTags, resolveVariables } from '../utils';
import { pickRootIcon } from './iconPicker';

export function getGeneralCommands(context: vscode.ExtensionContext, treeView: vscode.TreeView<FSItem>, provider: TreeDataProvider) {
  const changeRootIcon = async (item?: FSItem) => {
    const target = item || getSelectedItems(treeView).at(-1);
    if (!target?.isRoot || target.rootIndex < 0) {
      log('Cannot change icon: not a root item');
      return;
    }

    try {
      const paths = JSON.stringify(Settings.paths);
      const currentRoot = Settings.parsedPaths.find((root) => root.rootIndex === target.rootIndex);
      if (!currentRoot || currentRoot.basePath !== target.basePath) {
        throw new Error('The selected root has changed. Please try again.');
      }
      const icon = await pickRootIcon(context, currentRoot.icon);
      if (icon === undefined) return;
      if (await Settings.updatePathIcon(target.rootIndex, paths, icon)) {
        log(`Updated icon for root: ${target.basePath}`);
      }
    } catch (error) {
      log(`Failed to change root icon: ${String(error)}`);
      void vscode.window.showErrorMessage(`Could not change root icon: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const pickAndAddToSecondaryExplorer = async () => {
    try {
      log('Browse path and add to Secondary Explorer');
      const userHome = process.env.HOME || process.env.USERPROFILE || '';

      const picked = await vscode.window.showOpenDialog({
        canSelectFolders: true,
        canSelectFiles: true,
        canSelectMany: true,
        defaultUri: vscode.workspace?.workspaceFolders?.[0].uri || vscode.Uri.file(userHome),
      });

      if (!picked) {
        log('Cancelled');
        return;
      }

      // 2. If we haven't asked the user in THIS session yet, prompt them
      if (!Settings.hasWorkspacePathSetting && Settings._sessionTarget === undefined) {
        const choice = await getSettingSaveTarget();
        if (!choice) {
          log('Cancelled');
          return;
        }
        Settings._sessionTarget = choice;
      }

      const pathsToAdd = picked
        .filter(Boolean)
        .map((u) =>
          resolveVariables(
            Settings.addFoldersOnly && fsx.statSync(u.fsPath).isFile() ? path.dirname(u.fsPath) : u.fsPath,
            Settings.hasWorkspacePathSetting || Settings._sessionTarget === vscode.ConfigurationTarget.Workspace,
            Settings.useAbsolutePath,
          ),
        )
        .filter(Boolean);

      if (!pathsToAdd.length) {
        log('No valid paths to add');
        return;
      }

      Settings.paths = [...Settings.paths, ...pathsToAdd];
      log(`Added paths to Secondary Explorer: ${pathsToAdd.join(', ')}`);
    } catch (err) {
      log(`Failed to add paths to Secondary Explorer: ${String(err)}`);
    }
  };
  const addToSecondaryExplorer = async (arg?: vscode.Uri | FSItem) => {
    try {
      log('Add to Secondary Explorer');
      const isVsCodeUri = arg && 'scheme' in arg && typeof arg.scheme === 'string';
      const treeViewItem = !isVsCodeUri && ((arg || getSelectedItems(treeView).at(-1)) as FSItem | undefined);

      if (!isVsCodeUri && !treeViewItem) {
        log('No item selected');
        return;
      }

      let uris: vscode.Uri[] = isVsCodeUri ? ([arg] as vscode.Uri[]) : treeViewItem ? [vscode.Uri.file(treeViewItem.basePath)] : [];

      // 2. If we haven't asked the user in THIS session yet, prompt them
      if (!Settings.hasWorkspacePathSetting && Settings._sessionTarget === undefined) {
        const choice = await getSettingSaveTarget();
        if (!choice) {
          log('Cancelled');
          return;
        }
        Settings._sessionTarget = choice;
      }

      const pathsToAdd = uris
        .filter(Boolean)
        .map((u) =>
          resolveVariables(
            Settings.addFoldersOnly && fsx.statSync(u.fsPath).isFile() ? path.dirname(u.fsPath) : u.fsPath,
            Settings.hasWorkspacePathSetting || Settings._sessionTarget === vscode.ConfigurationTarget.Workspace,
            Settings.useAbsolutePath,
          ),
        )
        .filter(Boolean);

      if (!pathsToAdd.length) {
        log('No valid paths to add');
        return;
      }

      Settings.paths = [...Settings.paths, ...pathsToAdd];
      log(`Added paths to Secondary Explorer: ${pathsToAdd.join(', ')}`);
    } catch (err) {
      log(`Failed to add paths to Secondary Explorer: ${String(err)}`);
    }
  };

  const addSelectedToWorkspace = async (item?: FSItem) => {
    try {
      log('Add to workspace');
      const selectedItems = getSelectedItems(treeView);
      // If multiple items are selected, pick the last one
      const targetItem = selectedItems.length <= 1 && item ? item : selectedItems.at(-1);

      if (!targetItem) {
        log('No item selected');
        return;
      }

      // If it's a file, use its parent folder
      let folderPath: string;
      if (targetItem.type === 'file') {
        folderPath = path.dirname(targetItem.basePath);
      } else {
        folderPath = targetItem.basePath;
      }

      const folderUri = vscode.Uri.file(folderPath);

      // Prevent duplicates: check if already in workspace
      const existing = vscode.workspace.workspaceFolders?.some((f) => f.uri.fsPath === folderUri.fsPath);
      if (existing) {
        log('Already in workspace');
        return;
      }

      // Add folder to workspace
      vscode.workspace.updateWorkspaceFolders(vscode.workspace.workspaceFolders ? vscode.workspace.workspaceFolders.length : 0, null, {
        uri: folderUri,
      });

      vscode.window.setStatusBarMessage(`Added folder "${path.basename(folderPath)}" to workspace`, 2000);
      log(`Added folder to workspace: ${folderPath}`);
    } catch (err) {
      log(`Failed to add folder to workspace: ${String(err)}`);
    }
  };

  const removePath = async (item?: FSItem) => {
    try {
      log('Remove path');
      const treeViewItem = item || getSelectedItems(treeView).at(-1);
      if (!treeViewItem) {
        log('No item selected');
        return;
      }

      if (treeViewItem.rootIndex < 0) {
        log('Not a root item');
        return;
      }
      Settings.paths = Settings.paths.filter((_, index) => index !== treeViewItem.rootIndex);
      vscode.window.setStatusBarMessage('Path removed from Secondary Explorer', 1500);
      log(`Removed root path from Secondary Explorer: ${treeViewItem.basePath}`);
    } catch (err) {
      log(`Failed to remove root path from Secondary Explorer: ${String(err)}`);
    }
  };

  const hidePath = async (item?: FSItem) => {
    try {
      log('Hide path');
      const treeViewItem = item || getSelectedItems(treeView).at(-1);
      if (!treeViewItem) {
        log('No item selected');
        return;
      }

      if (treeViewItem.rootIndex < 0) {
        log('Not a root item');
        return;
      }

      Settings.updatePathConfig(treeViewItem.rootIndex, { hidden: true });
      vscode.window.setStatusBarMessage('Path set to hidden from Secondary Explorer', 1500);
      log(`Path hidden in Secondary Explorer: ${treeViewItem.basePath}`);
    } catch (err) {
      log(`Failed to hide path in Secondary Explorer: ${String(err)}`);
    }
  };

  const handleTagAssignment = async (tags: string[]) => {
    const selectedIndices = await pickPaths(Settings.parsedPaths, tags);
    if (!selectedIndices) return;
    Settings.updateSettingsTags(selectedIndices, tags, true);
  };

  const handleNoTagsAssignment = async () => {
    const available = provider.tags.filter((t) => t !== NO_TAGS);
    const tags = await pickTags(available);
    if (!tags?.length) return;

    const selectedIndices = await pickPaths(
      Settings.parsedPaths.filter((p) => p.tags.includes(NO_TAGS)),
      tags,
    );
    if (!selectedIndices) return;

    Settings.updateSettingsTags(selectedIndices, tags, false);
  };

  const assignTagToPaths = async (item: FSItem) => {
    try {
      log('Assign tags');
      const treeItem = item || getSelectedItems(treeView).at(-1);
      if (!treeItem || !treeItem.tag || !treeItem.isTag) {
        log('Not a valid tag item');
        return;
      }

      if (treeItem.tag === NO_TAGS) {
        await handleNoTagsAssignment();
      } else if (treeItem.isTag) {
        await handleTagAssignment([treeItem.tag]);
      }

      log(`Tags assigned successfully`);
    } catch (err) {
      log(`Failed to assign tags: ${err}`);
    }
  };

  const editPathTags = async (item: FSItem) => {
    try {
      log('Edit tags');
      const treeViewItem = item || getSelectedItems(treeView).at(-1);
      if (!treeViewItem || treeViewItem.rootIndex < 0) {
        log('Not a valid root item');
        return;
      }

      const updatedTags = await pickTags(
        provider.tags.filter((t) => t !== NO_TAGS),
        item.tags,
      );
      if (!updatedTags) {
        log('Cancelled');
        return;
      }

      Settings.updatePathConfig(treeViewItem.rootIndex, { tags: updatedTags });

      log(`Tags updated: ${treeViewItem.basePath}`);
    } catch (err) {
      log(`Failed to edit tags in Secondary Explorer: ${String(err)}`);
    }
  };

  const openSettings = () => {
    const showWorkspaceSetting = Settings.hasWorkspacePathSetting || Settings._sessionTarget === vscode.ConfigurationTarget.Workspace;
    vscode.commands.executeCommand(
      showWorkspaceSetting ? 'workbench.action.openWorkspaceSettings' : 'workbench.action.openSettings',
      ' @ext:thinker.secondary-explorer ',
    );
  };

  const generalCommands = {
    refresh: () => {
      provider.loadPaths();
      provider.refresh();
      vscode.window.showInformationMessage('Secondary Explorer refreshed.');
    },
    openSettings,
    pickAndAddToSecondaryExplorer,
    addToSecondaryExplorer,
    addSelectedToWorkspace,
    removePath,
    hidePath,
    assignTagToPaths,
    editPathTags,
    changeRootIcon,
  };

  return generalCommands;
}
