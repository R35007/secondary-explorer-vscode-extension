import * as path from 'path';

export interface PathPair {
  from: string;
  to: string;
}

export type UndoAction =
  | { type: 'move'; items: PathPair[] }
  | { type: 'copy'; items: PathPair[] }
  | { type: 'rename'; oldPath: string; newPath: string }
  | { type: 'bulkRename'; items: PathPair[] }
  /** `createdRoot` is the topmost file or folder the operation created, so undo also removes parent folders it made. */
  | { type: 'create'; kind: 'file' | 'folder'; path: string; createdRoot: string };

export interface UndoEntry {
  action: UndoAction;
  label: string;
  timestamp: number;
}

export type UndoStackKind = 'undo' | 'redo';

export const DEFAULT_UNDO_DEPTH = 20;
export const MAX_UNDO_DEPTH = 100;

const quoted = (p: string) => `"${path.basename(p)}"`;
const countLabel = (items: PathPair[], pick: (item: PathPair) => string) =>
  items.length === 1 ? quoted(pick(items[0])) : `${items.length} items`;
const targetFolder = (items: PathPair[]) => path.basename(path.dirname(items[0].to)) || path.dirname(items[0].to);

/** A short sentence for the history quick pick, such as `Moved 3 items to docs`. */
export function describeAction(action: UndoAction): string {
  switch (action.type) {
    case 'move':
      return `Moved ${countLabel(action.items, (i) => i.to)} to ${targetFolder(action.items)}`;
    case 'copy':
      return `Copied ${countLabel(action.items, (i) => i.to)} to ${targetFolder(action.items)}`;
    case 'rename':
      return `Renamed ${quoted(action.oldPath)} to ${quoted(action.newPath)}`;
    case 'bulkRename':
      return `Renamed ${action.items.length} items`;
    case 'create':
      return `Created ${action.kind} ${quoted(action.path)}`;
  }
}

/** Keeps the entries that can be undone and redone. Applying an entry is up to the caller. */
export class UndoManager {
  private undoStack: UndoEntry[] = [];
  private redoStack: UndoEntry[] = [];
  private listeners = new Set<() => void>();

  constructor(private readonly getMaxDepth: () => number = () => DEFAULT_UNDO_DEPTH) {}

  get canUndo() {
    return this.undoStack.length > 0;
  }

  get canRedo() {
    return this.redoStack.length > 0;
  }

  /** Records a new operation. Anything that could be redone no longer applies. */
  push(action: UndoAction, now: number = Date.now()) {
    this.undoStack.push({ action, label: describeAction(action), timestamp: now });
    this.redoStack = [];
    this.trim();
    this.fire();
  }

  peek(kind: UndoStackKind): UndoEntry | undefined {
    const stack = kind === 'undo' ? this.undoStack : this.redoStack;
    return stack[stack.length - 1];
  }

  /** Moves the newest undo entry to the redo stack. Call it once the entry has been reverted. */
  undo(): UndoEntry | undefined {
    const entry = this.undoStack.pop();
    if (entry) {
      this.redoStack.push(entry);
      this.fire();
    }
    return entry;
  }

  /** Moves the newest redo entry back to the undo stack. Call it once the entry has been reapplied. */
  redo(): UndoEntry | undefined {
    const entry = this.redoStack.pop();
    if (entry) {
      this.undoStack.push(entry);
      this.trim();
      this.fire();
    }
    return entry;
  }

  /** Drops the newest entry of a stack, for an entry that can no longer be applied. */
  discard(kind: UndoStackKind) {
    const removed = (kind === 'undo' ? this.undoStack : this.redoStack).pop();
    if (removed) this.fire();
  }

  /** Entries of both stacks, newest first. */
  history(): { undo: UndoEntry[]; redo: UndoEntry[] } {
    return { undo: [...this.undoStack].reverse(), redo: [...this.redoStack].reverse() };
  }

  clear() {
    if (!this.undoStack.length && !this.redoStack.length) return;
    this.undoStack = [];
    this.redoStack = [];
    this.fire();
  }

  onDidChange(listener: () => void): { dispose(): void } {
    this.listeners.add(listener);
    return { dispose: () => this.listeners.delete(listener) };
  }

  private trim() {
    const max = Math.max(1, Math.floor(this.getMaxDepth()) || DEFAULT_UNDO_DEPTH);
    if (this.undoStack.length > max) this.undoStack.splice(0, this.undoStack.length - max);
    if (this.redoStack.length > max) this.redoStack.splice(0, this.redoStack.length - max);
  }

  private fire() {
    for (const listener of [...this.listeners]) listener();
  }
}
