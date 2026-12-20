import { FSItem } from '../FSItem';

import * as fsExtra from 'fs-extra';
import * as path from 'path';

import * as vscode from 'vscode';
import { Commands, isWindows, windowsInvalidName } from '../constants';
import { TreeDataProvider } from '../providers/TreeDataProvider';
import { RecentFiles } from '../RecentFiles';
import { Settings } from '../Settings';
import { Tags } from '../Tags';
import { UndoManager } from '../UndoManager';
import { exists, getSelectedItems, getSeparators, getUniqueDestPath, isPathInside, log, normalizePath } from '../utils';
import { isCodeWorkspaceFile } from '../utils/codeWorkspace';
import { getBulkRenameCommands } from './bulkRename';
import { getUndoCommands } from './undo';

const trash = require('trash').default;

/** The topmost path that does not exist yet, i.e. what creating `target` will add to the disk. */
async function topmostMissing(target: string): Promise<string> {
  let missing = target;
  let parent = path.dirname(missing);
  while (parent !== missing && !(await exists(parent))) {
    missing = parent;
    parent = path.dirname(missing);
  }
  return missing;
}

function getOpenCommands(treeView: vscode.TreeView<FSItem>) {
  let lastOpenedFile: string | null = null;

  const openFile = async (item?: FSItem) => {
    try {
      log('Open file');
      const selectedFiles = getSelectedItems(treeView).filter((i) => i.type === 'file');
      const filesToOpen = selectedFiles.length <= 1 && item ? (item.type === 'file' ? [item] : []) : selectedFiles;

      if (!filesToOpen.length) {
        log('No files to open');
        return;
      }

      const results = await Promise.allSettled(
        filesToOpen.map((fileItem) => {
          const uri = vscode.Uri.file(fileItem.basePath);

          // If same file clicked again, open permanently (preview: false)
          const isSameFile = lastOpenedFile === fileItem.basePath;
          lastOpenedFile = fileItem.basePath;
          RecentFiles.add(fileItem.basePath);

          return vscode.commands.executeCommand('vscode.open', uri, {
            preview: !isSameFile && filesToOpen.length === 1,
            preserveFocus: true,
          });
        }),
      );

      results.forEach((res, idx) => {
        if (res.status === 'rejected') {
          log(`Failed to open: ${filesToOpen[idx].basePath} \n ${res.reason}`);
        }
      });

      item && (await treeView.reveal(item, { select: true, focus: true }));
      log(`Opened file(s): ${filesToOpen.map((f) => f.basePath).join(', ')}`);
    } catch (err) {
      log(`Failed to open file(s): ${String(err)}`);
    }
  };

  const openToTheSide = async (item?: FSItem) => {
    try {
      log('Open file to the side');
      const selectedFiles = getSelectedItems(treeView).filter((i) => i.type === 'file');
      const filesToOpen = selectedFiles.length <= 1 && item ? (item.type === 'file' ? [item] : []) : selectedFiles;

      if (!filesToOpen.length) {
        log('No files to open');
        return;
      }

      // Batch open with Promise.allSettled
      const results = await Promise.allSettled(
        filesToOpen.map((fileItem) => {
          const uri = vscode.Uri.file(fileItem.basePath);
          RecentFiles.add(fileItem.basePath);
          return vscode.commands.executeCommand('vscode.open', uri, {
            viewColumn: vscode.ViewColumn.Beside,
            preview: filesToOpen.length === 1,
            preserveFocus: true,
          });
        }),
      );

      // Handle failures gracefully
      results.forEach((res, idx) => {
        if (res.status === 'rejected') {
          log(`Failed to open: ${filesToOpen[idx].basePath} \n ${res.reason}`);
        }
      });

      item && (await treeView.reveal(item, { select: true, focus: true }));
      log(`Opened file(s) to the side: ${filesToOpen.map((f) => f.basePath).join(', ')}`);
    } catch (err) {
      log(`Failed to open file(s) to the side: ${String(err)}`);
    }
  };

  const openInTerminal = async (item?: FSItem) => {
    try {
      log('Open in terminal');
      const treeViewItem = item || getSelectedItems(treeView).at(-1);
      if (!treeViewItem) {
        log('No item selected');
        return;
      }

      const targetPath = treeViewItem.type === 'file' ? path.dirname(treeViewItem.basePath) : treeViewItem.basePath;
      const term = vscode.window.createTerminal({ cwd: targetPath });
      term.show();
      log(`Opened terminal at: ${targetPath}`);
    } catch (err) {
      log(`Failed to open terminal: - ${String(err)}`);
    }
  };

  const openFolderInNewWindow = async (item?: FSItem) => {
    try {
      log('Open folder in new window');
      const treeViewItem = item || getSelectedItems(treeView).at(-1);
      if (!treeViewItem) {
        log('No item selected');
        return;
      }

      let targetUri: vscode.Uri;

      if (treeViewItem.type === 'file') {
        if (isCodeWorkspaceFile(treeViewItem.basePath)) {
          // Open the workspace file itself
          targetUri = vscode.Uri.file(treeViewItem.basePath);
        } else {
          // For normal files, open their parent folder
          targetUri = vscode.Uri.file(path.dirname(treeViewItem.basePath));
        }
      } else {
        // For folders, open the folder directly
        targetUri = vscode.Uri.file(treeViewItem.basePath);
      }

      // Always force a new window, even if already open
      await vscode.commands.executeCommand('vscode.openFolder', targetUri, {
        forceNewWindow: true,
      });
      log(`Opened folder in new window: ${targetUri.fsPath}`);
    } catch (err) {
      log(`Failed to open folder in new window: ${String(err)}`);
    }
  };

  // The tree shows the folder's contents without a root row, so this is run from the view title
  const openRootInNewWindow = async () => {
    const root = Settings.parsedPaths[0];
    if (!root) return;
    await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(root.basePath), { forceNewWindow: true });
    log(`Opened folder in new window: ${root.basePath}`);
  };

  /** A folder or workspace file opens itself. Any other file opens its containing folder. */
  const openWorkspaceInCurrentWindow = async (item?: FSItem) => {
    const treeViewItem = item || getSelectedItems(treeView).at(-1);
    if (!treeViewItem || (treeViewItem.type !== 'folder' && treeViewItem.type !== 'file')) {
      log('Cannot open in current window: no file or folder selected');
      return;
    }
    const target = treeViewItem.type === 'file' && !isCodeWorkspaceFile(treeViewItem.basePath) ? path.dirname(treeViewItem.basePath) : treeViewItem.basePath;

    try {
      await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(target), {
        forceReuseWindow: true,
      });
      log(`Opened in current window: ${target}`);
    } catch (err) {
      log(`Failed to open in current window: ${String(err)}`);
      vscode.window.showErrorMessage(`Secondary Explorer: could not open "${target}". ${String(err)}`);
    }
  };

  return {
    [Commands.OpenFile]: openFile,
    [Commands.OpenToTheSide]: openToTheSide,
    [Commands.OpenInTerminal]: openInTerminal,
    [Commands.OpenFolderInNewWindow]: openFolderInNewWindow,
    [Commands.OpenRootInNewWindow]: openRootInNewWindow,
    [Commands.OpenWorkspaceInCurrentWindow]: openWorkspaceInCurrentWindow,
  };
}

