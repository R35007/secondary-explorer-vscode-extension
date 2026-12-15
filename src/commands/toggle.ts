import * as vscode from 'vscode';
import { FSItem } from '../FSItem';
import { Settings } from '../Settings';
import { getSelectedItems, log } from '../utils';
import { DEFAULT_ITEM_DETAILS } from '../utils/details';

export function getToggleCommands(treeView: vscode.TreeView<FSItem>) {
  const toggleViewMode = async (item?: FSItem) => {
    try {
      log('Toggle view mode');
      const treeViewItem = item || getSelectedItems(treeView).at(-1);
      if (!treeViewItem) {
        log('No item selected');
        return;
      }

      if (treeViewItem.rootIndex < 0) {
        log('Not a folder root');
        return;
      }

      const asList = !(treeViewItem.viewAsList ?? Settings.viewAsList);
      await Settings.updatePathConfig(treeViewItem.rootIndex, { viewAsList: asList });
      vscode.window.setStatusBarMessage(`View mode set to ${asList ? 'List' : 'Tree'}`, 1500);
      log(`View mode changed to ${asList ? 'List' : 'Tree'} for: ${treeViewItem.basePath}`);
    } catch (err) {
      log(`Failed to toggle view mode: ${String(err)}`);
    }
  };

  const toggleEmptyDirectories = async (item?: FSItem) => {
    try {
      log('Toggle empty directories');
      const treeViewItem = item || getSelectedItems(treeView).at(-1);
      if (!treeViewItem) {
        log('No item selected');
        return;
      }

      if (treeViewItem.rootIndex < 0 || treeViewItem.isSmartRoot) {
        log('Not a folder root');
        return;
      }

      await Settings.updatePathConfig(treeViewItem.rootIndex, { showEmptyDirectories: !treeViewItem.showEmptyDirectories });
      vscode.window.setStatusBarMessage(`Empty directories ${!treeViewItem.showEmptyDirectories ? 'hidden' : 'shown'}`, 1500);
      log(`${!treeViewItem.showEmptyDirectories ? 'Hiding' : 'Showing'} empty directories for: ${treeViewItem.basePath}`);
    } catch (err) {
      log(`Failed to toggle empty directory visibility: ${String(err)}`);
    }
  };

  const toggleCommands = {
    viewAsList: () => (Settings.viewAsList = true),
    viewAsTree: () => (Settings.viewAsList = false),
    showEmptyDirectories: () => (Settings.showEmptyDirectories = true),
    hideEmptyDirectories: () => (Settings.showEmptyDirectories = false),
    showItemDetails: () => (Settings.itemDetails = DEFAULT_ITEM_DETAILS),
    hideItemDetails: () => (Settings.itemDetails = ''),
    showHoverPreview: () => Settings.setSettings('hoverPreview', 'all'),
    hideHoverPreview: () => Settings.setSettings('hoverPreview', 'off'),
    groupByTags: () => (Settings.groupByTags = true),
    groupByNone: () => (Settings.groupByTags = false),
    toggleViewMode,
    toggleEmptyDirectories,
  };

  return toggleCommands;
}
