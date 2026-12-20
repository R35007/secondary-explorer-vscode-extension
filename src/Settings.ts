import fsx from 'fs-extra';
import os from 'os';
import path from 'path';
import * as vscode from 'vscode';
import { DEFAULT_UNDO_DEPTH, defaultExclude, defaultInclude, MAX_UNDO_DEPTH } from './constants';
import {
    extractVariableAndValue,
    getFormattedPatternPaths,
    getInterpolateObject,
    getSettingSaveTarget,
    log,
    normalizePath,
    pathKey,
} from './utils';
import { interpolate } from './utils/parsing';
import { HoverPreviewMode, isHoverPreviewMode } from './utils/hoverPreview';
import { DEFAULT_ITEM_DETAILS, isItemDetails, isItemsSortBy, ItemDetails, ItemsSortBy, RootPathSortOrder } from './utils/details';
import { parseSmart, smartKindLabel } from './smart/parse';
import { assignSmartKeys } from './smart/smartKey';
import { hasDisplayName } from './utils/displayName';
import { describeFilters, isFilteredEntry, normalizePatterns } from './utils/filteredFolder';
import { hasGitEntry } from './utils/worktree';
import { ActionItem, ActionItemSetting, parseActionItems } from './utils/actionItem';
import { GitReposConfig, isGitReposConfig, resolveMaxDepth } from './utils/gitRepos';
import type { ResolvedSmart, SmartConfig } from './smart/types';

export type UserPaths = {
  basePath?: string;
  name?: string;
  /** Stable identifier of a smart folder; keeps its tags when the name changes. */
  id?: string;
  /** A smart folder query, or a Git Repos folder that shows one repository of `gitBaseFolders` at a time. */
  smart?: SmartConfig | GitReposConfig;
  description?: string | boolean | undefined;
  tooltip?: string | vscode.MarkdownString | undefined;
  include?: string | string[];
  exclude?: string | string[];
  hidden?: boolean;
  showEmptyDirectories?: boolean;
  viewAsList?: boolean;
  sortOrderPattern?: string[];
  itemDetails?: ItemDetails | null;
  itemsSortBy?: ItemsSortBy | null;
  icon?: string;
  /** Pattern for how nested files are labelled, e.g. `${dirname}_${name}${dotExt}`. Display only; unset shows the file name. */
  fileDisplayName?: string;
  /** Terminal command(s) run from a play icon on the files and folders of this root. */
  actionItem?: ActionItemSetting | ActionItemSetting[];
  /** Pattern for how nested folders are labelled. Display only; unset shows the folder name. */
  folderDisplayName?: string;
};

export type NormalizedPaths = {
  basePath: string;
  name: string;
  include: string[];
  exclude: string[];
  rootIndex: number;
  id?: string;
  /** Present only for smart roots, e.g. `smart:today`. */
  smartKey?: string;
  smart?: ResolvedSmart;
  /** Set when the `smart` setting could not be parsed; the root renders an error message instead of results. */
  smartError?: string;
  worktree?: boolean;
  /** Set for a Git Repos folder: the resolved folder that is searched for repositories. `basePath` is the repository that is shown. */
  gitRepos?: { baseFolder: string; maxDepth: number };
  /** Set for a folder with its own include patterns or custom exclude list; holds a short summary of them. */
  filterSummary?: string;
  description?: string | boolean | undefined;
  tooltip?: string | vscode.MarkdownString | undefined;
  hidden?: boolean;
  showEmptyDirectories?: boolean;
  viewAsList?: boolean;
  sortOrderPattern?: string[];
  itemDetails?: ItemDetails;
  itemsSortBy?: ItemsSortBy;
  icon?: string;
  fileDisplayName?: string;
  folderDisplayName?: string;
  /** Validated action items; unset when the root has none. */
  actionItems?: ActionItem[];
};

/** A configured root that cannot be shown because its path is missing or cannot be resolved. */
export type InvalidRoot = {
  rootIndex: number;
  name: string;
  /** The path as written in the settings. */
  path: string;
  reason: string;
};

