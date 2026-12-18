import fsx from 'fs-extra';
import path from 'path';
import * as vscode from 'vscode';
import { Commands } from './constants';
import { Settings, type UserPaths } from './Settings';
import { Tags } from './Tags';
import { ParsedCodeWorkspace, workspaceNameFromFile } from './utils/codeWorkspace';
import { log, pathKey } from './utils';
import {
  generateId,
  IncomingWorkspace,
  isSameState,
  matchesCurrent,
  MergeResult,
  mergeImported,
  parseSavedWorkspaces,
  SavedWorkspace,
  sameTags,
  removePathAt,
  replacePathAt,
  serializeSavedWorkspaces,
  stableStringify,
  WORKSPACE_SETTING_KEYS,
  WorkspaceSnapshot,
} from './utils/savedWorkspaces';

const FILE_NAME = 'workspaces.json';
const ACTIVE_KEY = 'secondaryExplorer.activeSavedWorkspace';
const AUTO_SAVE_DELAY_MS = 300;
const AUTO_SAVE_KEYS: string[] = ['paths', 'tags', ...WORKSPACE_SETTING_KEYS];

const clone = <T>(value: T): T => (value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T));

/**
 * Named snapshots of the Secondary Explorer state (paths, tags and view settings).
 * They live in `<globalStorage>/SecondaryExplorer/workspaces.json` so they can be edited by hand.
 *
 * The active entry and the settings are kept in sync both ways. Changes made in the settings are written to the
 * active entry, while a change to the active entry in the file is applied to the settings and wins over them.
 */
