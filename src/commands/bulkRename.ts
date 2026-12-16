import * as fsExtra from 'fs-extra';
import * as path from 'path';
import * as vscode from 'vscode';
import { Commands } from '../constants';
import { isWindows } from '../constants';
import { FSItem } from '../FSItem';
import { Settings } from '../Settings';
import { Tags } from '../Tags';
import { exists, getSelectedItems, log, safePromise } from '../utils';
import {
  BULK_RENAME_PLACEHOLDERS,
  buildRenamePlan,
  classifySelection,
  DEFAULT_BULK_RENAME_PATTERN,
  findNestedSelection,
  makeKey,
  orderForExecution,
  PlanEntry,
  SelectionKind,
  Step,
  validateName,
  validateRenamePlan,
} from '../utils/bulkRename';
import type { UndoManager } from '../UndoManager';

const key = makeKey(isWindows || process.platform === 'darwin');
const MAX_SHOWN_ERRORS = 5;

export interface RenameOutcome {
  succeeded: Array<{ from: string; to: string }>;
  failed: string[];
}

/** Renames files in one `WorkspaceEdit`; falls back to sequential moves if VS Code refuses the edit. */
export async function applyRenames(entries: Array<{ src: string; dest: string }>): Promise<RenameOutcome> {
  const steps = orderForExecution(entries, key, Date.now().toString(36));

  const edit = new vscode.WorkspaceEdit();
  for (const step of steps) {
    edit.renameFile(vscode.Uri.file(step.from), vscode.Uri.file(step.to), { overwrite: false, ignoreIfExists: false });
  }
  const [applied, applyError] = await safePromise(Promise.resolve(vscode.workspace.applyEdit(edit)));
  if (applyError) log(`Bulk rename edit failed: ${applyError.message}`);

  let outcome = await verifyRenames(entries);
  if (!applied && outcome.succeeded.length === 0) {
    await moveSequentially(steps);
    outcome = await verifyRenames(entries);
  }
  return outcome;
}

async function moveSequentially(steps: Step[]) {
  const done: Step[] = [];
  try {
    for (const step of steps) {
      await fsExtra.move(step.from, step.to, { overwrite: false });
      done.push(step);
    }
  } catch (err) {
    log(`Bulk rename failed, rolling back: ${String(err)}`);
    for (const step of done.reverse()) {
      await safePromise(fsExtra.move(step.to, step.from, { overwrite: false }));
    }
  }
}

/** Compares directory listings with the plan so the result never depends on a return value. */
async function verifyRenames(entries: Array<{ src: string; dest: string }>): Promise<RenameOutcome> {
  const listings = new Map<string, Set<string>>();
  const listDir = async (dir: string) => {
    let names = listings.get(dir);
    if (!names) {
      const [list] = await safePromise(fsExtra.readdir(dir));
      names = new Set(list ?? []);
      listings.set(dir, names);
    }
    return names;
  };

  const outcome: RenameOutcome = { succeeded: [], failed: [] };
  for (const entry of entries) {
    const names = await listDir(path.dirname(entry.src));
    const srcIsReused = entries.some((other) => other !== entry && key(other.dest) === key(entry.src));
    const moved = names.has(path.basename(entry.dest)) && (!names.has(path.basename(entry.src)) || srcIsReused);
    if (moved) outcome.succeeded.push({ from: entry.src, to: entry.dest });
    else outcome.failed.push(path.basename(entry.src));
  }
  return outcome;
}

async function resolveKind(items: FSItem[]): Promise<SelectionKind | 'mixed' | 'missing'> {
  const kinds: SelectionKind[] = [];
  for (const item of items) {
    const [stat] = await safePromise(Promise.resolve(vscode.workspace.fs.stat(vscode.Uri.file(item.basePath))));
    if (!stat) {
      void vscode.window.showErrorMessage(`"${path.basename(item.basePath)}" no longer exists. Refresh and try again.`);
      return 'missing';
    }
    kinds.push((stat.type & vscode.FileType.Directory) !== 0 ? 'folder' : 'file');
  }
  const kind = classifySelection(kinds);
  return kind === 'empty' ? 'missing' : kind;
}

