import * as vscode from 'vscode';
import { normalizePath } from './utils';

const STORAGE_KEY = 'secondaryExplorer.recentFiles';
// Same cap as VS Code's own editor history
const MAX_RECENT_FILES = 200;

export class RecentFiles {
  static #state: vscode.Memento | undefined;
  static readonly #emitter = new vscode.EventEmitter<void>();

  /** Fires after the list changes, so smart folders based on it can refresh. */
  static readonly onDidChange = RecentFiles.#emitter.event;

  static init(context: vscode.ExtensionContext) {
    this.#state = context.workspaceState;
    context.subscriptions.push(this.#emitter);
  }

  /** Recently opened file paths, most recent first. */
  static get list(): string[] {
    return this.#state?.get<string[]>(STORAGE_KEY, []) ?? [];
  }

  static async add(filePath: string) {
    const normalized = normalizePath(filePath);
    const next = [filePath, ...this.list.filter((p) => normalizePath(p) !== normalized)].slice(0, MAX_RECENT_FILES);
    await this.#state?.update(STORAGE_KEY, next);
    this.#emitter.fire();
  }

  static async remove(filePath: string) {
    const normalized = normalizePath(filePath);
    await this.#state?.update(
      STORAGE_KEY,
      this.list.filter((p) => normalizePath(p) !== normalized),
    );
    this.#emitter.fire();
  }
}
