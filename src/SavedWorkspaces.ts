import fsx from 'fs-extra';
import path from 'path';
import * as vscode from 'vscode';
import { Commands } from './constants';
import { Settings } from './Settings';
import { Tags } from './Tags';
import { ParsedCodeWorkspace, workspaceNameFromFile } from './utils/codeWorkspace';
import { log, pathKey } from './utils';
import {
  generateId,
  IncomingWorkspace,
  matchesCurrent,
  MergeResult,
  mergeImported,
  parseSavedWorkspaces,
  SavedWorkspace,
  sameTags,
  serializeSavedWorkspaces,
  stableStringify,
  WORKSPACE_SETTING_KEYS,
  WorkspaceSnapshot,
} from './utils/savedWorkspaces';

const FILE_NAME = 'workspaces.json';
const ACTIVE_KEY = 'secondaryExplorer.activeSavedWorkspace';

const clone = <T>(value: T): T => (value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T));

/**
 * Named snapshots of the Secondary Explorer state (paths, tags and view settings).
 * They live in `<globalStorage>/SecondaryExplorer/workspaces.json` so they can be edited by hand.
 */
export class SavedWorkspaces {
  private static context: vscode.ExtensionContext;
  private static items: SavedWorkspace[] = [];
  private static loadError: string | undefined;
  private static readonly emitter = new vscode.EventEmitter<void>();

  static readonly onDidChange = SavedWorkspaces.emitter.event;

  static get filePath() {
    return path.join(SavedWorkspaces.context.globalStorageUri.fsPath, 'SecondaryExplorer', FILE_NAME);
  }

