import * as fsx from 'fs-extra';
import * as path from 'path';
import * as vscode from 'vscode';
import { Commands, NO_TAGS } from '../constants';
import { FSItem } from '../FSItem';
import { TreeDataProvider } from '../providers/TreeDataProvider';
import { Settings, UserPaths } from '../Settings';
import { buildRegex, parseCompanion, parseSince, parseSize, parseSource, smartKindIcon, smartKindLabel } from '../smart/parse';
import {
    DEFAULT_CONTRIBUTOR_LEVEL,
    DEFAULT_LIMIT,
    DEFAULT_LIMIT_RECENT,
    MAX_CONTRIBUTOR_LEVEL,
    MAX_LIMIT,
    SMART_KINDS,
    SmartConfig,
    SmartKind,
} from '../smart/types';
import { getRepoRoot as getGitRoot, listBranches } from '../smart/gitLog';
import { DEFAULT_TIMELINE, describeRange, isTimelineId, resolveTimeline, TIMELINE_IDS, timelineLabel } from '../smart/timeline';
import { Tags } from '../Tags';
import { normalizePatterns } from '../utils/filteredFolder';
import { addWorktree, getRepoRoot, listFreeBranches, listWorktrees, pruneWorktrees, readCurrentBranch, removeWorktree, type Worktree } from '../utils/worktree';
import { DEFAULT_GIT_REPOS_DEPTH, getGitRepos, GIT_REPOS_KIND, GitRepo, GitReposConfig, isGitReposConfig, MAX_GIT_REPOS_DEPTH } from '../utils/gitRepos';
import { getSelectedItems, isPathInside, log, normalizePath, pathKey, pickPatterns, pickPaths, pickTags, resolveVariables, safePromise } from '../utils';
import { pickRootIcon } from './iconPicker';
import { buildCommitFileUri } from '../providers/commitUri';

const SMART_KIND_DESCRIPTIONS: Record<SmartKind, string> = {
  recentlyModified: 'Files changed in the last N hours or days',
  recentlyOpened: 'Files recently opened from Secondary Explorer',
  gitUnStagedChanges: 'Working-tree changes from Git',
  gitStagedChanges: 'Staged changes from Git',
  gitConflicts: 'Files with unresolved merge conflicts',
  contains: 'Files whose content matches a text or regex',
  largerThan: 'Files above a size threshold',
  recentlyCreated: 'Files created in the last N hours or days',
  olderThan: 'Files not modified for a number of days',
  missingCompanion: 'Source files without a companion such as a test file',
  topContributors: 'Contributors with the most commits in a Git repository, with their commits and files',
  clipboardHistory: 'Text you copied, to paste at the cursor or copy again',
};

