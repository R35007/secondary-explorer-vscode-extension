import fsx from 'fs-extra';
import * as path from 'path';
import * as vscode from 'vscode';
import { Commands } from '../constants';
import type { FSItem } from '../FSItem';
import { isPathNode, type SavedWorkspacePath } from '../providers/SavedWorkspacesProvider';
import { SavedWorkspaces } from '../SavedWorkspaces';
import { entryKey, entryName, entryPath, isRecord, isSmartEntry, resolveEntryPath } from '../savedWorkspacePaths';
import { Settings } from '../Settings';
import { log, pathKey, resolveVariables, safePromise, showLog } from '../utils';
import { appendPaths, matchesCurrent, SavedWorkspace, validateWorkspaceName, withEntryName, withEntryPath } from '../utils/savedWorkspaces';
import { loadWorkspaceFiles } from '../utils/workspaceDiscovery';
import { toPathEntry } from '../utils/worktree';

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;

async function pickWorkspace(placeHolder: string, given?: SavedWorkspace, excludeId?: string): Promise<SavedWorkspace | undefined> {
  if (given?.id) return SavedWorkspaces.get(given.id);
  const items = SavedWorkspaces.list()
    .filter((workspace) => workspace.id !== excludeId)
    .map((workspace) => ({ label: workspace.name, description: `${workspace.paths.length} paths`, workspace }));
  if (!items.length) {
    vscode.window.showInformationMessage(
      excludeId ? 'No other saved workspaces to choose from.' : 'No saved workspaces yet. Use "Save Current as Workspace" first.',
    );
    return undefined;
  }
  return (await vscode.window.showQuickPick(items, { placeHolder }))?.workspace;
}

async function askName(title: string, value?: string, ignoreId?: string): Promise<string | undefined> {
  const name = await vscode.window.showInputBox({
    title,
    prompt: 'Name for this set of paths, tags and view settings.',
    value,
    validateInput: (input) => validateWorkspaceName(SavedWorkspaces.list(), input, ignoreId),
  });
  return name?.trim() || undefined;
}

