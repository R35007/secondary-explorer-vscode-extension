import * as fsExtra from 'fs-extra';
import * as path from 'path';
import * as vscode from 'vscode';
import { Commands } from '../constants';
import { Settings } from '../Settings';
import { Tags } from '../Tags';
import { PathPair, UndoAction, UndoManager, UndoStackKind } from '../UndoManager';
import { exists, log, pathKey } from '../utils';
import { formatRelativeTime } from '../utils/details';
import { applyRenames } from './bulkRename';

const trash = require('trash').default;

const verb = (kind: UndoStackKind) => (kind === 'undo' ? 'Undo' : 'Redo');

/** The pairs to move so the action is reverted (`undo`) or applied again (`redo`). */
const movesFor = (pairs: PathPair[], kind: UndoStackKind) => pairs.map((p) => (kind === 'undo' ? { src: p.to, dest: p.from } : { src: p.from, dest: p.to }));

async function hasContent(target: string): Promise<boolean> {
  const stat = await fsExtra.stat(target);
  if (!stat.isDirectory()) return stat.size > 0;
  for (const child of await fsExtra.readdir(target)) {
    if (await hasContent(path.join(target, child))) return true;
  }
  return false;
}

/** Items the user may have changed since go to the trash unless the delete setting says permanent; empty ones are just removed. */
async function removeItem(target: string) {
  if (Settings.deleteBehavior === 'permanent' || !(await hasContent(target))) {
    await fsExtra.remove(target);
  } else {
    await trash([target]);
  }
}

async function firstProblem(sources: string[], destinations: string[]): Promise<string | undefined> {
  for (const source of sources) {
    if (!(await exists(source))) return `"${path.basename(source)}" no longer exists`;
  }
  for (const destination of destinations) {
    if (await exists(destination)) return `"${path.basename(destination)}" already exists`;
  }
  return undefined;
}

/** A rename that only changes case "exists" at its own destination on case-insensitive file systems. */
const destinationsOf = (moves: Array<{ src: string; dest: string }>) => moves.filter((m) => pathKey(m.src) !== pathKey(m.dest)).map((m) => m.dest);

/** Checks nothing has changed under the entry so that an undo or redo never half-applies. */
async function preflight(action: UndoAction, kind: UndoStackKind): Promise<string | undefined> {
  const undo = kind === 'undo';
  switch (action.type) {
    case 'move':
    case 'rename': {
      const pairs = action.type === 'move' ? action.items : [{ from: action.oldPath, to: action.newPath }];
      const moves = movesFor(pairs, kind);
      return firstProblem(
        moves.map((m) => m.src),
        destinationsOf(moves),
      );
    }
    case 'bulkRename':
      // Names can be swapped, so destinations may legitimately exist
      return firstProblem(
        movesFor(action.items, kind).map((m) => m.src),
        [],
      );
    case 'copy':
      return undo
        ? firstProblem(
            action.items.map((i) => i.to),
            [],
          )
        : firstProblem(
            action.items.map((i) => i.from),
            action.items.map((i) => i.to),
          );
    case 'create':
      return undo ? firstProblem([action.createdRoot], []) : firstProblem([], [action.path]);
  }
}

