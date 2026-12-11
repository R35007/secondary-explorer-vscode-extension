import * as vscode from 'vscode';
import { normalizePath } from './utils';

const STORAGE_KEY = 'secondaryExplorer.recentFiles';
// Same cap as VS Code's own editor history
const MAX_RECENT_FILES = 200;

export class RecentFiles {
  static #state: vscode.Memento | undefined;

  static init(context: vscode.ExtensionContext) {
    this.#state = context.workspaceState;
  }

  /** Recently opened file paths, most recent first. */
  static get list(): string[] {
    return this.#state?.get<string[]>(STORAGE_KEY, []) ?? [];
  }

  static add(filePath: string) {
    const normalized = normalizePath(filePath);
    const next = [filePath, ...this.list.filter((p) => normalizePath(p) !== normalized)].slice(0, MAX_RECENT_FILES);
    return this.#state?.update(STORAGE_KEY, next);
  }

  static remove(filePath: string) {
    const normalized = normalizePath(filePath);
    return this.#state?.update(
      STORAGE_KEY,
      this.list.filter((p) => normalizePath(p) !== normalized),
    );
  }
}
