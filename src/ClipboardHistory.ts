import { randomUUID } from 'crypto';
import * as path from 'path';
import * as vscode from 'vscode';
import { Settings } from './Settings';
import { ClipboardEntry, DEFAULT_LIMIT_RECENT, MAX_LIMIT } from './smart/types';
import { log, setContext } from './utils';
import { addClipboardEntry, removeClipboardEntry } from './utils/clipboardHistory';

const STORAGE_KEY = 'secondaryExplorer.clipboardHistory';
const PAUSED_KEY = 'secondaryExplorer.clipboardPaused';
const POLL_MS = 1000;
const SELECTION_DEBOUNCE_MS = 250;

/** Copied text shown by Clipboard History smart folders. VS Code has no clipboard event, so the clipboard is polled. */
export class ClipboardHistory {
  static #state: vscode.Memento | undefined;
  static readonly #emitter = new vscode.EventEmitter<void>();
  static #lastSeen: string | undefined;
  static #reading = false;
  static #configured: { limits: number[] } | undefined;

  /** Fires after the list or the paused state changes. */
  static readonly onDidChange = ClipboardHistory.#emitter.event;

  static init(context: vscode.ExtensionContext) {
    this.#state = context.globalState;
    let selectionTimer: NodeJS.Timeout | undefined;
    const interval = setInterval(() => void this.capture(), POLL_MS);
    context.subscriptions.push(
      this.#emitter,
      { dispose: () => (clearInterval(interval), clearTimeout(selectionTimer)) },
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration('secondaryExplorer.paths')) this.#configured = undefined;
      }),
      vscode.window.onDidChangeWindowState((state) => state.focused && void this.capture()),
      vscode.window.onDidChangeTextEditorSelection(() => {
        clearTimeout(selectionTimer);
        selectionTimer = setTimeout(() => void this.capture(), SELECTION_DEBOUNCE_MS);
      }),
    );
    void setContext(PAUSED_KEY, this.paused);
  }

  /** Copied texts, newest first. */
  static get list(): ClipboardEntry[] {
    return this.#state?.get<ClipboardEntry[]>(STORAGE_KEY, []) ?? [];
  }

  static get paused(): boolean {
    return this.#state?.get<boolean>(PAUSED_KEY, false) ?? false;
  }

  /** Limits of the configured Clipboard History folders; nothing is captured while there are none. */
  static #limits(): number[] {
    this.#configured ??= {
      limits: Settings.paths.flatMap((entry) => {
        const smart = typeof entry === 'object' && entry ? (entry.smart as { kind?: string; limit?: unknown } | undefined) : undefined;
        if (smart?.kind !== 'clipboardHistory') return [];
        const limit = smart.limit;
        return [typeof limit === 'number' && Number.isInteger(limit) && limit >= 1 ? Math.min(limit, MAX_LIMIT) : DEFAULT_LIMIT_RECENT];
      }),
    };
    return this.#configured.limits;
  }

  /** The history never keeps more than the largest `limit` of the configured folders. */
  static get maxItems(): number {
    const limits = this.#limits();
    return limits.length ? Math.max(...limits) : DEFAULT_LIMIT_RECENT;
  }

  static async capture() {
    if (this.#reading || !this.#state || !vscode.window.state.focused || this.paused || !this.#limits().length) return;
    this.#reading = true;
    try {
      const text = await vscode.env.clipboard.readText();
      if (text === this.#lastSeen) return;
      this.#lastSeen = text;
      const current = this.list;
      const next = addClipboardEntry(current, text, this.maxItems, Date.now(), randomUUID, this.#fullFileName(text));
      if (next === current) return;
      await this.#state.update(STORAGE_KEY, next);
      this.#emitter.fire();
    } catch (err) {
      log(`Could not read the clipboard: ${String(err)}`);
    } finally {
      this.#reading = false;
    }
  }

  /** The name of an open file whose whole content is `text`, so a copied file can be recognised. */
  static #fullFileName(text: string): string | undefined {
    const normalize = (value: string) => value.replace(/\r\n/g, '\n');
    const wanted = normalize(text);
    const editors = [vscode.window.activeTextEditor, ...vscode.window.visibleTextEditors].filter((e): e is vscode.TextEditor => !!e);
    for (const { document } of editors) {
      if (document.isUntitled || document.uri.scheme === 'output') continue;
      const name = path.posix.basename(document.uri.path);
      // Compare sizes first so large unrelated files are not read
      if (name && document.offsetAt(new vscode.Position(document.lineCount, 0)) >= wanted.length && normalize(document.getText()) === wanted) return name;
    }
    return undefined;
  }

  /** Stops the extension's own clipboard writes from being recorded again (and moved to the top). */
  static markSeen(text: string) {
    this.#lastSeen = text;
  }

  static async remove(id: string) {
    await this.#state?.update(STORAGE_KEY, removeClipboardEntry(this.list, id));
    this.#emitter.fire();
  }

  static async clear() {
    await this.#state?.update(STORAGE_KEY, []);
    this.#emitter.fire();
  }

  static async setPaused(paused: boolean) {
    if (!paused) {
      // Whatever was copied while paused stays out of the history
      this.#lastSeen = await vscode.env.clipboard.readText();
    }
    await this.#state?.update(PAUSED_KEY, paused);
    await setContext(PAUSED_KEY, paused);
    this.#emitter.fire();
  }
}