/** Applies the action and returns the names of the items that could not be processed. */
async function apply(action: UndoAction, kind: UndoStackKind): Promise<string[]> {
  const undo = kind === 'undo';
  const failed: string[] = [];
  const attempt = async (name: string, work: () => Promise<unknown>) => {
    try {
      await work();
    } catch (err) {
      log(`${verb(kind)} failed for ${name}: ${String(err)}`);
      failed.push(path.basename(name));
    }
  };

  switch (action.type) {
    case 'move':
    case 'rename': {
      const pairs = action.type === 'move' ? action.items : [{ from: action.oldPath, to: action.newPath }];
      for (const { src, dest } of movesFor(pairs, kind)) {
        await attempt(src, async () => {
          await fsExtra.move(src, dest, { overwrite: false });
          await Tags.remapPath(src, dest);
        });
      }
      break;
    }
    case 'bulkRename': {
      const { succeeded, failed: renameFailed } = await applyRenames(movesFor(action.items, kind));
      for (const rename of succeeded) await Tags.remapPath(rename.from, rename.to);
      failed.push(...renameFailed);
      break;
    }
    case 'copy':
      for (const item of action.items) {
        await attempt(item.to, () => (undo ? removeItem(item.to) : fsExtra.copy(item.from, item.to, { overwrite: false, errorOnExist: true })));
      }
      break;
    case 'create':
      await attempt(action.path, async () => {
        if (undo) return removeItem(action.createdRoot);
        if (action.kind === 'folder') return fsExtra.ensureDir(action.path);
        await fsExtra.ensureDir(path.dirname(action.path));
        return fsExtra.ensureFile(action.path);
      });
      break;
  }
  return failed;
}

interface HistoryItem extends vscode.QuickPickItem {
  stack?: UndoStackKind;
  steps?: number;
}

export function getUndoCommands(undoManager: UndoManager) {
  let busy = false;

  const step = async (kind: UndoStackKind): Promise<boolean> => {
    const entry = undoManager.peek(kind);
    if (!entry) {
      vscode.window.setStatusBarMessage(`Nothing to ${kind}`, 1500);
      return false;
    }

    const problem = await preflight(entry.action, kind);
    if (problem) {
      void vscode.window.showWarningMessage(`Cannot ${kind} "${entry.label}": ${problem}.`);
      return false;
    }

    const failed = await apply(entry.action, kind);
    if (failed.length) {
      undoManager.discard(kind);
      void vscode.window.showErrorMessage(`${verb(kind)} failed for: ${failed.join(', ')}.`);
      return false;
    }

    if (kind === 'undo') undoManager.undo();
    else undoManager.redo();
    vscode.window.setStatusBarMessage(`${verb(kind)}: ${entry.label}`, 2000);
    log(`${verb(kind)} completed: ${entry.label}`);
    return true;
  };

  /** Rapid key presses and quick-pick picks must not interleave file operations. */
  const run = async (kind: UndoStackKind, steps = 1) => {
    if (busy) return;
    busy = true;
    try {
      for (let i = 0; i < steps; i++) {
        if (!(await step(kind))) break;
      }
    } catch (err) {
      log(`${verb(kind)} failed: ${String(err)}`);
    } finally {
      busy = false;
    }
  };

  const undoEntry = () => run('undo');
  const redoEntry = () => run('redo');

  const showOperationHistory = async () => {
    const { undo, redo } = undoManager.history();
    if (!undo.length && !redo.length) {
      vscode.window.setStatusBarMessage('No operations to show', 1500);
      return;
    }

    const now = Date.now();
    const separator = (label: string): HistoryItem => ({ label, kind: vscode.QuickPickItemKind.Separator });
    // `steps` is how many entries must be undone or redone to reach the picked one
    const toItem = (stack: UndoStackKind, entry: { label: string; timestamp: number }, index: number): HistoryItem => ({
      label: entry.label,
      description: formatRelativeTime(entry.timestamp, now, vscode.env.language),
      stack,
      steps: index + 1,
    });

    const items: HistoryItem[] = [];
    if (redo.length) {
      items.push(separator('Undone: pick to redo up to here'), ...redo.map((entry, i) => toItem('redo', entry, i)).reverse());
    }
    if (undo.length) {
      items.push(separator('Done: pick to undo back to here'), ...undo.map((entry, i) => toItem('undo', entry, i)));
    }

    const picked = await vscode.window.showQuickPick(items, { title: 'Operation History', placeHolder: 'Select an operation to go back or forward to it' });
    if (picked?.stack && picked.steps) await run(picked.stack, picked.steps);
  };

  return {
    [Commands.UndoEntry]: undoEntry,
    [Commands.RedoEntry]: redoEntry,
    [Commands.ShowOperationHistory]: showOperationHistory,
  };
}