function getCreateCommands(treeView: vscode.TreeView<FSItem>, provider: TreeDataProvider, undoManager: UndoManager) {
  const createFile = async (item?: FSItem) => {
    try {
      log('Create file');
      const selectedItem = item || getSelectedItems(treeView).at(-1);

      const pathObj = provider.explorerPaths[0];
      const isSingleRoot = provider.hasSingleRoot && !!pathObj;

      if (selectedItem?.isSmartRoot || selectedItem?.isMessage) {
        log('Cannot create a file in a smart folder');
        return;
      }

      if (!selectedItem && !isSingleRoot) {
        log('No item selected');
        return;
      }

      const treeViewItem = !selectedItem && isSingleRoot ? new FSItem({ ...pathObj, isRoot: true }) : selectedItem;

      if (!treeViewItem) {
        log('No item selected');
        return;
      }

      const basePath = treeViewItem.type === 'folder' ? treeViewItem.basePath : path.dirname(treeViewItem.basePath);

      const value = await vscode.window.showInputBox({
        title: `Create file in "${path.basename(basePath)}" Folder`,
        placeHolder: 'Enter file name or path (e.g. foo, bar/foo.md)',
        validateInput: async (raw: string) => {
          const input = raw.trim();
          if (!input) return 'Name is required';
          if (path.isAbsolute(input)) return 'Provide a relative path, not absolute';
          const target = path.resolve(basePath, normalizePath(input));
          if (!isPathInside(basePath, target)) return 'Path must stay inside the selected folder';
          if (await exists(target)) return 'File already exists';
          return undefined;
        },
      });
      if (!value) {
        log('Cancelled');
        return;
      }

      const rel = normalizePath(value);
      const target = path.resolve(basePath, rel);

      const createdRoot = await topmostMissing(target);
      await fsExtra.ensureDir(path.dirname(target)); // ensure parent folders
      await fsExtra.ensureFile(target); // always create file
      undoManager.push({ type: 'create', kind: 'file', path: target, createdRoot });
      const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(target));
      await vscode.window.showTextDocument(doc);
      log(`Created new file: ${target}`);
    } catch (err) {
      log(`Failed to create file: ${String(err)}`);
    }
  };

  const createFolder = async (item?: FSItem) => {
    try {
      log('Create folder');
      const selectedItem = item || getSelectedItems(treeView).at(-1);

      const pathObj = provider.explorerPaths[0];
      const isSingleRoot = provider.hasSingleRoot && !!pathObj;

      if (selectedItem?.isSmartRoot || selectedItem?.isMessage) {
        log('Cannot create a folder in a smart folder');
        return;
      }

      if (!selectedItem && !isSingleRoot) {
        log('No item selected');
        return;
      }

      const treeViewItem = !selectedItem && isSingleRoot ? new FSItem({ ...pathObj, isRoot: true }) : selectedItem;

      if (!treeViewItem) {
        log('No item selected');
        return;
      }

      const basePath = treeViewItem.type === 'folder' ? treeViewItem.basePath : path.dirname(treeViewItem.basePath);

      const value = await vscode.window.showInputBox({
        title: `Create folder in "${path.basename(basePath)}" folder`,
        placeHolder: 'Enter folder name or path (e.g. foo, bar/foo.md)',
        validateInput: async (raw: string) => {
          const input = raw.trim();
          if (!input) return 'Name is required';
          if (path.isAbsolute(input)) return 'Provide a relative path, not absolute';
          const target = path.resolve(basePath, normalizePath(input));
          if (!isPathInside(basePath, target)) return 'Path must stay inside the selected folder';
          if (await exists(target)) return 'Folder already exists';
          return undefined;
        },
      });
      if (!value) {
        log('Cancelled');
        return;
      }

      const rel = normalizePath(value);
      const target = path.resolve(basePath, rel);

      const createdRoot = await topmostMissing(target);
      await fsExtra.ensureDir(target); // always create folder
      undoManager.push({ type: 'create', kind: 'folder', path: target, createdRoot });
      log(`Created new folder: ${target}`);
    } catch (err) {
      log(`Failed to create folder: ${String(err)}`);
    }
  };

  return {
    [Commands.CreateFile]: createFile,
    [Commands.CreateFolder]: createFolder,
  };
}

