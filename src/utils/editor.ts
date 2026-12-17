import * as vscode from 'vscode';
import { FSItem } from '../FSItem';
import { normalizePatterns, validatePattern } from './filteredFolder';
import { normalizePath } from './path';

export function getSelectedItems(treeView: vscode.TreeView<FSItem>) {
  // Helper to filter unique items by fullPath
  function uniqueByFullPath(items: readonly FSItem[]): FSItem[] {
    const seen = new Set<string>();
    return items.filter((item) => {
      const key = item.smartKey ?? normalizePath(item.basePath).toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  // If nothing passed, use selection
  if (treeView.selection && treeView.selection.length > 0) {
    return uniqueByFullPath(treeView.selection.filter((s) => !!s && !s.isMessage));
  }
  return [];
}
export function setContext(key: string, value: any) {
  return vscode.commands.executeCommand('setContext', key, value);
}
export function getWorkspaceFolderIndex(fsPath: string): number | undefined {
  const uri = vscode.Uri.file(fsPath);
  const folder = vscode.workspace.getWorkspaceFolder(uri);
  if (!folder) return undefined; // Path is outside all workspace folders
  const index = vscode.workspace.workspaceFolders?.findIndex((f) => f.uri.toString() === folder.uri.toString());
  return index;
}
let pendingSaveTarget: Promise<vscode.ConfigurationTarget | undefined> | undefined;

/** Callers that ask while the prompt is already open share its single answer instead of stacking more prompts. */
export function getSettingSaveTarget(): Promise<vscode.ConfigurationTarget | undefined> {
  pendingSaveTarget ??= (async () => {
    try {
      const choice = await vscode.window.showInformationMessage(
        'Secondary Explorer Settings',
        {
          modal: true,
          detail: `Where should this change be saved?
              You can skip this prompt with the "secondaryExplorer.saveTarget" setting.
              Settings already defined in your workspace are always updated there.`,
        },
        'User (Global)',
        'Workspace',
      );

      if (!choice) return undefined;
      return choice === 'Workspace' ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global;
    } finally {
      pendingSaveTarget = undefined;
    }
  })();
  return pendingSaveTarget;
}

export async function pickTags(existingTags: string[], preSelectedTags: string[] = []): Promise<string[] | undefined> {
  const quickPick = vscode.window.createQuickPick();
  quickPick.canSelectMany = true;
  quickPick.ignoreFocusOut = true;
  quickPick.title = 'Manage Tags';
  quickPick.placeholder = 'Select tags or type to create a new one...';

  const updateItems = (filterValue: string = '') => {
    // 1. Track currently checked labels to preserve selection state
    const currentSelected = new Set(quickPick.selectedItems.map((i) => i.label));
    const normalizedFilter = filterValue.toLowerCase().trim();

    // 2. Build the full list (Always include all existing tags)
    const allItems: vscode.QuickPickItem[] = existingTags.map((label) => ({
      label,
      alwaysShow: true, // This is the secret property to bypass filtering
      picked: currentSelected.has(label),
    }));

    // 3. Add "New Tag" at the top if unique
    const tagExists = existingTags.some((t) => t.toLowerCase() === normalizedFilter);
    if (normalizedFilter && !tagExists) {
      allItems.unshift({
        label: filterValue.trim(),
        description: '(New Tag)',
        alwaysShow: true,
      });
    }

    quickPick.items = allItems;

    // 4. Force the selection state (including auto-checking the new input)
    quickPick.selectedItems = allItems.filter(
      (i) => currentSelected.has(i.label) || (i.label.toLowerCase() === normalizedFilter && i.description === '(New Tag)'),
    );
  };

  // Initial load
  const initialItems = existingTags.map((label) => ({ label, alwaysShow: true }));
  quickPick.items = initialItems;
  quickPick.selectedItems = initialItems.filter((i) => preSelectedTags.includes(i.label));

  quickPick.onDidChangeValue((value) => updateItems(value));

  return new Promise<string[] | undefined>((resolve) => {
    let resolved = false;

    quickPick.onDidAccept(() => {
      resolved = true;
      const selectedLabels = quickPick.selectedItems.map((item) => item.label);

      // Case-insensitive deduplication
      const uniqueMap = new Map<string, string>();
      selectedLabels.forEach((label) => {
        const key = label.toLowerCase();
        if (!uniqueMap.has(key)) uniqueMap.set(key, label);
      });

      resolve(Array.from(uniqueMap.values()));
      quickPick.hide();
    });

    quickPick.onDidHide(() => {
      if (!resolved) resolve(undefined);
      quickPick.dispose();
    });

    quickPick.show();
  });
}

export interface PickPatternsOptions {
  title: string;
  /** Patterns that start in the list, all checked. */
  initial?: string[];
  /** Allow confirming with no pattern, e.g. to clear a filter. */
  allowEmpty?: boolean;
}

/**
 * Lets the user build a list of glob patterns: type one and press Enter to add it, uncheck one to drop it,
 * press Enter on an empty input (or OK) to confirm. Resolves undefined when cancelled.
 */
export function pickPatterns({ title, initial = [], allowEmpty = false }: PickPatternsOptions): Promise<string[] | undefined> {
  const quickPick = vscode.window.createQuickPick<vscode.QuickPickItem>();
  quickPick.canSelectMany = true;
  quickPick.ignoreFocusOut = true;
  quickPick.title = title;
  const basePlaceholder = 'Type a glob such as *.md or **/*.test.tsx, then press Enter to add it';
  const confirmHint = allowEmpty ? 'Press Enter on an empty box to confirm' : 'Press Enter on an empty box to continue';
  const hintFor = (count: number) => (count || allowEmpty ? `${basePlaceholder}. ${confirmHint}` : basePlaceholder);

  let patterns = normalizePatterns(initial);
  let checked = new Set(patterns);
  let updating = false;

  const refresh = () => {
    updating = true;
    const items = patterns.map((label) => ({ label, alwaysShow: true }));
    quickPick.items = items;
    quickPick.selectedItems = items.filter((item) => checked.has(item.label));
    quickPick.placeholder = hintFor(checked.size);
    updating = false;
  };
  refresh();

  quickPick.onDidChangeSelection((selection) => {
    if (!updating) checked = new Set(selection.map((item) => item.label));
  });

  return new Promise<string[] | undefined>((resolve) => {
    let resolved = false;

    quickPick.onDidAccept(() => {
      const typed = quickPick.value.trim();
      if (typed) {
        const error = validatePattern(typed);
        if (error) {
          void vscode.window.showWarningMessage(error);
          return;
        }
        if (!patterns.includes(typed)) patterns = [...patterns, typed];
        checked.add(typed);
        quickPick.value = '';
        refresh();
        return;
      }
      if (!checked.size && !allowEmpty) {
        void vscode.window.showWarningMessage('Add at least one pattern before continuing.');
        return;
      }
      resolved = true;
      resolve(patterns.filter((p) => checked.has(p)));
      quickPick.hide();
    });

    quickPick.onDidHide(() => {
      if (!resolved) resolve(undefined);
      quickPick.dispose();
    });

    quickPick.show();
  });
}

export async function pickPaths(
  parsedPaths: Array<{ name?: string; basePath: string; description?: unknown; displayPath?: string }>,
  tags: string | string[],
  getPathTags: (basePath: string) => string[],
) {
  const tagList = Array.isArray(tags) ? tags : [tags];
  const displayTag = tagList.join(', ');

  const items = parsedPaths.map((p) => {
    const pathTags = getPathTags(p.basePath);

    // Check if ALL provided tags are already present in this path
    const hasAllTags = tagList.every((t) => pathTags.includes(t));

    return {
      label: p.name || 'Unnamed Path',
      description: p.displayPath ?? p.basePath,
      detail: typeof p.description === 'string' ? p.description : undefined,
      picked: hasAllTags,
      basePath: p.basePath,
    };
  });

  const selections = await vscode.window.showQuickPick(items, {
    canPickMany: true,
    title: `Assign Tag: ${displayTag}`,
    placeHolder: `Select paths to include these tags`,
  });

  return selections ? [...new Set(selections.map((s) => s.basePath))] : null;
}
