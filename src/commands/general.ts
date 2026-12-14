import * as fsx from 'fs-extra';
import * as path from 'path';
import * as vscode from 'vscode';
import { NO_TAGS } from '../constants';
import { FSItem } from '../FSItem';
import { TreeDataProvider } from '../providers/TreeDataProvider';
import { Settings } from '../Settings';
import { Tags } from '../Tags';
import { getSelectedItems, getSettingSaveTarget, isPathInside, log, pathKey, pickPaths, pickTags, resolveVariables } from '../utils';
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

      await Settings.updatePathConfig(treeViewItem.rootIndex, { hidden: true });
      vscode.window.setStatusBarMessage('Path set to hidden from Secondary Explorer', 1500);
      log(`Path hidden in Secondary Explorer: ${treeViewItem.basePath}`);
    } catch (err) {
      log(`Failed to hide path in Secondary Explorer: ${String(err)}`);
    }
  };

  const excludeSelected = async (item?: FSItem) => {
    try {
      const selectedItems = getSelectedItems(treeView);
      const candidates = selectedItems.length <= 1 && item ? [item] : selectedItems;
      const targets = candidates.filter((target) => !target.isRoot && target.rootIndex < 0 && !target.isTag);
      if (targets.length === 0) {
        log('Cannot exclude: no non-root file or folder selected');
        return;
      }

      // Group the new patterns by the configured root they belong to.
      const patternsByRoot = new Map<number, string[]>();
      for (const target of targets) {
        let rootItem = target.parent;
        while (rootItem && rootItem.rootIndex < 0) rootItem = rootItem.parent;
        if (!rootItem) throw new Error('Could not find the configured root for this item.');

        const root = Settings.parsedPaths.find((pathObj) => pathObj.rootIndex === rootItem.rootIndex);
        if (!root || !isPathInside(root.basePath, target.basePath)) {
          throw new Error('The selected item is no longer inside a configured root.');
        }

        const relativePath = path.relative(root.basePath, target.basePath).replace(/\\/g, '/');
        const pattern = `**/${relativePath}`;
        const patterns = patternsByRoot.get(root.rootIndex) ?? [];
        patterns.push(...(target.type === 'folder' ? [pattern, `${pattern}/**`] : [pattern]));
        patternsByRoot.set(root.rootIndex, patterns);
      }

      for (const [rootIndex, patterns] of patternsByRoot) {
        const root = Settings.parsedPaths.find((pathObj) => pathObj.rootIndex === rootIndex);
        if (!root) throw new Error('The configured root is no longer available.');
        const updated = await Settings.updatePathConfig(rootIndex, {
          exclude: [...new Set([...root.exclude, ...patterns])],
        });
        if (!updated) {
          log('Cancelled excluding items');
          return;
        }
      }

      const label = targets.length === 1 ? path.basename(targets[0].basePath) : `${targets.length} items`;
      vscode.window.setStatusBarMessage(`Excluded ${label}`, 2000);
      log(`Excluded from Secondary Explorer: ${targets.map((t) => t.basePath).join(', ')}`);
    } catch (error) {
      log(`Failed to exclude items from Secondary Explorer: ${String(error)}`);
      void vscode.window.showErrorMessage(`Could not exclude: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const handleTagAssignment = async (tags: string[]) => {
    const roots = Settings.parsedPaths;
    const selected = await pickPaths(roots, tags, (p) => Tags.getTagsForPath(p));
    if (!selected) return;

    const selectedKeys = new Set(selected.map(pathKey));
    const unselected = roots.map((r) => r.basePath).filter((p) => !selectedKeys.has(pathKey(p)));
    await Tags.edit({
      remove: tags.flatMap((tag) => unselected.map((p): [string, string] => [tag, p])),
      add: tags.flatMap((tag) => selected.map((p): [string, string] => [tag, p])),
    });
  };

  const handleNoTagsAssignment = async () => {
    const tags = await pickTags(Tags.getTagNames());
    if (!tags?.length) return;

    const untagged = Settings.parsedPaths.filter((p) => !Tags.isTagged(p.basePath));
    const selected = await pickPaths(untagged, tags, () => []);
    if (!selected) return;

    await Tags.addTag(selected, tags);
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

  const deleteTag = async (item?: FSItem) => {
    try {
      const treeItem = item || getSelectedItems(treeView).at(-1);
      if (!treeItem?.isTag || !treeItem.tag || treeItem.tag === NO_TAGS) {
        log('Not a deletable tag item');
        return;
      }

      if (await Tags.deleteTag(treeItem.tag)) {
        log(`Tag deleted: ${treeItem.tag}`);
        vscode.window.setStatusBarMessage(`Deleted tag "${treeItem.tag}"`, 2000);
      }
    } catch (err) {
      log(`Failed to delete tag: ${String(err)}`);
    }
  };

  const editPathTags = async (item?: FSItem) => {
    try {
      log('Edit tags');
      const selected = getSelectedItems(treeView).filter((i) => !i.isTag && i.basePath);
      const inSelection = !!item && selected.some((s) => pathKey(s.basePath) === pathKey(item.basePath));
      const targets = item && !item.isTag && item.basePath && !inSelection ? [item] : selected;
      if (!targets.length) {
        log('No file or folder selected');
        return;
      }

      const targetPaths = targets.map((t) => t.basePath);
      const commonTags = Tags.getCommonTags(targetPaths);
      const updatedTags = await pickTags(Tags.getTagNames(), commonTags);
      if (!updatedTags) {
        log('Cancelled');
        return;
      }

      if (await Tags.setTagsForPaths(targetPaths, updatedTags, commonTags)) {
        log(`Tags updated: ${targetPaths.join(', ')}`);
      }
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
    excludeSelected,
    assignTagToPaths,
    deleteTag,
    editPathTags,
    changeRootIcon,
  };

  return generalCommands;
}