function getClipboardCommands(treeView: vscode.TreeView<FSItem>, provider: TreeDataProvider, undoManager: UndoManager) {
  let clipboard: { type: 'cut' | 'copy'; items: FSItem[] } | null = null; // Clipboard state for cut/copy/paste

  const cutEntry = async (item?: FSItem) => {
    try {
      log('Cut');
      const selectedItems = getSelectedItems(treeView);
      let items = selectedItems.length <= 1 && item ? [item] : selectedItems;

      const hasRootOrTagCut = items.some((i) => i.isRoot || i.isTag);
      items = items.filter((i) => !i.isRoot && !i.isTag);
      if (!items.length) {
        if (hasRootOrTagCut) {
          await vscode.window.showWarningMessage('Root paths defined in your settings cannot be cut.');
          log('Cannot cut: selected item is a root path or tag.');
        } else {
          log('No items to cut');
        }
        return;
      }

      clipboard = { type: 'cut', items };
      vscode.window.setStatusBarMessage(`Cut!`, 1500);
      log(`Cut items: ${clipboard.items.map((i) => i.basePath).join(', ')}`);
    } catch (err) {
      log(`Failed to cut items: ${String(err)}`);
    }
  };

  const copyEntry = async (item?: FSItem) => {
    try {
      log('Copy');
      const selectedItems = getSelectedItems(treeView);
      const copied = (selectedItems.length <= 1 && item ? [item] : selectedItems).filter((i) => !i.isSmartRoot && !i.isMessage);
      if (!copied.length) {
        log('No items to copy');
        return;
      }
      clipboard = { type: 'copy', items: copied };
      vscode.window.setStatusBarMessage(`Copied!`, 1500);
      log(`Copied items: ${clipboard.items.map((i) => i.basePath).join(', ')}`);
    } catch (err) {
      log(`Failed to copy items: ${String(err)}`);
    }
  };

  const copyPath = async (item?: FSItem) => {
    try {
      log('Copy path');
      const treeViewItem = item || getSelectedItems(treeView).at(-1);
      if (!treeViewItem) {
        log('No item selected');
        return;
      }
      const { copyPathSeparator } = getSeparators();
      await vscode.env.clipboard.writeText(treeViewItem.basePath.replace(/[\/\\]/g, copyPathSeparator));
      vscode.window.setStatusBarMessage('Path copied to clipboard', 1500);
      log(`Copied path to clipboard: ${treeViewItem.basePath}`);
    } catch (err) {
      log(`Failed to copy path to clipboard: ${String(err)}`);
    }
  };

  const copyRelativePath = async (item?: FSItem) => {
    try {
      log('Copy relative path');
      const treeViewItem = item || getSelectedItems(treeView).at(-1);
      if (!treeViewItem) {
        log('No item selected');
        return;
      }

      const { copyRelativePathSeparator } = getSeparators();

      const nearestRootPath =
        provider.explorerPaths.find((p) =>
          normalizePath(treeViewItem.basePath).toLowerCase().startsWith(normalizePath(p.basePath).toLowerCase()),
        )?.basePath || treeViewItem.basePath;

      const relativePath = path.relative(nearestRootPath, treeViewItem.basePath) || path.basename(nearestRootPath);
      const isPlainRoot = ['root', 'rootFile', 'rootFile.workspace', 'filteredRoot', 'worktreeRoot'].includes(
        (treeViewItem.contextValue ?? '').replace(/\.action$/, ''),
      );
      const copyText = isPlainRoot ? relativePath : `${path.basename(nearestRootPath)}/${relativePath}`;

      await vscode.env.clipboard.writeText(copyText.replace(/[\/\\]/g, copyRelativePathSeparator));
      vscode.window.setStatusBarMessage('Relative path copied to clipboard', 1500);
      log(`Copied relative path to clipboard: ${copyText}`);
    } catch (err) {
      log(`Failed to copy relative path to clipboard: ${String(err)}`);
    }
  };

  const copyToWorkspaceRoot = async (item?: FSItem) => {
    try {
      log('Copy to workspace root');
      const treeViewItem = item || getSelectedItems(treeView).at(-1);
      if (!treeViewItem) {
        log('No item selected');
        return;
      }

      // Ensure there is an active workspace
      const workspaceFolders = vscode.workspace.workspaceFolders;
      if (!workspaceFolders || workspaceFolders.length === 0) {
        vscode.window.showWarningMessage('No active workspace folder found.');
        return;
      }

      // Use the first workspace folder as the root
      const rootPath = workspaceFolders[0].uri.fsPath;

      const sourcePath = treeViewItem.basePath;
      const baseName = path.basename(sourcePath);
      const destPath = await getUniqueDestPath(rootPath, baseName);

      if (treeViewItem.type === 'folder') {
        await fsExtra.copy(sourcePath, destPath);
      } else {
        await fsExtra.copyFile(sourcePath, destPath);
      }
      undoManager.push({ type: 'copy', items: [{ from: sourcePath, to: destPath }] });
      vscode.window.setStatusBarMessage(`Copied "${baseName}" to workspace root`, 2000);
      log(`Copied ${baseName} to workspace root`);
    } catch (err) {
      log(`Failed to copy to workspace root: ${String(err)}`);
    }
  };

  const pasteEntry = async (item?: FSItem) => {
    try {
      log('Paste');
      if (!clipboard || clipboard.items.length === 0) {
        log('Clipboard is empty');
        vscode.window.setStatusBarMessage('Clipboard is empty', 1500);
        return;
      }

      const treeViewItem = item || getSelectedItems(treeView).at(0);
      if (!treeViewItem || treeViewItem.isMessage || treeViewItem.isSmartRoot) {
        log('No valid destination selected');
        return;
      }
      const destPath = treeViewItem.type === 'file' ? path.dirname(treeViewItem.basePath) : treeViewItem.basePath;

      const itemsToCopy = clipboard?.items ?? [];

      // Sanity check - ensure all items exist before proceeding
      if (!itemsToCopy.length) {
        log('Nothing to paste');
        return;
      }

      const hasFolder = itemsToCopy.some((i) => i.type === 'folder');
      const showProgress = itemsToCopy.length > 1 || hasFolder;
      const clipboardType = clipboard?.type;
      const pastedItems: Array<{ from: string; to: string }> = [];

      const doPaste = async (progress?: vscode.Progress<unknown>, cancelToken?: vscode.CancellationToken) => {
        for (const [idx, item] of itemsToCopy.entries()) {
          if (cancelToken?.isCancellationRequested) {
            log('Paste operation cancelled.');
            vscode.window.showInformationMessage('Paste operation cancelled.');
            break;
          }

          const baseName = path.basename(item.basePath);
          const newPath = await getUniqueDestPath(destPath, baseName);

          try {
            if (clipboard?.type === 'copy') {
              await fsExtra.copy(item.basePath, newPath);
            } else {
              await fsExtra.move(item.basePath, newPath, { overwrite: false });
            }
            pastedItems.push({ from: item.basePath, to: newPath });
          } catch {}

          if (showProgress && progress) {
            progress.report({
              increment: Math.floor(((idx + 1) / itemsToCopy.length) * 100),
              message: `${idx + 1}/${itemsToCopy.length} processed`,
            });
          }
        }
      };

      if (showProgress) {
        await vscode.window.withProgress(
          {
            location: vscode.ProgressLocation.Notification,
            title: clipboard && clipboard.type === 'copy' ? 'Copying' : 'Pasting',
            cancellable: true,
          },
          async (progress, cancelToken) => {
            await doPaste(progress, cancelToken);
          },
        );
      } else {
        await doPaste();
      }
      if (pastedItems.length > 0) {
        if (clipboardType === 'copy') {
          undoManager.push({ type: 'copy', items: pastedItems });
        } else {
          undoManager.push({ type: 'move', items: pastedItems });
          for (const { from, to } of pastedItems) await Tags.remapPath(from, to);
        }
      }
      log(`Pasted items into: ${destPath}`);
    } catch (err) {
      log(`Paste failed: ${String(err)}`);
    }
  };

  const moveToWorkspaceRoot = async (item?: FSItem) => {
    try {
      log('Move to workspace root');
      const treeViewItem = item || getSelectedItems(treeView).at(-1);
      if (!treeViewItem) {
        log('No item selected');
        return;
      }

      // Ensure there is an active workspace
      const workspaceFolders = vscode.workspace.workspaceFolders;
      if (!workspaceFolders || workspaceFolders.length === 0) {
        vscode.window.showWarningMessage('No active workspace folder found.');
        return;
      }

      // Use the first workspace folder as the root
      const rootPath = workspaceFolders[0].uri.fsPath;

      const sourcePath = treeViewItem.basePath;
      const baseName = path.basename(sourcePath);
      const destPath = await getUniqueDestPath(rootPath, baseName);

      await fsExtra.move(sourcePath, destPath, { overwrite: false });
      undoManager.push({ type: 'move', items: [{ from: sourcePath, to: destPath }] });
      await Tags.remapPath(sourcePath, destPath);
      vscode.window.setStatusBarMessage(`Moved "${baseName}" to workspace root`, 2000);
      log(`Moved ${baseName} to workspace root`);
    } catch (err) {
      log(`Failed to move to workspace root: ${String(err)}`);
    }
  };

  return {
    [Commands.CutEntry]: cutEntry,
    [Commands.CopyEntry]: copyEntry,
    [Commands.CopyPath]: copyPath,
    [Commands.CopyRelativePath]: copyRelativePath,
    [Commands.CopyToWorkspaceRoot]: copyToWorkspaceRoot,
    [Commands.PasteEntry]: pasteEntry,
    [Commands.MoveToWorkspaceRoot]: moveToWorkspaceRoot,
  };
}