/** Whether a `smart` setting is a result-list query; a Git Repos entry is a normal folder tree and not one. */
const isSmartQuery = (smart: unknown) => !!smart && !isGitReposConfig(smart);

export class Settings {
  // This lives only as long as the current window/session
  public static _sessionTarget: vscode.ConfigurationTarget | undefined;

  static get saveTargetMode(): 'always' | 'once' | 'global' | 'workspace' {
    const mode = Settings.getSettings('saveTarget');
    return mode === 'always' || mode === 'global' || mode === 'workspace' ? mode : 'once';
  }

  static get configuration() {
    return vscode.workspace.getConfiguration('secondaryExplorer');
  }
  static getSettings(val: string) {
    return Settings.configuration.get(val);
  }
  static hasWorkspaceSetting(key: string) {
    const inspect = Settings.configuration.inspect(key);
    return inspect?.workspaceValue !== undefined || inspect?.workspaceFolderValue !== undefined;
  }

  static get hasWorkspacePathSetting() {
    return Settings.hasWorkspaceSetting('paths');
  }

  /** Values of one setting at each scope, without VS Code's cross-scope merging. */
  static inspectScoped<T>(key: string): { defaultValue?: T; globalValue?: T; workspaceValue?: T } {
    const inspect = Settings.configuration.inspect<T>(key);
    return { defaultValue: inspect?.defaultValue, globalValue: inspect?.globalValue, workspaceValue: inspect?.workspaceValue };
  }

  static async writeScoped(key: string, value: unknown, target: vscode.ConfigurationTarget): Promise<void> {
    await Settings.configuration.update(key, value, target);
  }

  /** Returns the configured root that contains (or equals) the path, preferring the deepest match. */
  static getContainingRoot(fsPath: string, roots: NormalizedPaths[] = Settings.parsedPaths): NormalizedPaths | undefined {
    const key = pathKey(fsPath);
    let best: { root: NormalizedPaths; length: number } | undefined;
    for (const root of roots) {
      const rootKey = pathKey(root.basePath);
      const prefix = rootKey.endsWith('/') ? rootKey : `${rootKey}/`;
      if ((key === rootKey || key.startsWith(prefix)) && (!best || rootKey.length > best.length)) {
        best = { root, length: rootKey.length };
      }
    }
    return best?.root;
  }

  /** Resolves where a change is saved from `saveTarget`; returns undefined if the user dismissed the prompt. */
  static async resolveSaveTarget(): Promise<vscode.ConfigurationTarget | undefined> {
    // Workspace settings cannot be written without an open workspace
    if (!vscode.workspace.workspaceFolders?.length) return vscode.ConfigurationTarget.Global;

    const mode = Settings.saveTargetMode;
    if (mode === 'global') return vscode.ConfigurationTarget.Global;
    if (mode === 'workspace') return vscode.ConfigurationTarget.Workspace;
    if (mode === 'once' && Settings._sessionTarget !== undefined) return Settings._sessionTarget;

    const choice = await getSettingSaveTarget();
    if (choice !== undefined) Settings._sessionTarget = choice;
    return choice;
  }

  /** The target used when `saveTarget` does not prompt, or the last prompted choice. */
  static get preferredTarget(): vscode.ConfigurationTarget | undefined {
    const mode = Settings.saveTargetMode;
    if (mode === 'global') return vscode.ConfigurationTarget.Global;
    if (mode === 'workspace') return vscode.workspace.workspaceFolders?.length ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global;
    return Settings._sessionTarget;
  }

  /** Whether paths are (or will be) stored in workspace settings, so workspace variables are appropriate. */
  static get usesWorkspaceTarget() {
    return Settings.hasWorkspacePathSetting || Settings.preferredTarget === vscode.ConfigurationTarget.Workspace;
  }