  static register(context: vscode.ExtensionContext) {
    SavedWorkspaces.context = context;
    SavedWorkspaces.reloadSync();

    const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(path.dirname(SavedWorkspaces.filePath), FILE_NAME));
    const reload = () => void SavedWorkspaces.reload();
    context.subscriptions.push(
      SavedWorkspaces.emitter,
      watcher,
      watcher.onDidChange(reload),
      watcher.onDidCreate(reload),
      watcher.onDidDelete(reload),
    );
  }

  // ---------- Reads ----------

  static list(): readonly SavedWorkspace[] {
    return SavedWorkspaces.items;
  }

  static get(id: string) {
    return SavedWorkspaces.items.find((w) => w.id === id);
  }

  /** Remembered choice from the last save or load. It only decides what a "Save" overwrites. */
  static get activeId(): string | undefined {
    const id = SavedWorkspaces.context.globalState.get<string>(ACTIVE_KEY);
    return id && SavedWorkspaces.get(id) ? id : undefined;
  }

  /** The saved workspace that equals the current state, preferring the one last loaded. */
  static getMatching(current = SavedWorkspaces.capture()): SavedWorkspace | undefined {
    const active = SavedWorkspaces.activeId && SavedWorkspaces.get(SavedWorkspaces.activeId);
    if (active && matchesCurrent(active, current)) return active;
    return SavedWorkspaces.items.find((w) => matchesCurrent(w, current));
  }

  static capture(): WorkspaceSnapshot {
    const settings: WorkspaceSnapshot['settings'] = {};
    for (const key of WORKSPACE_SETTING_KEYS) {
      const value = Settings.getSettings(key);
      if (value !== undefined) settings[key] = clone(value);
    }
    return { paths: clone(Settings.paths) as unknown[], tags: clone(Tags.getRawRecord()), settings };
  }

  static isEmptyState(snapshot = SavedWorkspaces.capture()) {
    return snapshot.paths.length === 0 && Object.keys(snapshot.tags).length === 0;
  }

  // ---------- Writes ----------

  /** Returns false when the file is unreadable, so a hand-edited file is never overwritten by accident. */
  static canWrite(): boolean {
    if (!SavedWorkspaces.loadError) return true;
    void vscode.window
      .showErrorMessage(`Secondary Explorer: ${FILE_NAME} could not be read (${SavedWorkspaces.loadError}). Fix it before saving.`, 'Open File')
      .then((choice) => choice && vscode.commands.executeCommand(Commands.EditSavedWorkspaces));
    return false;
  }

  static async saveNew(name: string): Promise<SavedWorkspace | undefined> {
    if (!SavedWorkspaces.canWrite()) return undefined;
    const workspace: SavedWorkspace = { id: generateId(), name: name.trim(), savedAt: new Date().toISOString(), ...SavedWorkspaces.capture() };
    if (!(await SavedWorkspaces.persist([...SavedWorkspaces.items, workspace]))) return undefined;
    await SavedWorkspaces.setActive(workspace.id);
    return workspace;
  }

  static async overwrite(id: string): Promise<boolean> {
    if (!SavedWorkspaces.canWrite()) return false;
    const next = SavedWorkspaces.items.map((w) => (w.id === id ? { ...w, savedAt: new Date().toISOString(), ...SavedWorkspaces.capture() } : w));
    if (!(await SavedWorkspaces.persist(next))) return false;
    await SavedWorkspaces.setActive(id);
    return true;
  }

  static async rename(id: string, name: string): Promise<boolean> {
    if (!SavedWorkspaces.canWrite()) return false;
    return SavedWorkspaces.persist(SavedWorkspaces.items.map((w) => (w.id === id ? { ...w, name: name.trim() } : w)));
  }

  static async remove(id: string): Promise<boolean> {
    if (!SavedWorkspaces.canWrite()) return false;
    return SavedWorkspaces.persist(SavedWorkspaces.items.filter((w) => w.id !== id));
  }

  /** Applies parsed `.code-workspace` files in one write. Nothing is written when no entry changes. */
  static async importFiles(incoming: IncomingWorkspace[]): Promise<MergeResult | undefined> {
    if (!SavedWorkspaces.canWrite()) return undefined;
    const result = mergeImported(SavedWorkspaces.items, incoming, pathKey);
    if (result.added || result.updated) {
      if (!(await SavedWorkspaces.persist(result.next))) return undefined;
    }
    return result;
  }

  /** Imports the files that parsed and reports the ones that did not. Returns undefined when saving was not possible. */
  static async importParsed(
    parsed: readonly ParsedCodeWorkspace[],
    origin: IncomingWorkspace['origin'],
  ): Promise<(MergeResult & { failed: { file: string; error: string }[] }) | undefined> {
    const incoming: IncomingWorkspace[] = [];
    const failed: { file: string; error: string }[] = [];
    for (const item of parsed) {
      if (item.ok) incoming.push({ file: item.file, name: workspaceNameFromFile(item.file), paths: item.paths, origin });
      else failed.push({ file: item.file, error: item.error });
    }
    const result = await SavedWorkspaces.importFiles(incoming);
    return result && { ...result, failed };
  }

  /** Writes the snapshot to the settings. Only values that differ are written, so the target prompt appears only when needed. */
  static async apply(id: string): Promise<boolean> {
    const workspace = SavedWorkspaces.get(id);
    if (!workspace) return false;

    try {
      const current = SavedWorkspaces.capture();
      if (stableStringify(current.paths) !== stableStringify(workspace.paths)) {
        if (!(await Settings.setSettings('paths', clone(workspace.paths)))) return false;
      }

      for (const key of WORKSPACE_SETTING_KEYS) {
        const value = workspace.settings[key];
        if (value === undefined || stableStringify(current.settings[key]) === stableStringify(value)) continue;
        if (!(await Settings.setSettings(key, clone(value)))) return false;
      }

      if (!sameTags(current.tags, workspace.tags)) {
        const target = await Settings.resolveWriteTarget('tags');
        if (target === undefined) return false;
        if (!(await Tags.replaceAll(clone(workspace.tags), target))) return false;
      }
    } catch (err) {
      log(`Saved workspaces: failed to apply "${workspace.name}": ${String(err)}`);
      vscode.window.showErrorMessage(`Secondary Explorer: could not load "${workspace.name}". ${String(err)}`);
      return false;
    }

    await SavedWorkspaces.setActive(id);
    return true;
  }

  /** Creates the file when missing so the user can open and edit it. */
  static async ensureFile(): Promise<string> {
    if (!(await fsx.pathExists(SavedWorkspaces.filePath))) {
      await fsx.outputFile(SavedWorkspaces.filePath, serializeSavedWorkspaces(SavedWorkspaces.items));
    }
    return SavedWorkspaces.filePath;
  }

  // ---------- Internals ----------

  private static async setActive(id: string | undefined) {
    await SavedWorkspaces.context.globalState.update(ACTIVE_KEY, id);
    SavedWorkspaces.emitter.fire();
  }

  private static async persist(next: SavedWorkspace[]): Promise<boolean> {
    const tmp = `${SavedWorkspaces.filePath}.tmp`;
    try {
      await fsx.outputFile(tmp, serializeSavedWorkspaces(next));
      await fsx.move(tmp, SavedWorkspaces.filePath, { overwrite: true });
      SavedWorkspaces.items = next;
      SavedWorkspaces.emitter.fire();
      return true;
    } catch (err) {
      await fsx.remove(tmp).catch(() => undefined);
      log(`Saved workspaces: failed to write ${FILE_NAME}: ${String(err)}`);
      vscode.window.showErrorMessage(`Secondary Explorer: could not save workspaces. ${String(err)}`);
      return false;
    }
  }

  private static reloadSync() {
    try {
      SavedWorkspaces.accept(fsx.pathExistsSync(SavedWorkspaces.filePath) ? fsx.readFileSync(SavedWorkspaces.filePath, 'utf8') : undefined);
    } catch (err) {
      SavedWorkspaces.loadError = String(err);
      log(`Saved workspaces: failed to read ${FILE_NAME}: ${String(err)}`);
    }
  }

  private static async reload() {
    try {
      const exists = await fsx.pathExists(SavedWorkspaces.filePath);
      SavedWorkspaces.accept(exists ? await fsx.readFile(SavedWorkspaces.filePath, 'utf8') : undefined);
    } catch (err) {
      SavedWorkspaces.loadError = String(err);
      log(`Saved workspaces: failed to read ${FILE_NAME}: ${String(err)}`);
    }
    SavedWorkspaces.emitter.fire();
  }

  /** Keeps the last good list when the file cannot be parsed, so a typo does not empty the view. */
  private static accept(text: string | undefined) {
    if (text === undefined || !text.trim()) {
      SavedWorkspaces.items = [];
      SavedWorkspaces.loadError = undefined;
      return;
    }
    const { workspaces, dropped, error } = parseSavedWorkspaces(text);
    SavedWorkspaces.loadError = error;
    if (error) {
      log(`Saved workspaces: ${FILE_NAME} ignored. ${error}`);
      return;
    }
    if (dropped) log(`Saved workspaces: skipped ${dropped} invalid or duplicate entr${dropped === 1 ? 'y' : 'ies'} in ${FILE_NAME}.`);
    SavedWorkspaces.items = workspaces;
  }
}