export class SavedWorkspaces {
  private static context: vscode.ExtensionContext;
  private static items: SavedWorkspace[] = [];
  private static loadError: string | undefined;
  private static applying = false;
  private static reloadQueue: Promise<void> = Promise.resolve();
  private static autoSaveTimer: NodeJS.Timeout | undefined;
  private static autoSaveKeys = new Set<string>();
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
      vscode.workspace.onDidChangeConfiguration((e) => {
        const affected = AUTO_SAVE_KEYS.filter((key) => e.affectsConfiguration(`secondaryExplorer.${key}`));
        if (affected.length) SavedWorkspaces.scheduleAutoSave(affected);
      }),
      { dispose: () => clearTimeout(SavedWorkspaces.autoSaveTimer) },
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
    SavedWorkspaces.reportLoadError();
    return false;
  }

  private static reportLoadError() {
    void vscode.window
      .showErrorMessage(`Secondary Explorer: ${FILE_NAME} could not be read (${SavedWorkspaces.loadError}). Fix it before saving.`, 'Open File')
      .then((choice) => choice && vscode.commands.executeCommand(Commands.EditSavedWorkspaces));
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

  /** Removes one path from a saved workspace. An active workspace is applied to the settings right away. */
  static async removePath(id: string, index: number, entry: unknown): Promise<boolean> {
    if (!SavedWorkspaces.canWrite()) return false;
    const next = removePathAt(SavedWorkspaces.items, id, index, entry);
    if (!next) {
      log(`Saved workspaces: the path at ${index} changed, nothing was removed.`);
      SavedWorkspaces.emitter.fire();
      return false;
    }
    if (!(await SavedWorkspaces.persist(next))) return false;
    if (SavedWorkspaces.activeId === id) await SavedWorkspaces.syncActiveToSettings();
    return true;
  }

  /** Replaces one path of a saved workspace. An active workspace is applied to the settings right away. */
  static async replacePath(id: string, index: number, entry: unknown, replacement: unknown): Promise<boolean> {
    if (!SavedWorkspaces.canWrite()) return false;
    const next = replacePathAt(SavedWorkspaces.items, id, index, entry, replacement);
    if (!next) {
      log(`Saved workspaces: the path at ${index} changed, nothing was updated.`);
      SavedWorkspaces.emitter.fire();
      return false;
    }
    if (!(await SavedWorkspaces.persist(next))) return false;
    if (SavedWorkspaces.activeId === id) await SavedWorkspaces.syncActiveToSettings();
    return true;
  }

  /** Applies parsed `.code-workspace` files in one write. Nothing is written when no entry changes. */
  static async importFiles(incoming: IncomingWorkspace[]): Promise<MergeResult | undefined> {
    if (!SavedWorkspaces.canWrite()) return undefined;
    const result = mergeImported(SavedWorkspaces.items, incoming, pathKey, new Date().toISOString());
    if (result.added || result.updated) {
      if (!(await SavedWorkspaces.persist(result.next))) return undefined;
      if (result.updated) await SavedWorkspaces.syncActiveToSettings();
    }
    return result;
  }

  /** Imports the files that parsed and reports the ones that did not. Returns undefined when saving was not possible. */
  static async importParsed(
    parsed: readonly ParsedCodeWorkspace[],
  ): Promise<(MergeResult & { failed: { file: string; error: string }[] }) | undefined> {
    const incoming: IncomingWorkspace[] = [];
    const failed: { file: string; error: string }[] = [];
    for (const item of parsed) {
      if (item.ok) incoming.push({ file: item.file, name: workspaceNameFromFile(item.file), paths: item.paths, origin: 'import' });
      else failed.push({ file: item.file, error: item.error });
    }
    const result = await SavedWorkspaces.importFiles(incoming);
    return result && { ...result, failed };
  }

  /** Writes the snapshot to the settings. Only values that differ are written, so the target prompt appears only when needed. */
  static async apply(id: string): Promise<boolean> {
    const workspace = SavedWorkspaces.get(id);
    if (!workspace) return false;

    SavedWorkspaces.cancelAutoSave();
    SavedWorkspaces.applying = true;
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
    } finally {
      SavedWorkspaces.applying = false;
    }

    await SavedWorkspaces.setActive(id);
    return true;
  }

  /**
   * Starts a new unsaved (untitled) workspace: the saved entry is deselected, the paths, tags and view settings
   * are reset and `entry` becomes the only path. The result lives in the VS Code settings only until it is saved.
   */
  static async startUntitled(entry: string | UserPaths, target: vscode.ConfigurationTarget): Promise<boolean> {
    SavedWorkspaces.cancelAutoSave();
    SavedWorkspaces.applying = true;
    try {
      // Deselect first so none of the writes below are saved into the previous entry
      await SavedWorkspaces.setActive(undefined);
      await Settings.setSettings('paths', [entry], target);
      if (!(await Tags.replaceAll({}, target))) return false;
      for (const key of WORKSPACE_SETTING_KEYS) {
        const { globalValue, workspaceValue } = Settings.inspectScoped(key);
        if (globalValue !== undefined) await Settings.writeScoped(key, undefined, vscode.ConfigurationTarget.Global);
        if (workspaceValue !== undefined) await Settings.writeScoped(key, undefined, vscode.ConfigurationTarget.Workspace);
      }
      return true;
    } catch (err) {
      log(`Saved workspaces: failed to start an untitled workspace: ${String(err)}`);
      vscode.window.showErrorMessage(`Secondary Explorer: could not open the path. ${String(err)}`);
      return false;
    } finally {
      SavedWorkspaces.applying = false;
    }
  }

  /** Makes the settings match the active entry, because the saved workspaces file wins over the settings. */
  static async syncActiveToSettings(): Promise<void> {
    const id = SavedWorkspaces.activeId;
    const workspace = id && SavedWorkspaces.get(id);
    if (!workspace || matchesCurrent(workspace, SavedWorkspaces.capture())) return;
    log(`Saved workspaces: applying "${workspace.name}" to the settings.`);
    await SavedWorkspaces.apply(workspace.id);
  }


  /** Creates the file when missing so the user can open and edit it. */
  static async ensureFile(): Promise<string> {
    if (!(await fsx.pathExists(SavedWorkspaces.filePath))) {
      await fsx.outputFile(SavedWorkspaces.filePath, serializeSavedWorkspaces(SavedWorkspaces.items));
    }
    return SavedWorkspaces.filePath;
  }

  // ---------- Internals ----------

  private static cancelAutoSave() {
    clearTimeout(SavedWorkspaces.autoSaveTimer);
    SavedWorkspaces.autoSaveTimer = undefined;
    SavedWorkspaces.autoSaveKeys.clear();
  }

  /** Settings changes made while an entry is active are written to it. Nothing happens without an active entry. */
  private static scheduleAutoSave(keys: string[]) {
    if (SavedWorkspaces.applying || !SavedWorkspaces.activeId) return;
    keys.forEach((key) => SavedWorkspaces.autoSaveKeys.add(key));
    clearTimeout(SavedWorkspaces.autoSaveTimer);
    SavedWorkspaces.autoSaveTimer = setTimeout(() => void SavedWorkspaces.autoSave(), AUTO_SAVE_DELAY_MS);
  }

  private static async autoSave() {
    const keys = SavedWorkspaces.autoSaveKeys;
    SavedWorkspaces.autoSaveTimer = undefined;
    SavedWorkspaces.autoSaveKeys = new Set();

    const id = SavedWorkspaces.activeId;
    const workspace = id && SavedWorkspaces.get(id);
    if (!workspace || SavedWorkspaces.applying) return;

    // A view setting the entry does not store yet is added when the user changes it
    const addsSetting = WORKSPACE_SETTING_KEYS.some((key) => keys.has(key) && workspace.settings[key] === undefined);
    if (!addsSetting && matchesCurrent(workspace, SavedWorkspaces.capture())) return;
    if (!SavedWorkspaces.canWrite()) return;

    const file = vscode.Uri.file(SavedWorkspaces.filePath).fsPath;
    if (vscode.workspace.textDocuments.some((doc) => doc.isDirty && doc.uri.fsPath === file)) {
      log(`Saved workspaces: ${FILE_NAME} has unsaved edits, so "${workspace.name}" was not updated from the settings.`);
      return;
    }
    await SavedWorkspaces.overwrite(workspace.id);
  }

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

  /** Runs one reload at a time, because a single save raises several watcher events that would otherwise each apply the file and prompt. */
  private static reload(): Promise<void> {
    SavedWorkspaces.reloadQueue = SavedWorkspaces.reloadQueue.then(() => SavedWorkspaces.doReload()).catch((err) => log(`Saved workspaces: reload failed: ${String(err)}`));
    return SavedWorkspaces.reloadQueue;
  }

  private static async doReload() {
    const activeBefore = SavedWorkspaces.activeEntry();
    try {
      const exists = await fsx.pathExists(SavedWorkspaces.filePath);
      SavedWorkspaces.accept(exists ? await fsx.readFile(SavedWorkspaces.filePath, 'utf8') : undefined);
    } catch (err) {
      SavedWorkspaces.loadError = String(err);
      log(`Saved workspaces: failed to read ${FILE_NAME}: ${String(err)}`);
    }
    SavedWorkspaces.emitter.fire();

    if (SavedWorkspaces.loadError) {
      SavedWorkspaces.reportLoadError();
      return;
    }
    // The file was edited, so it wins over any settings change that is still waiting to be saved
    const activeAfter = SavedWorkspaces.activeEntry();
    if (activeBefore && activeAfter && !isSameState(activeBefore, activeAfter)) {
      SavedWorkspaces.cancelAutoSave();
      await SavedWorkspaces.syncActiveToSettings();
    }
  }

  private static activeEntry() {
    const id = SavedWorkspaces.activeId;
    return id ? SavedWorkspaces.get(id) : undefined;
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