export function getWorkspaceCommands() {
  const saveWorkspace = async () => {
    const name = await askName('Save Current as Workspace');
    if (!name) return;
    const saved = await SavedWorkspaces.saveNew(name);
    if (saved) vscode.window.showInformationMessage(`Saved workspace "${saved.name}".`);
  };

  /** Resolves unsaved changes first. Returns false when the user cancels or saving fails. */
  const confirmLeavingCurrent = async (replacedBy: string): Promise<boolean> => {
    const current = SavedWorkspaces.capture();
    if (SavedWorkspaces.isEmptyState(current) || SavedWorkspaces.list().some((w) => matchesCurrent(w, current))) return true;

    const active = SavedWorkspaces.activeId ? SavedWorkspaces.get(SavedWorkspaces.activeId) : undefined;
    const saveToActive = active ? `Save to "${active.name}"` : undefined;
    const choice = await vscode.window.showWarningMessage(
      active ? `The current paths differ from the saved workspace "${active.name}".` : 'The current paths are not saved as a workspace.',
      {
        modal: true,
        detail: `${replacedBy} replaces the current paths, tags and view settings.`,
      },
      ...(saveToActive ? [saveToActive] : []),
      'Save as New…',
      'Discard',
    );
    if (!choice) return false;
    if (choice === 'Discard') return true;
    if (active && choice === saveToActive) return SavedWorkspaces.overwrite(active.id);

    const name = await askName('Save Current as New Workspace');
    return !!name && !!(await SavedWorkspaces.saveNew(name));
  };

  /** Overwrites a saved workspace (the clicked one, else the active one, else a picked one) with the current state. */
  const updateSavedWorkspace = async (given?: SavedWorkspace) => {
    const target =
      given?.id || !SavedWorkspaces.activeId ? await pickWorkspace('Select a saved workspace to update', given) : SavedWorkspaces.get(SavedWorkspaces.activeId);
    if (!target) return;
    if (await SavedWorkspaces.overwrite(target.id)) vscode.window.showInformationMessage(`Updated workspace "${target.name}" with the current state.`);
  };

  const loadSavedWorkspace = async (given?: SavedWorkspace) => {
    const workspace = await pickWorkspace('Select a saved workspace to load', given);
    if (!workspace) return;
    if (SavedWorkspaces.activeId === workspace.id && matchesCurrent(workspace, SavedWorkspaces.capture())) return;
    if (!(await confirmLeavingCurrent(`Loading "${workspace.name}"`))) return;
    await SavedWorkspaces.apply(workspace.id);
  };

  /** Replaces the explorer with a new unsaved workspace that holds only the given file or folder. */
  const openInSecondaryExplorer = async (arg?: vscode.Uri | FSItem) => {
    try {
      log('Open in Secondary Explorer');
      const fsPath = arg && 'scheme' in arg ? arg.fsPath : arg?.basePath;
      if (!fsPath) {
        log('No file or folder selected');
        return;
      }
      const uri = vscode.Uri.file(fsPath);
      if (!(await confirmLeavingCurrent('Opening this path'))) return;

      const target = await Settings.resolveWriteTarget('paths');
      if (target === undefined) {
        log('Cancelled');
        return;
      }

      const isFile = (await fsx.stat(uri.fsPath)).isFile();
      const folder = Settings.addFoldersOnly && isFile ? path.dirname(uri.fsPath) : uri.fsPath;
      const resolved = resolveVariables(folder, target === vscode.ConfigurationTarget.Workspace, Settings.useAbsolutePath);
      if (!resolved) {
        log('No valid path to open');
        return;
      }
      const entry = await toPathEntry(folder, resolved);

      if (await SavedWorkspaces.startUntitled(entry, target)) log(`Opened untitled workspace with: ${resolved}`);
    } catch (err) {
      log(`Failed to open in Secondary Explorer: ${String(err)}`);
      vscode.window.showErrorMessage(`Secondary Explorer: could not open the path. ${String(err)}`);
    }
  };

  /** Browses for a folder, then opens it like "Open in Secondary Explorer". */
  const openFolder = async () => {
    const picked = await vscode.window.showOpenDialog({
      canSelectFolders: true,
      canSelectFiles: false,
      canSelectMany: false,
      openLabel: 'Open Folder',
      defaultUri: vscode.workspace.workspaceFolders?.[0]?.uri ?? vscode.Uri.file(process.env.HOME || process.env.USERPROFILE || ''),
    });
    if (!picked?.[0]) {
      log('Cancelled');
      return;
    }
    await openInSecondaryExplorer(picked[0]);
  };

  const renameSavedWorkspace = async (given?: SavedWorkspace) => {
    const workspace = await pickWorkspace('Select a saved workspace to rename', given);
    if (!workspace) return;
    const name = await askName('Rename Saved Workspace', workspace.name, workspace.id);
    if (name && name !== workspace.name) await SavedWorkspaces.rename(workspace.id, name);
  };

  const deleteSavedWorkspace = async (given?: SavedWorkspace) => {
    const workspace = await pickWorkspace('Select a saved workspace to delete', given);
    if (!workspace) return;
    if (!SavedWorkspaces.canWrite()) return;
    await SavedWorkspaces.remove(workspace.id);
  };

  const openSavedWorkspace = async (given: SavedWorkspace | undefined, newWindow: boolean) => {
    const workspace = await pickWorkspace('Select a saved workspace to open', given);
    if (!workspace) return;
    try {
      const options = { forceNewWindow: newWindow, forceReuseWindow: !newWindow };
      if (workspace.source) {
        if (!(await fsx.pathExists(workspace.source.path))) throw new Error(`Workspace file not found: ${workspace.source.path}`);
        await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(workspace.source.path), options);
        return;
      }

      const folders = new Map<string, { folderUri: vscode.Uri }>();
      for (const entry of workspace.paths) {
        if (isSmartEntry(entry)) {
          log(`Open workspace "${workspace.name}": skipping a smart folder; it can only be loaded in Secondary Explorer.`);
          continue;
        }
        const raw = entryPath(entry);
        if (raw && /\$\{\s*workspaceFolder(?:s\[\d+\]|Basename|Name)?\s*(?::[^}]*)?\}/.test(raw)) {
          log(`Open workspace "${workspace.name}": skipping workspace-dependent path: ${raw}`);
          continue;
        }
        const resolved = resolveEntryPath(entry);
        if (!resolved) {
          log(`Open workspace "${workspace.name}": cannot resolve saved path: ${JSON.stringify(entry)}`);
          continue;
        }
        const [stat, error] = await safePromise(fsx.stat(resolved));
        if (error) {
          log(`Open workspace "${workspace.name}": skipping unavailable path "${resolved}": ${error.message}`);
          continue;
        }
        if (!stat.isDirectory()) {
          log(`Open workspace "${workspace.name}": skipping non-folder path: ${resolved}`);
          continue;
        }
        folders.set(pathKey(resolved), { folderUri: vscode.Uri.file(resolved) });
      }

      if (!folders.size) {
        vscode.window.showWarningMessage(
          'This saved workspace has no available local folders to open. See the SecondaryExplorer output channel for skipped paths.',
        );
        return;
      }

      // VS Code groups folder openables into one untitled workspace instead of opening a window for each.
      await vscode.commands.executeCommand('_files.windowOpen', [...folders.values()], options);
    } catch (err) {
      log(`Failed to open workspace "${workspace.name}": ${String(err)}`);
      vscode.window.showErrorMessage(`Secondary Explorer: could not open "${workspace.name}". ${String(err)}`);
    }
  };

  const openSavedWorkspaceInCurrentWindow = (workspace?: SavedWorkspace) => openSavedWorkspace(workspace, false);
  const openSavedWorkspaceInNewWindow = (workspace?: SavedWorkspace) => openSavedWorkspace(workspace, true);

  const editSavedWorkspaces = async () => {
    const file = await SavedWorkspaces.ensureFile();
    await vscode.window.showTextDocument(vscode.Uri.file(file));
  };

  const offerDetails = async (message: string, level: 'info' | 'warn') => {
    const show = level === 'warn' ? vscode.window.showWarningMessage : vscode.window.showInformationMessage;
    if ((await show(message, 'Show Details')) === 'Show Details') showLog();
  };

  /** Adds the folders of a saved workspace to the paths shown in the Secondary Explorer. */
  const importWorkspaceFolders = async () => {
    if (!SavedWorkspaces.list().length) {
      const choice = await vscode.window.showInformationMessage(
        'No saved workspaces yet. Save one or import .code-workspace files first.',
        'Import Workspace Files…',
      );
      if (choice) await vscode.commands.executeCommand(Commands.ImportWorkspaceFiles);
      return;
    }

    const workspace = await pickWorkspace('Select a workspace to import its files and folders', undefined, SavedWorkspaces.activeId);
    if (!workspace) return;

    const kept: unknown[] = [];
    const missing: string[] = [];
    const unresolved: string[] = [];
    await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: `Importing "${workspace.name}"`, cancellable: false },
      () =>
        Promise.all(
          workspace.paths.map(async (entry) => {
            if (isSmartEntry(entry)) return void kept.push(entry);
            const resolved = resolveEntryPath(entry);
            if (!resolved) return void unresolved.push(typeof entry === 'string' ? entry : JSON.stringify(entry));
            if (await fsx.pathExists(resolved)) kept.push(entry);
            else missing.push(resolved);
          }),
        ),
    );
    // Promise.all finishes out of order, so restore the saved order
    kept.sort((a, b) => workspace.paths.indexOf(a) - workspace.paths.indexOf(b));

    const skipped = missing.length + unresolved.length;
    missing.forEach((p) => log(`Import "${workspace.name}": path not found: ${p}`));
    unresolved.forEach((p) => log(`Import "${workspace.name}": cannot resolve ${p} in this window.`));

    if (!kept.length) {
      await offerDetails(`Nothing to import from "${workspace.name}".${skipped ? ` ${skipped} missing or unresolved.` : ''}`, 'warn');
      return;
    }

    const choices = kept.map((entry) => {
      const resolved = resolveEntryPath(entry);
      const name = isRecord(entry) && typeof entry.name === 'string' ? entry.name : undefined;
      return isSmartEntry(entry)
        ? { label: `$(search) ${name ?? 'Smart folder'}`, description: 'Smart folder', entry, picked: true }
        : {
            label: name ?? (path.basename(resolved ?? '') || resolved || ''),
            description: resolved,
            entry,
            picked: true,
          };
    });
    const selection = await vscode.window.showQuickPick(choices, {
      canPickMany: true,
      title: `Import from "${workspace.name}"`,
      placeHolder: 'Select the files and folders to import',
    });
    if (!selection) return;
    if (!selection.length) {
      vscode.window.showInformationMessage('Nothing selected to import.');
      return;
    }

    const { next, added, duplicates } = appendPaths(
      Settings.paths,
      selection.map((item) => item.entry),
      entryKey,
    );
    if (added && !(await Settings.setSettings('paths', next))) return;

    const parts = [
      added ? `Imported ${count(added, 'path')} from "${workspace.name}".` : `Nothing new to import from "${workspace.name}".`,
      duplicates ? `${duplicates} already in the Explorer.` : '',
      skipped ? `${skipped} missing or unresolved.` : '',
    ].filter(Boolean);
    if (skipped) await offerDetails(parts.join(' '), 'warn');
    else vscode.window.showInformationMessage(parts.join(' '));
  };

  /** Adds the picked `.code-workspace` files to the saved workspaces. */
  const importWorkspaceFiles = async () => {
    const picked = await vscode.window.showOpenDialog({
      canSelectFiles: true,
      canSelectFolders: false,
      canSelectMany: true,
      filters: { 'VS Code Workspace': ['code-workspace'] },
      openLabel: 'Import',
      title: 'Import Workspace Files',
    });
    if (!picked?.length) return;

    let outcome = undefined as Awaited<ReturnType<typeof SavedWorkspaces.importParsed>>;
    let cancelled = false as boolean;

    await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: 'Importing workspace files', cancellable: true },
      async (_progress, token) => {
        const controller = new AbortController();
        token.onCancellationRequested(() => controller.abort());

        const files = new Map<string, string>();
        picked.forEach((uri) => files.set(pathKey(uri.fsPath), uri.fsPath));

        const parsed = await loadWorkspaceFiles([...files.values()], controller.signal);
        cancelled = controller.signal.aborted;
        if (!cancelled) outcome = await SavedWorkspaces.importParsed(parsed);
      },
    );

    if (cancelled || !outcome) return;
    const { failed, added, updated, unchanged } = outcome;
    failed.forEach((f) => log(`Import workspace files: ${f.file}: ${f.error}`));

    const message = `Imported ${added}, updated ${updated}, unchanged ${unchanged}${failed.length ? `, failed ${failed.length}` : ''}.`;
    await offerDetails(message, failed.length ? 'warn' : 'info');
  };

  /** The path node a command was invoked on, or undefined (with no message) when it was run without one. */
  const pathNodeOf = (node: unknown): SavedWorkspacePath | undefined => (isPathNode(node) ? node : undefined);

  /** The local folder of a path node, with a warning when it is not available. */
  const folderOf = (node: SavedWorkspacePath): string | undefined => {
    if (node.type === 'folder' && node.resolved) return node.resolved;
    vscode.window.showWarningMessage(
      node.type === 'missing' ? `"${node.resolved}" was not found.` : 'Only available local folders can be used here.',
    );
    return undefined;
  };

  /** Replaces the explorer with a new unsaved workspace that holds only the saved path, as it is saved. */
  const openSavedPath = async (given?: SavedWorkspacePath) => {
    const node = pathNodeOf(given);
    if (!node) return;
    if (node.type === 'missing') {
      vscode.window.showWarningMessage(`"${node.resolved}" was not found.`);
      return;
    }
    if (!(await confirmLeavingCurrent('Opening this path'))) return;

    const target = await Settings.resolveWriteTarget('paths');
    if (target === undefined) return;
    if (await SavedWorkspaces.startUntitled(JSON.parse(JSON.stringify(node.entry)), target)) log(`Opened untitled workspace with a saved path: ${node.resolved ?? 'entry'}`);
  };

  const addSavedPathToExplorer = async (given?: SavedWorkspacePath) => {
    const node = pathNodeOf(given);
    if (!node) return;
    const { next, added } = appendPaths(Settings.paths, [node.entry], entryKey);
    if (!added) {
      vscode.window.showInformationMessage('This path is already in the Secondary Explorer.');
      return;
    }
    if (await Settings.setSettings('paths', next)) vscode.window.setStatusBarMessage('Path added to Secondary Explorer', 2000);
  };

  const addSavedPathToVSCodeWorkspace = (given?: SavedWorkspacePath) => {
    const node = pathNodeOf(given);
    const folder = node && folderOf(node);
    if (!folder) return;
    if (vscode.workspace.workspaceFolders?.some((f) => pathKey(f.uri.fsPath) === pathKey(folder))) {
      vscode.window.showInformationMessage('This folder is already in the VS Code workspace.');
      return;
    }
    const added = vscode.workspace.updateWorkspaceFolders(vscode.workspace.workspaceFolders?.length ?? 0, null, { uri: vscode.Uri.file(folder) });
    if (!added) vscode.window.showErrorMessage(`Secondary Explorer: could not add "${folder}" to the VS Code workspace.`);
  };

  const openSavedPathInWindow = async (given: SavedWorkspacePath | undefined, newWindow: boolean) => {
    const node = pathNodeOf(given);
    // A file opens its containing folder
    const folder = node && (node.type === 'file' && node.resolved ? path.dirname(node.resolved) : folderOf(node));
    if (!folder) return;
    try {
      await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(folder), { forceNewWindow: newWindow, forceReuseWindow: !newWindow });
    } catch (err) {
      log(`Failed to open "${folder}": ${String(err)}`);
      vscode.window.showErrorMessage(`Secondary Explorer: could not open "${folder}". ${String(err)}`);
    }
  };

  const revealSavedPathInOS = async (given?: SavedWorkspacePath) => {
    const node = pathNodeOf(given);
    if (!node) return;
    if ((node.type !== 'folder' && node.type !== 'file') || !node.resolved) {
      vscode.window.showWarningMessage(node.type === 'missing' ? `"${node.resolved}" was not found.` : 'Only available local files and folders can be revealed.');
      return;
    }
    await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(node.resolved));
  };

  const openSavedPathInTerminal = (given?: SavedWorkspacePath) => {
    const node = pathNodeOf(given);
    const folder = node && folderOf(node);
    if (!folder) return;
    vscode.window.createTerminal({ cwd: folder }).show();
  };

  const removeSavedPath = async (given?: SavedWorkspacePath) => {
    const node = pathNodeOf(given);
    if (!node) return;
    if (await SavedWorkspaces.removePath(node.workspaceId, node.index, node.entry)) vscode.window.setStatusBarMessage('Path removed from the saved workspace', 2000);
  };

  const editSavedPath = async (given?: SavedWorkspacePath) => {
    const node = pathNodeOf(given);
    const current = node && entryPath(node.entry);
    if (!node || current === undefined) return;
    const value = await vscode.window.showInputBox({
      title: 'Edit Path',
      prompt: 'Enter the new path of this folder or file',
      value: current,
      valueSelection: [current.length, current.length],
      ignoreFocusOut: true,
      validateInput: (input) => (input.trim() ? undefined : 'Enter a path.'),
    });
    const next = value?.trim();
    if (!next || next === current) return;
    if (await SavedWorkspaces.replacePath(node.workspaceId, node.index, node.entry, withEntryPath(node.entry, next))) vscode.window.setStatusBarMessage('Path updated', 2000);
  };

  const renameSavedPath = async (given?: SavedWorkspacePath) => {
    const node = pathNodeOf(given);
    if (!node) return;
    const current = entryName(node.entry) ?? '';
    const value = await vscode.window.showInputBox({
      title: 'Rename Folder',
      prompt: 'Enter the name shown for this path. Leave empty to use the default name.',
      value: current || (node.resolved ? path.basename(node.resolved) : ''),
      ignoreFocusOut: true,
    });
    if (value === undefined || value.trim() === current) return;
    if (await SavedWorkspaces.replacePath(node.workspaceId, node.index, node.entry, withEntryName(node.entry, value))) vscode.window.setStatusBarMessage('Path renamed', 2000);
  };

  return {
    [Commands.SaveWorkspace]: saveWorkspace,
    [Commands.SaveWorkspaceAs]: saveWorkspace,
    [Commands.UpdateSavedWorkspace]: updateSavedWorkspace,
    [Commands.LoadSavedWorkspace]: loadSavedWorkspace,
    [Commands.OpenInSecondaryExplorer]: openInSecondaryExplorer,
    [Commands.OpenFolder]: openFolder,
    [Commands.OpenSavedWorkspaceInCurrentWindow]: openSavedWorkspaceInCurrentWindow,
    [Commands.OpenSavedWorkspaceInNewWindow]: openSavedWorkspaceInNewWindow,
    [Commands.RenameSavedWorkspace]: renameSavedWorkspace,
    [Commands.DeleteSavedWorkspace]: deleteSavedWorkspace,
    [Commands.EditSavedWorkspaces]: editSavedWorkspaces,
    [Commands.ImportWorkspaceFolders]: importWorkspaceFolders,
    [Commands.ImportWorkspaceFiles]: importWorkspaceFiles,
    [Commands.OpenSavedPath]: openSavedPath,
    [Commands.AddSavedPathToExplorer]: addSavedPathToExplorer,
    [Commands.AddSavedPathToVSCodeWorkspace]: addSavedPathToVSCodeWorkspace,
    [Commands.RevealSavedPathInOS]: revealSavedPathInOS,
    [Commands.OpenSavedPathInNewWindow]: (node?: SavedWorkspacePath) => openSavedPathInWindow(node, true),
    [Commands.OpenSavedPathInCurrentWindow]: (node?: SavedWorkspacePath) => openSavedPathInWindow(node, false),
    [Commands.OpenSavedPathInTerminal]: openSavedPathInTerminal,
    [Commands.RemoveSavedPath]: removeSavedPath,
    [Commands.EditSavedPath]: editSavedPath,
    [Commands.RenameSavedPath]: renameSavedPath,
  };
}