export function getGeneralCommands(context: vscode.ExtensionContext, treeView: vscode.TreeView<FSItem>, provider: TreeDataProvider) {
  const changeRootIcon = async (item?: FSItem) => {
    const target = item || getSelectedItems(treeView).at(-1);
    if (!target?.isRoot || target.rootIndex < 0) {
      log('Cannot change icon: not a root item');
      return;
    }

    try {
      const paths = JSON.stringify(Settings.paths);
      const currentRoot = Settings.allParsedPaths.find((root) => root.rootIndex === target.rootIndex);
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

      const target = await Settings.resolveWriteTarget('paths');
      if (target === undefined) {
        log('Cancelled');
        return;
      }

      const pathsToAdd = picked
        .filter(Boolean)
        .map((u) => {
          const folder = Settings.addFoldersOnly && fsx.statSync(u.fsPath).isFile() ? path.dirname(u.fsPath) : u.fsPath;
          return resolveVariables(folder, target === vscode.ConfigurationTarget.Workspace, Settings.useAbsolutePath);
        })
        .filter((entry): entry is NonNullable<typeof entry> => !!entry);

      if (!pathsToAdd.length) {
        log('No valid paths to add');
        return;
      }

      await Settings.setSettings('paths', [...Settings.paths, ...pathsToAdd], target);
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
      if (treeViewItem && (treeViewItem.isMessage || treeViewItem.isSmartRoot)) {
        log('Cannot add a smart folder or message to Secondary Explorer');
        return;
      }

      const uris: vscode.Uri[] = isVsCodeUri ? ([arg] as vscode.Uri[]) : treeViewItem ? [vscode.Uri.file(treeViewItem.basePath)] : [];

      const target = await Settings.resolveWriteTarget('paths');
      if (target === undefined) {
        log('Cancelled');
        return;
      }

      const pathsToAdd = uris
        .filter(Boolean)
        .map((u) => {
          const folder = Settings.addFoldersOnly && fsx.statSync(u.fsPath).isFile() ? path.dirname(u.fsPath) : u.fsPath;
          return resolveVariables(folder, target === vscode.ConfigurationTarget.Workspace, Settings.useAbsolutePath);
        })
        .filter((entry): entry is NonNullable<typeof entry> => !!entry);

      if (!pathsToAdd.length) {
        log('No valid paths to add');
        return;
      }

      await Settings.setSettings('paths', [...Settings.paths, ...pathsToAdd], target);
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

      if (!targetItem || targetItem.isMessage || targetItem.isSmartRoot) {
        log('No folder or file selected');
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
      log(`Removed root path from Secondary Explorer: ${treeViewItem.basePath || treeViewItem.label}`);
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
      log(`Path hidden in Secondary Explorer: ${treeViewItem.basePath || treeViewItem.label}`);
    } catch (err) {
      log(`Failed to hide path in Secondary Explorer: ${String(err)}`);
    }
  };

  const updateInvalidPath = async (item?: FSItem) => {
    try {
      log('Update invalid path');
      if (!item?.isInvalidRoot) {
        log('Not an invalid root');
        return;
      }
      const invalid = Settings.invalidRoots.find((root) => root.rootIndex === item.rootIndex);
      if (!invalid) {
        provider.refresh();
        return;
      }

      const choice = await vscode.window.showQuickPick(
        [
          { label: '$(edit) Type a path', mode: 'type' as const },
          { label: '$(folder-opened) Browse...', mode: 'browse' as const },
        ],
        { title: `Update path of "${invalid.name}"`, placeHolder: invalid.path },
      );
      if (!choice) return;

      let newPath: string | undefined;
      let target: vscode.ConfigurationTarget | undefined;
      if (choice.mode === 'type') {
        newPath = (
          await vscode.window.showInputBox({
            title: `Update path of "${invalid.name}"`,
            prompt: 'Enter the path of an existing file or folder. Variables such as ${workspaceFolder} are supported.',
            value: invalid.path,
            validateInput: (value) => (value.trim() ? undefined : 'Enter a path.'),
          })
        )?.trim();
      } else {
        const picked = await vscode.window.showOpenDialog({
          canSelectFolders: true,
          canSelectFiles: true,
          canSelectMany: false,
          defaultUri: vscode.workspace.workspaceFolders?.[0]?.uri || vscode.Uri.file(process.env.HOME || process.env.USERPROFILE || ''),
        });
        if (!picked?.[0]) return;
        target = await Settings.resolveWriteTarget('paths');
        if (target === undefined) return;
        newPath = resolveVariables(
          Settings.addFoldersOnly && fsx.statSync(picked[0].fsPath).isFile() ? path.dirname(picked[0].fsPath) : picked[0].fsPath,
          target === vscode.ConfigurationTarget.Workspace,
          Settings.useAbsolutePath,
        );
      }
      if (!newPath) return;

      if (await Settings.updatePathConfig(item.rootIndex, { basePath: newPath }, target)) {
        vscode.window.setStatusBarMessage('Path updated in Secondary Explorer', 1500);
        log(`Updated invalid path "${invalid.path}" to "${newPath}"`);
      }
    } catch (err) {
      log(`Failed to update invalid path: ${String(err)}`);
      void vscode.window.showErrorMessage(`Could not update path: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const excludeSelected = async (item?: FSItem) => {
    try {
      const selectedItems = getSelectedItems(treeView);
      const candidates = selectedItems.length <= 1 && item ? [item] : selectedItems;
      const targets = candidates.filter((target) => !target.isRoot && target.rootIndex < 0 && !target.isTag && !target.isMessage);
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

        const root = Settings.allParsedPaths.find((pathObj) => pathObj.rootIndex === rootItem.rootIndex);
        if (!root || !isPathInside(root.basePath, target.basePath)) {
          throw new Error('The selected item is no longer inside a configured root.');
        }

        const relativePath = path.relative(root.basePath, target.basePath).replace(/\\/g, '/');
        // An excluded folder already hides everything inside it, so a single pattern is enough
        const patterns = patternsByRoot.get(root.rootIndex) ?? [];
        patterns.push(relativePath);
        patternsByRoot.set(root.rootIndex, patterns);
      }

      for (const [rootIndex, patterns] of patternsByRoot) {
        // Read the patterns as written in settings; the parsed root holds them already expanded to "**/<pattern>"
        const rawEntry = Settings.paths[rootIndex];
        if (rawEntry === undefined) throw new Error('The configured root is no longer available.');
        const rawExclude = typeof rawEntry === 'string' ? [] : ([] as string[]).concat(rawEntry.exclude ?? []);
        const updated = await Settings.updatePathConfig(rootIndex, {
          exclude: [...new Set([...rawExclude, ...patterns])],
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
    const roots = Settings.allParsedPaths.map((r) => ({
      name: r.name,
      description: r.description,
      basePath: r.smartKey ?? r.basePath,
      displayPath: r.basePath,
    }));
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

    const untagged = Settings.allParsedPaths
      .map((r) => ({ name: r.name, description: r.description, basePath: r.smartKey ?? r.basePath, displayPath: r.basePath }))
      .filter((p) => !Tags.isTagged(p.basePath));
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

  const editPathTags = async (item?: FSItem | vscode.Uri, selectedUris?: vscode.Uri[]) => {
    try {
      log('Edit tags');
      let targetPaths: string[];
      if (item && 'scheme' in item) {
        const inSelection = selectedUris?.some((uri) => uri && uri.scheme === item.scheme && pathKey(uri.fsPath) === pathKey(item.fsPath));
        const uris = inSelection && selectedUris ? selectedUris : [item];
        if (uris.some((uri) => !uri || uri.scheme !== 'file')) {
          log('Cannot manage tags for non-file resources');
          void vscode.window.showWarningMessage('Secondary Explorer can only tag local files and folders.');
          return;
        }
        targetPaths = [...new Map(uris.map((uri) => [pathKey(uri.fsPath), normalizePath(uri.fsPath)])).values()];
      } else {
        const selected = getSelectedItems(treeView).filter((i) => !i.isTag && !i.isMessage && i.tagKey);
        const inSelection = !!item && selected.some((s) => pathKey(s.tagKey) === pathKey(item.tagKey));
        const targets = item && !item.isTag && !item.isMessage && item.tagKey && !inSelection ? [item] : selected;
        targetPaths = targets.map((t) => t.tagKey);
      }
      if (!targetPaths.length) {
        log('No file or folder selected');
        return;
      }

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
      void vscode.window.showErrorMessage(`Could not manage tags: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const openSettings = () => {
    const showWorkspaceSetting = Settings.usesWorkspaceTarget;
    vscode.commands.executeCommand(
      showWorkspaceSetting ? 'workbench.action.openWorkspaceSettings' : 'workbench.action.openSettings',
      ' @ext:thinker.secondary-explorer ',
    );
  };

  const refreshSmartRoot = (item?: FSItem) => {
    const target = item ?? getSelectedItems(treeView).at(-1);
    if (target?.smartKey) provider.smart.forceRoot(target.smartKey);
  };

  const pickBaseFolder = async (
    title: string,
    target: vscode.ConfigurationTarget,
    placeHolder = 'Select the folder to search in',
  ): Promise<{ basePath: string; fsPath: string } | undefined> => {
    const folders = vscode.workspace.workspaceFolders ?? [];
    const folderItems: { label: string; description?: string; basePath?: string; fsPath?: string }[] = folders.map((folder, i) => ({
      label: `$(root-folder) ${folder.name}`,
      description: folder.uri.fsPath,
      basePath: i === 0 ? '${workspaceFolder}' : `\${workspaceFolders[${i}]}`,
      fsPath: folder.uri.fsPath,
    }));
    folderItems.push({ label: '$(folder-opened) Browse...', description: 'Choose another folder' });
    const pickedFolder = await vscode.window.showQuickPick(folderItems, { title, placeHolder });
    if (!pickedFolder) return undefined;
    if (pickedFolder.basePath && pickedFolder.fsPath) return { basePath: pickedFolder.basePath, fsPath: pickedFolder.fsPath };

    const picked = await vscode.window.showOpenDialog({
      canSelectFolders: true,
      canSelectFiles: false,
      canSelectMany: false,
      defaultUri: folders[0]?.uri,
    });
    if (!picked?.[0]) return undefined;
    return {
      basePath: resolveVariables(picked[0].fsPath, target === vscode.ConfigurationTarget.Workspace, Settings.useAbsolutePath),
      fsPath: picked[0].fsPath,
    };
  };

  /** Creates a worktree for the repository of `dir`; returns its folder, or undefined when cancelled. */
  const createWorktree = async (dir: string): Promise<string | undefined> => {
    const title = 'Add Worktree';
    const newBranchItem = '$(add) Create new branch...';
    const free = await listFreeBranches(dir);
    const pickedBranch = await vscode.window.showQuickPick([newBranchItem, ...free], {
      title,
      placeHolder: 'Select a branch that is not checked out, or create a new one',
    });
    if (!pickedBranch) return undefined;
    const createBranch = pickedBranch === newBranchItem;
    const branch = createBranch
      ? (
          await vscode.window.showInputBox({
            title,
            prompt: 'Name of the new branch',
            ignoreFocusOut: true,
            validateInput: (v) => (/^[^\s~^:?*[\\]+$/.test(v.trim()) ? undefined : 'Enter a valid branch name without spaces.'),
          })
        )?.trim()
      : pickedBranch;
    if (!branch) return undefined;

    const repoRoot = await getRepoRoot(dir);
    const suggested = path.join(path.dirname(repoRoot), `${path.basename(repoRoot)}-${branch.replace(/[\\/]/g, '-')}`);
    const folder = (
      await vscode.window.showInputBox({
        title,
        prompt: 'Folder of the new worktree',
        value: suggested,
        valueSelection: [suggested.length - branch.length, suggested.length],
        ignoreFocusOut: true,
        validateInput: (v) => {
          if (!v.trim()) return 'Enter a folder.';
          return path.isAbsolute(v.trim()) && !fsx.existsSync(v.trim()) ? undefined : 'Enter an absolute path of a folder that does not exist yet.';
        },
      })
    )?.trim();
    if (!folder) return undefined;
    await addWorktree(dir, folder, branch, createBranch);
    log(`Added worktree "${branch}" at ${folder}`);
    return folder;
  };

  const deleteWorktree = async (current: string, worktree: Worktree) => {
    const name = path.basename(worktree.path);
    const confirmed = await vscode.window.showWarningMessage(
      `Delete worktree "${name}"?`,
      { modal: true, detail: `The folder ${worktree.path} will be removed from disk. The branch is kept.` },
      'Delete',
    );
    if (confirmed !== 'Delete') return;

    const remove = (force: boolean) =>
      Promise.resolve(
        vscode.window.withProgress(
          { location: vscode.ProgressLocation.Notification, title: `Deleting worktree "${name}"...` },
          () => safePromise(removeWorktree(current, worktree.path, force)),
        ),
      );

    const [, error] = await remove(false);
    if (!error) {
      log(`Deleted worktree "${worktree.path}"`);
      void vscode.window.showInformationMessage(`Deleted worktree "${name}".`);
      return;
    }
    // Git refuses when the worktree has local changes or is locked; offer to force it unless it is locked
    if (worktree.locked) {
      void vscode.window.showErrorMessage(`Could not delete worktree "${name}": ${error.message}`);
      return;
    }
    const force = await vscode.window.showWarningMessage(
      `Could not delete worktree "${name}"`,
      { modal: true, detail: `${error.message}\n\nForce delete and discard any local changes?` },
      'Force Delete',
    );
    if (force !== 'Force Delete') return;
    const [, forceError] = await remove(true);
    if (forceError) {
      log(`Failed to delete worktree: ${forceError.message}`);
      void vscode.window.showErrorMessage(`Could not delete worktree "${name}": ${forceError.message}`);
    } else {
      log(`Force deleted worktree "${worktree.path}"`);
      void vscode.window.showInformationMessage(`Deleted worktree "${name}".`);
    }
  };

  const switchWorktreeOf = async (root: { rootIndex: number; basePath: string; label: string }) => {
    try {
      const current = root.basePath;
      const addItem = '$(add) Add worktree...';
      const pruneItem = '$(trash) Prune stale worktrees';
      const deleteButton: vscode.QuickInputButton = { iconPath: new vscode.ThemeIcon('trash'), tooltip: 'Delete worktree' };
      type WorktreeItem = vscode.QuickPickItem & { worktree?: Worktree };
      let chosen: string | undefined;

      // The picker is shown again after pruning or deleting so the list reflects the change
      while (!chosen) {
        const worktrees = await listWorktrees(current);
        if (worktrees.length <= 1) {
          const answer = await vscode.window.showInformationMessage(
            `"${root.label}" has no other worktrees yet.`,
            { modal: true, detail: 'Add a worktree to switch between them from this folder.' },
            'Add Worktree',
          );
          if (answer !== 'Add Worktree') return;
          chosen = await createWorktree(current);
          if (!chosen) return;
          break;
        }
        const items: WorktreeItem[] = worktrees.map((w) => {
          const isCurrent = pathKey(w.path) === pathKey(current);
          const branch = w.branch ?? `(detached) ${w.head ?? ''}`.trim();
          return {
            label: `${isCurrent ? '$(check)' : '$(folder)'} ${path.basename(w.path)}`,
            description: w.path,
            detail: `$(git-branch) ${branch}${w.locked ? ' (locked)' : ''}`,
            // The main worktree and the one this folder shows cannot be deleted
            buttons: isCurrent || w.main ? undefined : [deleteButton],
            worktree: w,
          };
        });
        items.push({ label: '', kind: vscode.QuickPickItemKind.Separator }, { label: addItem }, { label: pruneItem });

        const result = await new Promise<{ picked?: WorktreeItem; toDelete?: Worktree }>((resolve) => {
          const quickPick = vscode.window.createQuickPick<WorktreeItem>();
          quickPick.title = `Switch Worktree: ${root.label}`;
          quickPick.placeholder = 'Select a worktree';
          quickPick.items = items;
          quickPick.onDidAccept(() => {
            resolve({ picked: quickPick.selectedItems[0] });
            quickPick.hide();
          });
          quickPick.onDidTriggerItemButton((e) => {
            resolve({ toDelete: e.item.worktree });
            quickPick.hide();
          });
          quickPick.onDidHide(() => {
            resolve({});
            quickPick.dispose();
          });
          quickPick.show();
        });

        if (result.toDelete) {
          await deleteWorktree(current, result.toDelete);
          continue;
        }
        const picked = result.picked;
        if (!picked) return;
        if (picked.label === pruneItem) {
          await pruneWorktrees(current);
          continue;
        }
        chosen = picked.label === addItem ? await createWorktree(current) : picked.worktree?.path;
        if (!chosen) return;
      }

      if (pathKey(chosen) === pathKey(current)) return;
      const writeTarget = await Settings.resolveWriteTarget('paths');
      if (writeTarget === undefined) return;
      const basePath = resolveVariables(chosen, writeTarget === vscode.ConfigurationTarget.Workspace, Settings.useAbsolutePath);
      if (await Settings.updatePathConfig(root.rootIndex, { basePath }, writeTarget)) {
        log(`Switched worktree to "${chosen}"`);
      }
    } catch (err) {
      log(`Failed to switch worktree: ${String(err)}`);
      void vscode.window.showErrorMessage(`Could not switch worktree: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const switchWorktree = async (item?: FSItem) => {
    const target = item ?? getSelectedItems(treeView).at(-1);
    if (!target?.isRoot || target.rootIndex < 0) return;
    await switchWorktreeOf({ rootIndex: target.rootIndex, basePath: target.basePath, label: String(target.label) });
  };

  // The tree shows the folder's contents without a root row, so this is run from the view title
  const switchRootWorktree = async () => {
    const root = Settings.parsedPaths[0];
    if (!root) return;
    await switchWorktreeOf({ rootIndex: root.rootIndex, basePath: root.basePath, label: root.name });
  };

  const gitRepoItems = async (repos: GitRepo[], current: string) =>
    Promise.all(
      repos.map(async (repo): Promise<vscode.QuickPickItem & { repo: GitRepo }> => {
        const branch = await readCurrentBranch(repo.path);
        return {
          label: `${pathKey(repo.path) === pathKey(current) ? '$(check)' : '$(repo)'} ${repo.name}`,
          description: repo.path,
          detail: `$(git-branch) ${branch ?? '(detached)'}`,
          repo,
        };
      }),
    );

  const addGitReposFolder = async (title: string) => {
    const target = await Settings.resolveWriteTarget('paths');
    if (target === undefined) return;
    const picked = await vscode.window.showOpenDialog({
      title: 'Select the folder that contains your Git repositories',
      openLabel: 'Select Folder',
      canSelectFolders: true,
      canSelectFiles: false,
      canSelectMany: false,
      defaultUri: vscode.workspace.workspaceFolders?.[0]?.uri,
    });
    if (!picked?.[0]) return;

    const isWorkspace = target === vscode.ConfigurationTarget.Workspace;
    const repos = await vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title: 'Scanning for Git repositories...' }, () =>
      getGitRepos(picked[0].fsPath, DEFAULT_GIT_REPOS_DEPTH, true),
    );
    if (!repos.length) {
      void vscode.window.showInformationMessage(`No Git repositories found in "${picked[0].fsPath}".`);
      return;
    }

    const entry: UserPaths = {
      basePath: resolveVariables(repos[0].path, isWorkspace, Settings.useAbsolutePath),
      smart: { kind: GIT_REPOS_KIND, gitBaseFolders: resolveVariables(picked[0].fsPath, isWorkspace, Settings.useAbsolutePath) },
    };
    if (!(await Settings.setSettings('paths', [...Settings.paths, entry], target))) return;
    log(`Added Git repos folder "${picked[0].fsPath}" (${repos.length} found, ${title})`);
  };

  const switchGitRepoOf = async (root: { rootIndex: number; basePath: string; gitRepos: { baseFolder: string; maxDepth: number } }) => {
    try {
      const refreshButton: vscode.QuickInputButton = { iconPath: new vscode.ThemeIcon('refresh'), tooltip: 'Rescan repositories' };
      let repos = await getGitRepos(root.gitRepos.baseFolder, root.gitRepos.maxDepth);
      const chosen = await new Promise<GitRepo | undefined>((resolve) => {
        const quickPick = vscode.window.createQuickPick<vscode.QuickPickItem & { repo: GitRepo }>();
        quickPick.title = 'Switch Git Repository';
        quickPick.placeholder = repos.length ? 'Select a repository' : 'No Git repositories found';
        quickPick.matchOnDescription = true;
        quickPick.matchOnDetail = true;
        quickPick.buttons = [refreshButton];
        quickPick.busy = true;
        void gitRepoItems(repos, root.basePath).then((items) => {
          quickPick.items = items;
          quickPick.busy = false;
        });
        quickPick.onDidAccept(() => {
          resolve(quickPick.selectedItems[0]?.repo);
          quickPick.hide();
        });
        quickPick.onDidTriggerButton(async () => {
          quickPick.busy = true;
          repos = await getGitRepos(root.gitRepos.baseFolder, root.gitRepos.maxDepth, true);
          quickPick.items = await gitRepoItems(repos, root.basePath);
          quickPick.placeholder = repos.length ? 'Select a repository' : 'No Git repositories found';
          quickPick.busy = false;
        });
        quickPick.onDidHide(() => {
          resolve(undefined);
          quickPick.dispose();
        });
        quickPick.show();
      });
      if (!chosen || pathKey(chosen.path) === pathKey(root.basePath)) return;

      const writeTarget = await Settings.resolveWriteTarget('paths');
      if (writeTarget === undefined) return;
      const basePath = resolveVariables(chosen.path, writeTarget === vscode.ConfigurationTarget.Workspace, Settings.useAbsolutePath);
      if (await Settings.updatePathConfig(root.rootIndex, { basePath }, writeTarget)) {
        log(`Switched Git repository to "${chosen.path}"`);
      }
    } catch (err) {
      log(`Failed to switch Git repository: ${String(err)}`);
      void vscode.window.showErrorMessage(`Could not switch Git repository: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const switchGitRepo = async (item?: FSItem) => {
    const target = item ?? getSelectedItems(treeView).at(-1);
    if (!target?.isRoot || target.rootIndex < 0) return;
    const gitRepos = Settings.allParsedPaths.find((r) => r.rootIndex === target.rootIndex)?.gitRepos;
    if (gitRepos) await switchGitRepoOf({ rootIndex: target.rootIndex, basePath: target.basePath, gitRepos });
  };

  // Also the Command Palette entry, so it falls back to the first Git Repos root
  const switchRootGitRepo = async () => {
    const root = Settings.parsedPaths.find((r) => r.gitRepos);
    if (root?.gitRepos) await switchGitRepoOf({ rootIndex: root.rootIndex, basePath: root.basePath, gitRepos: root.gitRepos });
    else void vscode.window.showInformationMessage('Add a Git Repos smart folder first.');
  };

  const smartFolderFlow = async (editing?: { rootIndex: number; current: SmartConfig }) => {
    const title = editing ? 'Edit Smart Folder' : 'Add Smart Folder';
    const cur = (editing?.current ?? {}) as Record<string, any>;
    try {
      log(editing ? 'Edit smart folder' : 'Add smart folder');
      let kind: SmartKind;
      if (editing) {
        kind = editing.current.kind;
      } else {
        const kindItems: (vscode.QuickPickItem & { smartKind?: SmartKind; gitRepos?: boolean })[] = SMART_KINDS.map((k) => ({
          label: `$(${smartKindIcon(k)}) ${smartKindLabel({ kind: k })}`,
          description: SMART_KIND_DESCRIPTIONS[k],
          smartKind: k,
        }));
        kindItems.push({ label: '$(repo) Git Repos', description: 'Switch between the Git repositories found in a folder', gitRepos: true });
        const pickedKind = await vscode.window.showQuickPick(kindItems, { title, placeHolder: 'Select the kind of smart folder' });
        if (!pickedKind) return;
        if (pickedKind.gitRepos) return await addGitReposFolder(title);
        kind = pickedKind.smartKind!;
      }

      const ask = (prompt: string, value: string | undefined, validate: (v: string) => string | undefined, placeHolder?: string) =>
        vscode.window.showInputBox({ title, prompt, value, placeHolder, validateInput: validate, ignoreFocusOut: true });
      const validateLimit = (v: string) => {
        if (!v.trim()) return undefined;
        const n = Number(v);
        return Number.isInteger(n) && n >= 1 && n <= MAX_LIMIT ? undefined : `Enter a whole number from 1 to ${MAX_LIMIT}, or leave empty.`;
      };
      const askLimit = async (fallback: number) => {
        const raw = await ask(
          `Maximum number of results (leave empty for ${fallback})`,
          typeof cur.limit === 'number' ? String(cur.limit) : undefined,
          validateLimit,
        );
        return raw === undefined ? undefined : { limit: raw.trim() ? Number(raw) : undefined };
      };
      const askText = (v: unknown, fallback: string) => (typeof v === 'string' && v.trim() ? v : fallback);

      let smart: SmartConfig;
      let presetTarget: vscode.ConfigurationTarget | undefined;
      let presetBase: string | undefined;
      switch (kind) {
        case 'recentlyModified': {
          const since = await ask('Show files modified within (e.g. 24h, 7d)', askText(cur.since, '24h'), (v) =>
            parseSince(v) ? undefined : 'Use a positive number followed by h or d, e.g. 24h or 7d.',
          );
          if (since === undefined) return;
          const limit = await askLimit(DEFAULT_LIMIT_RECENT);
          if (!limit) return;
          smart = { kind, since: since.trim(), ...limit };
          break;
        }
        case 'recentlyOpened': {
          const limit = await askLimit(DEFAULT_LIMIT);
          if (!limit) return;
          smart = { kind, ...limit };
          break;
        }
        case 'contains': {
          const modes = [
            { label: 'Regular expression', description: 'e.g. TODO|FIXME', isRegex: true },
            { label: 'Plain text', description: 'Match the text literally', isRegex: false },
          ];
          // the current mode comes first so Enter keeps it
          if (cur.isRegex === false) modes.reverse();
          const mode = await vscode.window.showQuickPick(modes, { title, placeHolder: 'How should the pattern be matched?' });
          if (!mode) return;
          const pattern = await ask('Text or pattern to search for', askText(cur.pattern, ''), (v) => {
            if (!v) return 'Enter a pattern.';
            try {
              buildRegex(v, mode.isRegex, false);
              return undefined;
            } catch (err) {
              return `Invalid regular expression: ${(err as Error).message}`;
            }
          });
          if (!pattern) return;
          const limit = await askLimit(DEFAULT_LIMIT);
          if (!limit) return;
          smart = { kind, pattern, ...(mode.isRegex ? {} : { isRegex: false }), ...limit };
          break;
        }
        case 'largerThan': {
          const size = await ask('Minimum file size (e.g. 500KB, 10MB, 1GB)', askText(cur.size, '10MB'), (v) =>
            parseSize(v) ? undefined : 'Use a positive number followed by KB, MB or GB, e.g. 10MB.',
          );
          if (size === undefined) return;
          const limit = await askLimit(DEFAULT_LIMIT);
          if (!limit) return;
          smart = { kind, size: size.trim(), ...limit };
          break;
        }
        case 'recentlyCreated': {
          const since = await ask('Show files created within (e.g. 24h, 7d)', askText(cur.since, '24h'), (v) =>
            parseSince(v) ? undefined : 'Use a positive number followed by h or d, e.g. 24h or 7d.',
          );
          if (since === undefined) return;
          const limit = await askLimit(DEFAULT_LIMIT_RECENT);
          if (!limit) return;
          smart = { kind, since: since.trim(), ...limit };
          break;
        }
        case 'olderThan': {
          const days = await ask('Show files not modified for at least this many days', typeof cur.days === 'number' ? String(cur.days) : '90', (v) =>
            v.trim() && Number(v) > 0 && Number.isFinite(Number(v)) ? undefined : 'Enter a number greater than 0, e.g. 90.',
          );
          if (days === undefined) return;
          const limit = await askLimit(DEFAULT_LIMIT);
          if (!limit) return;
          smart = { kind, days: Number(days), ...limit };
          break;
        }
        case 'missingCompanion': {
          const source = await ask('Glob matching the source files', askText(cur.source, '**/*.{ts,tsx}'), (v) => {
            const parsed = parseSource(v);
            return parsed.ok ? undefined : parsed.error;
          });
          if (source === undefined) return;
          const companion = await ask(
            'Companion file name. {name} is the source name without its extension, {ext} is its extension',
            askText(cur.companion, '{name}.test.{ext}'),
            (v) => {
              const parsed = parseCompanion(v);
              return parsed.ok ? undefined : parsed.error;
            },
          );
          if (companion === undefined) return;
          const limit = await askLimit(DEFAULT_LIMIT);
          if (!limit) return;
          smart = { kind, source: source.trim(), companion: companion.trim(), ...limit };
          break;
        }
        case 'topContributors': {
          let repo: string | undefined;
          if (editing) {
            repo = Settings.allParsedPaths.find((r) => r.rootIndex === editing.rootIndex)?.basePath;
          } else {
            presetTarget = await Settings.resolveWriteTarget('paths');
            if (presetTarget === undefined) return;
            const folder = await pickBaseFolder(title, presetTarget, 'Select the Git repository (the workspace folder or another folder)');
            if (!folder) return;
            const root = await getGitRoot(folder.fsPath);
            if (!root.ok) {
              void vscode.window.showErrorMessage(root.error);
              return;
            }
            repo = root.value;
            presetBase = folder.basePath;
          }

          const level = await ask(
            `How many top contributors to show (1 to ${MAX_CONTRIBUTOR_LEVEL})`,
            String(typeof cur.level === 'number' ? cur.level : DEFAULT_CONTRIBUTOR_LEVEL),
            (v) => (Number.isInteger(Number(v)) && Number(v) >= 1 && Number(v) <= MAX_CONTRIBUTOR_LEVEL ? undefined : `Enter a whole number from 1 to ${MAX_CONTRIBUTOR_LEVEL}.`),
          );
          if (level === undefined) return;

          const weekStartsOn = cur.weekStartsOn === 'sunday' ? 'sunday' : 'monday';
          const now = new Date();
          const currentTimeline = isTimelineId(cur.timeline) ? cur.timeline : DEFAULT_TIMELINE;
          const timelines = TIMELINE_IDS.map((id) => ({
            label: timelineLabel(id),
            description: describeRange(resolveTimeline(id, now, weekStartsOn)),
            detail: id === currentTimeline ? 'Current' : undefined,
            id,
          }));
          timelines.sort((a, b) => Number(b.id === currentTimeline) - Number(a.id === currentTimeline));
          const timeline = await vscode.window.showQuickPick(timelines, { title, placeHolder: 'Select the timeline', matchOnDescription: true });
          if (!timeline) return;

          const messagePattern = await ask(
            'Only count commits whose message matches this pattern. * matches any text, case is ignored',
            askText(cur.messagePattern, '*'),
            () => undefined,
            '*',
          );
          if (messagePattern === undefined) return;

          const mergeModes: { label: string; description: string; value: 'exclude' | 'include' | 'only' }[] = [
            { label: 'Exclude merge commits', description: 'Default', value: 'exclude' },
            { label: 'Include merge commits', description: 'Count regular and merge commits', value: 'include' },
            { label: 'Only merge commits', description: 'Count only merge commits', value: 'only' },
          ];
          const currentMerges = typeof cur.merges === 'string' ? cur.merges : 'exclude';
          mergeModes.sort((a, b) => Number(b.value === currentMerges) - Number(a.value === currentMerges));
          const merges = await vscode.window.showQuickPick(mergeModes, { title, placeHolder: 'Should merge commits be counted?' });
          if (!merges) return;

          const branches = repo ? await listBranches(repo) : undefined;
          const currentBranch = typeof cur.branch === 'string' ? cur.branch : 'HEAD';
          const branchItems = [
            { label: '$(git-branch) Current branch', description: 'HEAD', value: 'HEAD' },
            { label: '$(git-branch) All branches', description: 'Every branch and tag', value: '--all' },
            ...(branches?.ok ? branches.value.map((name) => ({ label: `$(git-branch) ${name}`, description: undefined, value: name })) : []),
          ];
          if (!branchItems.some((b) => b.value === currentBranch)) branchItems.push({ label: `$(git-branch) ${currentBranch}`, description: 'Current setting', value: currentBranch });
          branchItems.sort((a, b) => Number(b.value === currentBranch) - Number(a.value === currentBranch));
          const branch = await vscode.window.showQuickPick(branchItems, { title, placeHolder: 'Which branch should be searched?', matchOnDescription: true });
          if (!branch) return;

          smart = {
            kind,
            level: Number(level),
            timeline: timeline.id,
            messagePattern: messagePattern.trim() || '*',
            merges: merges.value,
            branch: branch.value,
          };
          break;
        }
        default:
          if (editing) {
            void vscode.window.showInformationMessage('This kind of smart folder has no options to edit.');
            return;
          }
          smart = { kind } as SmartConfig;
      }

      if (editing) {
        // options the prompts do not cover (e.g. caseSensitive, respectGitignore) are kept as they are
        const prompted = new Set([
          'limit',
          'since',
          'pattern',
          'isRegex',
          'size',
          'days',
          'source',
          'companion',
          'level',
          'timeline',
          'messagePattern',
          'merges',
          'branch',
        ]);
        const kept = Object.fromEntries(Object.entries(cur).filter(([key]) => !prompted.has(key)));
        const updated = { ...kept, ...smart } as SmartConfig;
        if (JSON.stringify(updated) === JSON.stringify(editing.current)) return;
        if (await Settings.updatePathConfig(editing.rootIndex, { smart: updated })) {
          log(`Updated smart folder options (${kind})`);
        }
        return;
      }

      const target = presetTarget ?? (await Settings.resolveWriteTarget('paths'));
      if (target === undefined) {
        log('Cancelled');
        return;
      }

      const basePath = kind === 'clipboardHistory' ? undefined : (presetBase ?? (await pickBaseFolder(title, target))?.basePath);
      if (!basePath && kind !== 'clipboardHistory') return;
      const defaultName = smartKindLabel(smart);
      const name = await ask('Name of the smart folder', defaultName, () => undefined);
      if (name === undefined) return;

      // A clipboard history is not tied to a folder
      const entry: UserPaths = { ...(basePath ? { basePath } : {}), name: name.trim() || defaultName, smart };
      if (!(await Settings.setSettings('paths', [...Settings.paths, entry], target))) return;
      log(`Added smart folder "${entry.name}" (${kind})`);
    } catch (err) {
      log(`Failed to add smart folder: ${String(err)}`);
      void vscode.window.showErrorMessage(`Could not add smart folder: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const addSmartFolder = () => smartFolderFlow();

  const openCommitFile = async (item?: FSItem) => {
    const row = (item ?? getSelectedItems(treeView).at(-1))?.virtual;
    if (row?.kind !== 'commitFile') return;
    // A deleted file only exists in the parent commit
    const revision = row.file.status === 'D' ? `${row.commit.sha}^` : row.commit.sha;
    const filePath = row.file.path;
    const uri = buildCommitFileUri({ repoRoot: row.repoRoot, revision, filePath });
    const [, error] = await safePromise(Promise.resolve(vscode.commands.executeCommand('vscode.open', uri, { preview: true })));
    if (error) void vscode.window.showErrorMessage(`Could not open "${filePath}" at commit ${row.commit.sha.slice(0, 7)}: ${error.message}`);
  };

  const copyCommitHash = async (item?: FSItem) => {
    const row = (item ?? getSelectedItems(treeView).at(-1))?.virtual;
    if (row?.kind !== 'commit' && row?.kind !== 'commitFile') return;
    await vscode.env.clipboard.writeText(row.commit.sha);
    void vscode.window.setStatusBarMessage(`Copied commit ${row.commit.sha.slice(0, 7)}`, 3000);
  };

  const copyContributorEmail = async (item?: FSItem) => {
    const row = (item ?? getSelectedItems(treeView).at(-1))?.virtual;
    if (row?.kind !== 'contributor') return;
    await vscode.env.clipboard.writeText(row.contributor.email);
    void vscode.window.setStatusBarMessage(`Copied ${row.contributor.email}`, 3000);
  };

  const excludeContributor = async (item?: FSItem) => {
    const target = item ?? getSelectedItems(treeView).at(-1);
    const row = target?.virtual;
    if (row?.kind !== 'contributor') return;
    let root: FSItem | undefined = target;
    while (root && !root.smartKey) root = root.parent;
    const entry = root && root.rootIndex >= 0 ? Settings.paths[root.rootIndex] : undefined;
    const smart = typeof entry === 'object' && entry ? (entry.smart as Extract<SmartConfig, { kind: 'topContributors' }> | undefined) : undefined;
    if (!root || smart?.kind !== 'topContributors') return;

    const identity = row.contributor.email || row.contributor.names[0];
    if (!identity) return;
    const current = Array.isArray(smart.excludeContributors) ? smart.excludeContributors : [];
    if (current.some((entry) => String(entry).toLowerCase() === identity.toLowerCase())) return;
    const [, error] = await safePromise(
      Promise.resolve(Settings.updatePathConfig(root.rootIndex, { smart: { ...smart, excludeContributors: [...current, identity] } })),
    );
    if (error) {
      void vscode.window.showErrorMessage(`Could not exclude ${identity}: ${error.message}`);
      return;
    }
    log(`Excluded contributor ${identity}`);
    void vscode.window.setStatusBarMessage(`Excluded ${identity}`, 3000);
  };

  const editGitReposFolder = async (rootIndex: number, current: GitReposConfig) => {
    try {
      const title = 'Edit Smart Folder';
      const baseFolder = await vscode.window.showInputBox({
        title,
        prompt: 'Folder that is searched for Git repositories',
        value: current.gitBaseFolders,
        validateInput: (v) => (v.trim() ? undefined : 'Enter a folder.'),
        ignoreFocusOut: true,
      });
      if (baseFolder === undefined) return;
      const depth = await vscode.window.showInputBox({
        title,
        prompt: `How many folder levels to search (0 to ${MAX_GIT_REPOS_DEPTH}, leave empty for ${DEFAULT_GIT_REPOS_DEPTH})`,
        value: typeof current.maxDepth === 'number' ? String(current.maxDepth) : undefined,
        validateInput: (v) =>
          !v.trim() || (Number.isInteger(Number(v)) && Number(v) >= 0 && Number(v) <= MAX_GIT_REPOS_DEPTH)
            ? undefined
            : `Enter a whole number from 0 to ${MAX_GIT_REPOS_DEPTH}, or leave empty.`,
        ignoreFocusOut: true,
      });
      if (depth === undefined) return;

      const { maxDepth: _maxDepth, ...rest } = current;
      const smart: GitReposConfig = { ...rest, gitBaseFolders: baseFolder.trim(), ...(depth.trim() ? { maxDepth: Number(depth) } : {}) };
      if (JSON.stringify(smart) === JSON.stringify(current)) return;
      if (await Settings.updatePathConfig(rootIndex, { smart })) log(`Updated Git repos folder to "${smart.gitBaseFolders}"`);
    } catch (err) {
      log(`Failed to edit Git repos folder: ${String(err)}`);
      void vscode.window.showErrorMessage(`Could not edit the smart folder: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const editSmartFolder = async (item?: FSItem) => {
    const target = item ?? getSelectedItems(treeView).at(-1);
    // The view title button has no item, so it edits the only root when that is a smart folder
    const only =
      !item && Settings.allParsedPaths.length === 1 && (Settings.allParsedPaths[0].smartKey || Settings.allParsedPaths[0].gitRepos)
        ? Settings.allParsedPaths[0]
        : undefined;
    const rootIndex = only?.rootIndex ?? target?.rootIndex ?? -1;
    const isGitRepos = !!Settings.allParsedPaths.find((r) => r.rootIndex === rootIndex)?.gitRepos;
    if (rootIndex < 0 || (!only && !target?.smartKey && !isGitRepos)) return;
    const entry = Settings.paths[rootIndex];
    const current = typeof entry === 'object' && entry ? entry.smart : undefined;
    if (isGitReposConfig(current)) return await editGitReposFolder(rootIndex, current);
    if (!current || !SMART_KINDS.includes(current.kind)) {
      void vscode.window.showWarningMessage('This smart folder has an unknown kind. Fix it in settings.');
      return;
    }
    await smartFolderFlow({ rootIndex, current });
  };

  const editFilteredFolder = async (item?: FSItem) => {
    const target = item ?? getSelectedItems(treeView).at(-1);
    if (!target?.isRoot || target.rootIndex < 0) return;
    try {
      const paths = [...Settings.paths];
      const entry = paths[target.rootIndex];
      if (!entry || (typeof entry === 'object' && entry.smart)) return;
      const base: UserPaths = typeof entry === 'string' ? { basePath: entry } : entry;
      const toList = (value: string | string[] | undefined) => normalizePatterns(([] as string[]).concat(value ?? []));
      const currentInclude = toList(base.include);
      const currentExclude = toList(base.exclude);

      const include = await pickPatterns({ title: 'Edit Filters: include patterns', initial: currentInclude, allowEmpty: true });
      if (!include) return;
      const exclude = await pickPatterns({
        title: 'Edit Filters: exclude patterns',
        initial: currentExclude,
        allowEmpty: true,
      });
      if (!exclude) return;

      const { include: _include, exclude: _exclude, ...rest } = base;
      const updated: UserPaths = {
        ...rest,
        ...(include.length ? { include } : {}),
        ...(exclude.length ? { exclude } : {}),
      };
      // a plain string entry stays a string when no filter was set
      const unchanged = typeof entry === 'string' ? Object.keys(updated).length === 1 : JSON.stringify(updated) === JSON.stringify(entry);
      if (unchanged) return;
      paths[target.rootIndex] = updated;
      if (await Settings.setSettings('paths', paths)) log(`Updated filters of "${target.basePath}"`);
    } catch (err) {
      log(`Failed to edit filters: ${String(err)}`);
      void vscode.window.showErrorMessage(`Could not edit filters: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const editRootName = async (item?: FSItem) => {
    const target = item ?? getSelectedItems(treeView).at(-1);
    if (!target?.isRoot || target.rootIndex < 0 || target.smartKey) return;
    try {
      const entry = Settings.paths[target.rootIndex];
      const rawName = typeof entry === 'object' && entry ? entry.name : undefined;
      const current = rawName ?? Settings.allParsedPaths.find((p) => p.rootIndex === target.rootIndex)?.name ?? '';
      const input = await vscode.window.showInputBox({
        title: 'Edit Name',
        prompt: 'Name shown for this path. Leave empty to use the folder or file name. Variables such as ${workspaceFolderName} are supported.',
        value: current,
        valueSelection: [0, current.length],
        ignoreFocusOut: true,
      });
      if (input === undefined) return;
      const name = input.trim() || undefined;
      if (name === (rawName?.trim() || undefined)) return;
      if (await Settings.updatePathConfig(target.rootIndex, { name })) log(`Renamed "${current}" to "${name ?? '(default)'}"`);
    } catch (err) {
      log(`Failed to edit name: ${String(err)}`);
      void vscode.window.showErrorMessage(`Could not edit name: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const generalCommands = {
    [Commands.Refresh]: () => {
      provider.loadPaths();
      provider.smart.forceAll();
      provider.refresh();
      vscode.window.showInformationMessage('Secondary Explorer refreshed.');
    },
    [Commands.RefreshSmartRoot]: refreshSmartRoot,
    [Commands.OpenCommitFile]: openCommitFile,
    [Commands.ShowMoreCommits]: (item?: FSItem) => item && provider.showMoreCommits(item),
    [Commands.CopyCommitHash]: copyCommitHash,
    [Commands.CopyContributorEmail]: copyContributorEmail,
    [Commands.ExcludeContributor]: excludeContributor,
    [Commands.EditSmartFolder]: editSmartFolder,
    [Commands.EditFilteredFolder]: editFilteredFolder,
    [Commands.SwitchWorktree]: switchWorktree,
    [Commands.SwitchRootWorktree]: switchRootWorktree,
    [Commands.SwitchGitRepo]: switchGitRepo,
    [Commands.SwitchRootGitRepo]: switchRootGitRepo,
    [Commands.EditRootName]: editRootName,
    [Commands.OpenSettings]: openSettings,
    [Commands.PickAndAddToSecondaryExplorer]: pickAndAddToSecondaryExplorer,
    [Commands.AddSmartFolder]: addSmartFolder,
    [Commands.AddToSecondaryExplorer]: addToSecondaryExplorer,
    [Commands.AddSelectedToWorkspace]: addSelectedToWorkspace,
    [Commands.RemovePath]: removePath,
    [Commands.HidePath]: hidePath,
    [Commands.UpdateInvalidPath]: updateInvalidPath,
    [Commands.ExcludeSelected]: excludeSelected,
    [Commands.AssignTagToPaths]: assignTagToPaths,
    [Commands.DeleteTag]: deleteTag,
    [Commands.EditPathTags]: editPathTags,
    [Commands.ChangeRootIcon]: changeRootIcon,
  };

  return generalCommands;
}