function getEditCommands(treeView: vscode.TreeView<FSItem>, undoManager: UndoManager, bulkRenameEntry: () => Promise<void>) {
  const renameEntry = async (item?: FSItem) => {
    try {
      log('Rename');
      if (getSelectedItems(treeView).length > 1) {
        await bulkRenameEntry();
        return;
      }
      const treeViewItem = item || getSelectedItems(treeView).at(-1);
      if (!treeViewItem) {
        log('Cannot rename: no valid item selected');
        return;
      }
      if (treeViewItem.isRoot || treeViewItem.isTag) {
        await vscode.window.showWarningMessage('Root paths defined in your settings cannot be renamed.');
        log('Cannot rename: selected item is a root path or tag.');
        return;
      }

      const oldPath = treeViewItem.basePath;
      const parentDir = path.dirname(oldPath);
      const labelStr = treeViewItem.realName;

      const value = await vscode.window.showInputBox({
        title: `Rename "${labelStr}"`,
        value: labelStr,
        validateInput: async (input) => {
          const name = input.trim();
          if (!name) return 'Name is required';
          if (isWindows && windowsInvalidName.test(name)) return 'Invalid characters in name';

          const newPath = path.resolve(parentDir, normalizePath(name));
          if (newPath === oldPath) return undefined;
          if (!isPathInside(parentDir, newPath)) return 'Name must stay inside the current folder';
          if (await exists(newPath)) return 'Target already exists';
          return undefined;
        },
      });
      if (!value) {
        log('Cancelled');
        return;
      }

      const rel = normalizePath(value.trim());
      const newPath = path.resolve(parentDir, rel);

      const isFolder = treeViewItem.type === 'folder';
      const isFile = treeViewItem.type === 'file';

      if (isFolder) {
        // Check if nested rename (contains path separators)
        const isNested = rel.includes(getSeparators().copyPathSeparator || path.sep) || rel.includes(path.sep);

        if (!isNested) {
          // Simple folder rename
          await fsExtra.move(oldPath, newPath, { overwrite: false });
        } else {
          // Nested folder rename
          const contents = await fsExtra.readdir(oldPath);
          if (contents.length > 0) {
            log('Cannot rename: folder is not empty');
            return;
          }
          // Folder empty → allow nested rename
          await fsExtra.ensureDir(newPath);
          await fsExtra.remove(oldPath);
        }
      } else if (isFile) {
        // Always rename into a file
        await fsExtra.ensureDir(path.dirname(newPath));
        await fsExtra.move(oldPath, newPath, { overwrite: false });

        // If active editor is showing the file, reopen
        const activeEditor = vscode.window.activeTextEditor;
        if (activeEditor && activeEditor.document.uri.fsPath === oldPath) {
          const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(newPath));
          await vscode.window.showTextDocument(doc);
        }
      }
      undoManager.push({ type: 'rename', oldPath, newPath });
      await Tags.remapPath(oldPath, newPath);
      log(`Renamed ${oldPath} → ${newPath}`);
    } catch (err) {
      log(`Rename failed: ${String(err)}`);
    }
  };

  const deleteEntry = async (item?: FSItem) => {
    try {
      log('Delete');
      const selectedItems = getSelectedItems(treeView);
      let itemsToDelete = selectedItems.length <= 1 && item ? [item] : selectedItems;

      const hasRootOrTagDelete = itemsToDelete.some((i) => i.isRoot || i.isTag);
      itemsToDelete = itemsToDelete.filter((i) => !i.isRoot && !i.isTag);
      if (itemsToDelete.length === 0) {
        if (hasRootOrTagDelete) {
          await vscode.window.showWarningMessage('Root paths defined in your settings cannot be deleted.');
          log('Cannot delete: selected item is a root path or tag.');
        } else {
          log('No items to delete');
        }
        return;
      }

      const names = itemsToDelete.map((s) => s.realName);

      let confirm: 'Delete (Move to Recycle Bin)' | 'Delete Permanently' | undefined = undefined;
      let deleteBehavior = Settings.deleteBehavior;
      if (Settings.deleteBehavior === 'alwaysAsk') {
        confirm = await vscode.window.showWarningMessage(
          `Delete the following ${itemsToDelete.length > 1 ? 'items' : 'item'}?\n${names.join('\n')}`,
          { modal: true },
          'Delete (Move to Recycle Bin)',
          'Delete Permanently',
        );

        if (!confirm) {
          log('Cancelled');
          return;
        }
        deleteBehavior = confirm === 'Delete (Move to Recycle Bin)' ? 'recycleBin' : 'permanent';
      }

      if (Settings.deleteBehavior !== 'alwaysAsk' && Settings.confirmDelete) {
        // explorer.confirmDelete is true — ask for confirmation but keep the configured deleteBehavior
        const confirmed = await vscode.window.showWarningMessage(
          `Are you sure you want to delete the following ${itemsToDelete.length > 1 ? 'items' : 'item'}?\n${names.join('\n')}`,
          { modal: true },
          'Delete',
        );

        if (!confirmed) {
          log('Cancelled');
          return;
        }
      }

      const hasFolder = itemsToDelete.some((i) => i.type === 'folder');
      const showProgress = itemsToDelete.length > 1 || hasFolder;

      const doDelete = async (progress?: vscode.Progress<unknown>, cancelToken?: vscode.CancellationToken) => {
        for (const [idx, s] of itemsToDelete.entries()) {
          if (cancelToken?.isCancellationRequested) {
            log('Delete operation cancelled.');
            vscode.window.showInformationMessage('Delete operation cancelled.');
            break;
          }

          try {
            if (deleteBehavior === 'permanent') {
              await fsExtra.remove(s.basePath);
            } else {
              await trash([s.basePath]);
            }
          } catch {}

          if (showProgress && progress) {
            progress.report({
              increment: Math.floor((100 * (idx + 1)) / itemsToDelete.length),
              message: `${idx + 1}/${itemsToDelete.length} deleted`,
            });
          }
        }
      };

      if (showProgress) {
        await vscode.window.withProgress(
          {
            location: vscode.ProgressLocation.Notification,
            title: deleteBehavior === 'permanent' ? 'Deleting Permanently' : 'Deleting',
            cancellable: true,
          },
          async (progress, cancelToken) => {
            await doDelete(progress, cancelToken);
          },
        );
      } else {
        await doDelete();
      }

      if (deleteBehavior === 'permanent') {
        log(`Permanently deleted items: ${itemsToDelete.map((i) => i.basePath).join(', ')}`);
      } else {
        log(`Soft-deleted items (moved to trash): ${itemsToDelete.map((i) => i.basePath).join(', ')}`);
      }
    } catch (err) {
      log(`Failed to delete item(s): ${String(err)}`);
    }
  };

  return { [Commands.RenameEntry]: renameEntry, [Commands.DeleteEntry]: deleteEntry };
}

export function getCrudCommands(treeView: vscode.TreeView<FSItem>, provider: TreeDataProvider, undoManager: UndoManager) {
  const openCommands = getOpenCommands(treeView);
  const createCommands = getCreateCommands(treeView, provider, undoManager);
  const clipboardCommands = getClipboardCommands(treeView, provider, undoManager);
  const bulkRenameCommands = getBulkRenameCommands(treeView, undoManager);
  const editCommands = getEditCommands(treeView, undoManager, bulkRenameCommands[Commands.BulkRenameEntry]);
  const undoCommands = getUndoCommands(undoManager);

  const crudCommands = {
    ...openCommands,
    ...createCommands,
    ...clipboardCommands,
    ...editCommands,
    ...bulkRenameCommands,
    ...undoCommands,
  };

  return crudCommands;
}