  /** Where a write of `key` goes: the workspace if it already has the setting, otherwise per `saveTarget`. */
  static async resolveWriteTarget(key: string): Promise<vscode.ConfigurationTarget | undefined> {
    if (Settings.hasWorkspaceSetting(key)) return vscode.ConfigurationTarget.Workspace;
    return Settings.resolveSaveTarget();
  }

  static async setSettings(key: string, val: any, target?: vscode.ConfigurationTarget): Promise<boolean> {
    target ??= await Settings.resolveWriteTarget(key);
    if (target === undefined) return false;
    await Settings.configuration.update(key, val, target);
    return true;
  }

  static async updatePathConfig(index: number, updates: Partial<UserPaths>, target?: vscode.ConfigurationTarget): Promise<boolean> {
    const updatedPaths = [...Settings.paths];
    const current = updatedPaths[index];

    if (typeof current === 'string') {
      const [variable = current, folderName] = extractVariableAndValue(current) || [];
      updatedPaths[index] = { basePath: variable, name: folderName, ...updates };
    } else {
      updatedPaths[index] = { ...current, ...updates };
    }

    return Settings.setSettings('paths', updatedPaths, target);
  }

  static async updatePathIcon(index: number, expectedPaths: string, icon: string | null): Promise<boolean> {
    const target = await Settings.resolveWriteTarget('paths');
    if (target === undefined) return false;

    const paths = [...Settings.paths];
    if (JSON.stringify(paths) !== expectedPaths || index < 0 || index >= paths.length) {
      throw new Error('Configured paths changed while the icon picker was open. Please try again.');
    }

    const current = paths[index];
    if (typeof current === 'string') {
      if (icon === null) return true;
      const [basePath, name] = extractVariableAndValue(current);
      paths[index] = { basePath, ...(name ? { name } : {}), icon };
    } else {
      const updated = { ...current };
      if (icon === null) delete updated.icon;
      else updated.icon = icon;
      paths[index] = updated;
    }

    await Settings.configuration.update('paths', paths, target);
    return true;
  }

  static get paths() {
    return (Settings.getSettings('paths') as Array<string | UserPaths>) || [];
  }

  static set paths(paths: Array<string | UserPaths>) {
    Settings.setSettings('paths', paths);
  }
  static get useAbsolutePath() {
    return Settings.getSettings('useAbsolutePath') as boolean;
  }
  static set showEmptyDirectories(value: boolean) {
    Settings.setSettings('showEmptyDirectories', value);
  }
  static get showEmptyDirectories() {
    return Settings.getSettings('showEmptyDirectories') as boolean;
  }
  static set groupByTags(value: boolean) {
    Settings.setSettings('groupByTags', value);
  }
  static get groupByTags() {
    return Settings.getSettings('groupByTags') as boolean;
  }
  static get viewAsList() {
    return Settings.getSettings('viewAsList') as boolean;
  }
  static set viewAsList(value: boolean) {
    Settings.setSettings('viewAsList', value);
  }
  static get showUntaggedAtRoot() {
    return Settings.getSettings('showUntaggedAtRoot') as boolean;
  }
  static get showInvalidPaths() {
    return Settings.getSettings('showInvalidPaths') !== false;
  }
  static get addFoldersOnly() {
    return Settings.getSettings('addFoldersOnly') as boolean;
  }
  static get deleteBehavior() {
    return (Settings.getSettings('deleteBehavior') as 'alwaysAsk' | 'recycleBin' | 'permanent') || 'recycleBin';
  }
  static get autoReveal(): boolean {
    const value = Settings.getSettings('autoReveal');
    return value === true || value === 'focusNoScroll';
  }
  static get rootPathSortOrder() {
    return (Settings.getSettings('rootPathSortOrder') as RootPathSortOrder) || 'default';
  }
  static get itemsSortOrderPattern() {
    return (Settings.getSettings('itemsSortOrderPattern') as string[]) || [];
  }
  static get itemDetails(): ItemDetails {
    const value = Settings.getSettings('itemDetails');
    const template = isItemDetails(value) ? value : '';
    const visibility = Settings.getSettings('itemDetailsVisibility');
    if (visibility === 'hide') return '';
    return visibility === 'show' ? template || DEFAULT_ITEM_DETAILS : template;
  }
  static get itemsSortBy(): ItemsSortBy {
    const value = Settings.getSettings('itemsSortBy');
    return isItemsSortBy(value) ? value : 'name';
  }
  static get hoverPreview(): HoverPreviewMode {
    const value = Settings.getSettings('hoverPreview');
    return isHoverPreviewMode(value) ? value : 'off';
  }
  static get bulkRenameRequireExtensionInPattern(): boolean {
    return Settings.getSettings('bulkRename.requireExtensionInPattern') === true;
  }
  static get undoHistoryDepth(): number {
    const value = Settings.getSettings('undoHistoryDepth');
    return typeof value === 'number' && Number.isFinite(value) ? Math.min(MAX_UNDO_DEPTH, Math.max(1, Math.floor(value))) : DEFAULT_UNDO_DEPTH;
  }