export function getBulkRenameCommands(treeView: vscode.TreeView<FSItem>, undoManager: UndoManager) {
  const bulkRenameEntry = async () => {
    try {
      log('Bulk rename');
      const items = getSelectedItems(treeView);
      if (items.length === 0) return;
      if (items.length === 1) {
        await vscode.commands.executeCommand(Commands.RenameEntry, items[0]);
        return;
      }
      if (items.some((i) => i.isRoot || i.isTag)) {
        void vscode.window.showWarningMessage('Root paths and tags cannot be renamed.');
        return;
      }

      const kind = await resolveKind(items);
      if (kind === 'missing') return;
      if (kind === 'mixed') {
        void vscode.window.showWarningMessage('Bulk rename supports only files or only folders, not both.');
        return;
      }

      const sources = items.map((i) => i.basePath);
      const nested = findNestedSelection(sources, key);
      if (nested) {
        void vscode.window.showWarningMessage(
          `"${path.basename(nested.child)}" is inside "${path.basename(nested.parent)}". Select them separately to rename them.`,
        );
        return;
      }

      const requireExtensionInPattern = Settings.bulkRenameRequireExtensionInPattern;
      const options = { kind, requireExtensionInPattern };

      const plan = async (pattern: string): Promise<{ error: string } | { changes: PlanEntry[] }> => {
        const built = buildRenamePlan(sources, pattern, options);
        if (!built.ok) return { error: built.error };

        const existingKeys = new Set<string>();
        for (const entry of built.entries) {
          if (entry.dest !== entry.src && (await exists(entry.dest))) existingKeys.add(key(entry.dest));
        }
        const { changes, errors } = validateRenamePlan(built.entries, { existingKeys, key });
        if (errors.length) {
          const more = errors.length > MAX_SHOWN_ERRORS ? ` (and ${errors.length - MAX_SHOWN_ERRORS} more)` : '';
          return { error: `${errors.slice(0, MAX_SHOWN_ERRORS).join(' ')}${more}` };
        }
        return { changes };
      };

      const pattern = await vscode.window.showInputBox({
        title: `Bulk rename ${items.length} ${kind}s`,
        prompt: `Placeholders: ${BULK_RENAME_PLACEHOLDERS}. Press Enter to rename.`,
        value: DEFAULT_BULK_RENAME_PATTERN,
        ignoreFocusOut: true,
        validateInput: async (input) => {
          const result = await plan(input);
          if ('error' in result) return result.error;
          const built = buildRenamePlan(sources, input, options);
          if (!built.ok) return built.error;
          const first = built.entries[0];
          const dropsExtension = requireExtensionInPattern && kind === 'file' && !/\$\{\s*ext\s*\}/.test(input);
          const hint = dropsExtension ? ' (extension removed, add ${ext} to keep it)' : '';
          const note = result.changes.length === 0 ? ' (no change)' : '';
          return { message: `${first.oldName} ? ${first.newName}${hint}${note}`, severity: vscode.InputBoxValidationSeverity.Info };
        },
      });
      if (pattern === undefined) {
        log('Cancelled');
        return;
      }

      const result = await plan(pattern);
      if ('error' in result) {
        void vscode.window.showWarningMessage(result.error);
        return;
      }
      const { changes } = result;
      if (changes.length === 0) {
        void vscode.window.showInformationMessage('No names would change.');
        return;
      }

      const { succeeded, failed } = await applyRenames(changes);
      for (const rename of succeeded) await Tags.remapPath(rename.from, rename.to);
      if (succeeded.length) undoManager.push({ type: 'bulkRename', items: succeeded });

      if (failed.length) {
        void vscode.window.showErrorMessage(`Renamed ${succeeded.length} of ${changes.length}. Failed: ${failed.join(', ')}.`);
      } else {
        vscode.window.setStatusBarMessage(`Renamed ${succeeded.length} items`, 2000);
      }
      log(`Bulk renamed ${succeeded.length} of ${changes.length} items`);
    } catch (err) {
      log(`Bulk rename failed: ${String(err)}`);
    }
  };

  return { [Commands.BulkRenameEntry]: bulkRenameEntry };
}