  static get confirmDelete() {
    return vscode.workspace.getConfiguration('explorer').get('confirmDelete') as boolean;
  }

  static get fileNestingEnabled() {
    return vscode.workspace.getConfiguration('explorer').get('fileNesting.enabled') as boolean;
  }

  static get fileNestingPatterns() {
    return (vscode.workspace.getConfiguration('explorer').get('fileNesting.patterns') ?? {}) as Record<string, string>;
  }

  static get parsedPaths() {
    return (Settings.#physicalCache ??= Settings.allParsedPaths.filter((p) => !p.smartKey));
  }

  static #allCache: NormalizedPaths[] | undefined;
  static #physicalCache: NormalizedPaths[] | undefined;
  static #invalidCache: InvalidRoot[] = [];

  /** Drops the cached roots. Call when something the roots depend on may have changed, such as the folders on disk. */
  static invalidateParsedPaths() {
    Settings.#allCache = undefined;
    Settings.#physicalCache = undefined;
    Settings.#invalidCache = [];
  }

  /** Visible (not hidden) roots whose path is missing or unresolvable. Empty when `showInvalidPaths` is off. */
  static get invalidRoots(): InvalidRoot[] {
    if (!Settings.showInvalidPaths) return [];
    void Settings.allParsedPaths;
    return Settings.#invalidCache;
  }

  /** Keeps the cached roots in step with the settings and workspace folders they are resolved from. */
  static register(context: vscode.ExtensionContext) {
    context.subscriptions.push(
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration('secondaryExplorer') || e.affectsConfiguration('explorer')) Settings.invalidateParsedPaths();
      }),
      vscode.workspace.onDidChangeWorkspaceFolders(() => Settings.invalidateParsedPaths()),
    );
  }

  /** Keys of every configured smart folder (including hidden ones), without touching the file system. */
  static get configuredSmartKeys(): Set<string> {
    const entries = Settings.paths.filter((p): p is UserPaths => typeof p === 'object' && !!p && isSmartQuery(p.smart));
    return new Set(assignSmartKeys(entries.map((p) => ({ id: p.id, name: p.name }))));
  }

  /** Physical roots followed by smart roots, in settings order. Prefer `parsedPaths` for anything that needs a real folder. */
  static get allParsedPaths() {
    return (Settings.#allCache ??= Settings.computeParsedPaths());
  }

  private static computeParsedPaths() {
    const paths = [...Settings.paths];
    const smartKeys = new Map<number, string>();
    const smartIndexes = paths.flatMap((p, i) => (typeof p === 'object' && p && isSmartQuery(p.smart) ? [i] : []));
    assignSmartKeys(smartIndexes.map((i) => ({ id: (paths[i] as UserPaths).id, name: (paths[i] as UserPaths).name }))).forEach((key, n) =>
      smartKeys.set(smartIndexes[n], key),
    );

    const failures = new Map<number, string>();

    // get Normalized paths
    const normalized: NormalizedPaths[] = paths.map((p, index) => {
      try {
        const interpolateObject = getInterpolateObject();

        if (typeof p === 'string') {
          const [variable, folderName] = extractVariableAndValue(p || '${workspaceFolder}') || [];
          const interpolatedPath = interpolate(variable.replace(/\\/g, '/') || '${workspaceFolder}', interpolateObject);

          if (!interpolatedPath) {
            failures.set(index, 'Path cannot be resolved');
            return {} as NormalizedPaths;
          }
          if (!interpolateObject.workspaceFolders.length && !path.isAbsolute(interpolatedPath)) {
            failures.set(index, 'Path cannot be resolved because no workspace folder is open');
            return {} as NormalizedPaths;
          }

          const resolvedBasePath = normalizePath(path.resolve(interpolateObject.workspaceFolder, interpolatedPath)); // resolve with workspace folder to support multiple folders
          const basePath =
            fsx.statSync(resolvedBasePath).isFile() && Settings.addFoldersOnly ? path.dirname(resolvedBasePath) : resolvedBasePath;
          return {
            rootIndex: index,
            basePath,
            name: folderName || path.basename(basePath),
            include: getFormattedPatternPaths(defaultInclude),
            exclude: getFormattedPatternPaths(defaultExclude),
            worktree: hasGitEntry(basePath),
          };
        }
        const {
          tags: _legacyTags,
          smart: rawSmart,
          id: rawId,
          worktree: _legacyWorktree,
          actionItem: rawActionItem,
          ...pathProps
        } = p as UserPaths & { tags?: unknown; worktree?: unknown };
        const smartKey = smartKeys.get(index);
        // A clipboard history has no folder, but a root still needs an existing base path
        const isClipboardHistory = (rawSmart as { kind?: unknown } | undefined)?.kind === 'clipboardHistory';
        const [variable, folderName] = extractVariableAndValue(p.basePath || '${workspaceFolder}') || [];
        const resolvedBasePath = isClipboardHistory
          ? normalizePath(os.homedir())
          : normalizePath(
              path.resolve(interpolateObject.workspaceFolder, interpolate(variable?.replace(/\\/g, '/') || '${workspaceFolder}', interpolateObject)),
            ); // resolve with workspace folder to support multiple folders
        // a smart root scans a folder, so a file base path falls back to its parent folder
        const basePath =
          fsx.statSync(resolvedBasePath).isFile() && (smartKey || Settings.addFoldersOnly) ? path.dirname(resolvedBasePath) : resolvedBasePath;

        const smartFields: Partial<NormalizedPaths> = {};
        if (smartKey) {
          smartFields.smartKey = smartKey;
          smartFields.id = typeof rawId === 'string' ? rawId : undefined;
          const parsed = parseSmart(rawSmart);
          if (parsed.ok) {
            smartFields.smart = parsed.value;
            parsed.warnings.forEach((w) => logOnce(`Smart folder "${smartKey}": ${w}`));
          } else {
            smartFields.smartError = parsed.error;
            logOnce(`Smart folder "${smartKey}": ${parsed.error}`);
          }
        }

        const rawList = (value: string | string[] | undefined) => normalizePatterns(([] as string[]).concat(value ?? []));
        const filterSummary = !smartKey && isFilteredEntry(p) ? describeFilters(rawList(p.include), rawList(p.exclude)) : undefined;

        let gitRepos: NormalizedPaths['gitRepos'];
        if (isGitReposConfig(rawSmart) && typeof rawSmart.gitBaseFolders === 'string' && rawSmart.gitBaseFolders.trim()) {
          const [folderVariable] = extractVariableAndValue(rawSmart.gitBaseFolders) || [];
          const folder = interpolate(folderVariable.replace(/\\/g, '/'), interpolateObject);
          gitRepos = {
            baseFolder: normalizePath(path.resolve(interpolateObject.workspaceFolder, folder)),
            maxDepth: resolveMaxDepth(rawSmart.maxDepth),
          };
        }

        return {
          ...pathProps,
          ...smartFields,
          gitRepos,
          rootIndex: index,
          basePath,
          name: interpolate(
            p.name || folderName || (smartKey ? smartKindLabel(rawSmart) : path.basename(basePath)),
            interpolateObject,
          ),
          description: typeof p.description === 'string' ? interpolate(p.description, interpolateObject) : undefined,
          tooltip: p.tooltip,
          icon: p.icon ? interpolate(p.icon, interpolateObject) : undefined,
          itemDetails: parseOverride(p.itemDetails, isItemDetails, 'itemDetails', basePath),
          itemsSortBy: parseOverride(p.itemsSortBy, isItemsSortBy, 'itemsSortBy', basePath),
          fileDisplayName: hasDisplayName(p.fileDisplayName) ? p.fileDisplayName : undefined,
          folderDisplayName: hasDisplayName(p.folderDisplayName) ? p.folderDisplayName : undefined,
          actionItems: smartKey ? undefined : parseActions(rawActionItem, basePath),
          include: ([] as string[]).concat(p.include || defaultInclude).filter(Boolean).map((pattern) => {
            if (/^[^/\\*?[\]{}()!+@]+$/.test(pattern) && pattern !== '.' && pattern !== '..') {
              const candidate = path.join(basePath, pattern);
              if (fsx.existsSync(candidate) && fsx.statSync(candidate).isDirectory()) return pattern;
            }
            return getFormattedPatternPaths([pattern])[0];
          }),
          exclude: getFormattedPatternPaths(([] as string[]).concat(p.exclude || defaultExclude)),
          filterSummary,
          // A repository root always gets the switch worktree icon
          worktree: smartKey ? undefined : hasGitEntry(basePath),
        };
      } catch (err) {
        log(`Something went wrong!: ${String(err)}`);
        failures.set(index, (err as NodeJS.ErrnoException)?.code === 'ENOENT' ? 'Path does not exist' : 'Path cannot be resolved');
        return {} as NormalizedPaths;
      }
    });

    // filter only valid and exist baseFolders
    const isValid = (p: NormalizedPaths) => !!p && !!p.basePath && path.isAbsolute(p.basePath) && fsx.existsSync(p.basePath);
    const invalid: InvalidRoot[] = [];
    normalized.forEach((p, index) => {
      const raw = paths[index];
      if (isValid(p) || (typeof raw === 'object' && raw?.hidden)) return;
      const rawPath = (typeof raw === 'string' ? raw : raw?.basePath) ?? '';
      const [variable, folderName] = extractVariableAndValue(rawPath || '${workspaceFolder}');
      const name = (typeof raw === 'object' && raw?.name) || folderName || path.basename(variable.replace(/\\/g, '/')) || variable;
      invalid.push({ rootIndex: index, name, path: rawPath || '${workspaceFolder}', reason: failures.get(index) ?? 'Path does not exist' });
    });
    Settings.#invalidCache = invalid;

    return normalized.filter((p) => isValid(p) && !p.hidden);
  }
}

/** A per-root value that is unset (null) or invalid inherits the global setting. */
function parseOverride<T>(value: unknown, isValid: (v: unknown) => v is T, key: string, basePath: string): T | undefined {
  if (value === undefined || value === null) return undefined;
  if (isValid(value)) return value;
  logOnce(`Invalid "${key}" value ${JSON.stringify(value)} for "${basePath}"; using the global setting.`);
  return undefined;
}

function parseActions(raw: unknown, basePath: string): ActionItem[] | undefined {
  const actions = parseActionItems(raw, (message) => logOnce(`"${basePath}": ${message}`));
  return actions.length ? actions : undefined;
}

const loggedOnce = new Set<string>();
/** `allParsedPaths` is read very often; configuration problems should be logged once, not on every read. */
function logOnce(message: string) {
  if (loggedOnce.has(message)) return;
  loggedOnce.add(message);
  log(message);
}
