import fsx from 'fs-extra';
import * as vscode from 'vscode';
import { NO_TAGS } from './constants';
import { Settings } from './Settings';
import { isSmartKey } from './smart/smartKey';
import { log, pathKey, resolveTagPath, resolveVariables } from './utils';

type TagRecord = Record<string, unknown>;
type Pair = [tag: string, fsPath: string];
type ScopeName = 'global' | 'workspace';

type TagIndex = {
  // tag -> (pathKey -> resolved absolute path), in settings order
  byTag: Map<string, Map<string, string>>;
  // pathKey -> tags the path belongs to
  byPath: Map<string, string[]>;
};

export type TagEdit = {
  add?: Pair[];
  remove?: Pair[];
};

const SETTING_KEY = 'tags';

/**
 * Central service for `secondaryExplorer.tags` (tag name -> array of paths).
 * Reads merge the default, user and workspace scopes. Writes only touch the scope's own value.
 * Empty arrays are kept so a tag stays available after its last path is removed.
 */
export class Tags {
  private static index: TagIndex | undefined;
  private static queue: Promise<unknown> = Promise.resolve();
  private static readonly emitter = new vscode.EventEmitter<void>();

  static readonly onDidChange = Tags.emitter.event;

  static register(context: vscode.ExtensionContext) {
    context.subscriptions.push(
      Tags.emitter,
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration(`secondaryExplorer.${SETTING_KEY}`)) Tags.invalidate(true);
      }),
      vscode.workspace.onDidChangeWorkspaceFolders(() => Tags.invalidate(true)),
    );
  }

  static invalidate(notify = false) {
    Tags.index = undefined;
    if (notify) Tags.emitter.fire();
  }

  // ---------- Reads ----------

  static getTagNames(): string[] {
    return [...Tags.getIndex().byTag.keys()];
  }

  /** Tags that contain at least one path that still exists, in settings order. */
  static getPopulatedTags(): string[] {
    return [...Tags.getIndex().byTag.keys()].filter((tag) => Tags.getPathsForTag(tag).length > 0);
  }

  static getPathsForTag(tag: string, existingOnly = true): string[] {
    const paths = [...(Tags.getIndex().byTag.get(tag)?.values() ?? [])];
    if (!existingOnly) return paths;
    const smartKeys = paths.some(isSmartKey) ? Settings.configuredSmartKeys : undefined;
    return paths.filter((p) => (isSmartKey(p) ? !!smartKeys?.has(p) : fsx.pathExistsSync(p)));
  }

  static getTagsForPath(fsPath: string): string[] {
    return Tags.getIndex().byPath.get(pathKey(fsPath)) ?? [];
  }

  static hasTag(fsPath: string, tag: string): boolean {
    return Tags.getTagsForPath(fsPath).includes(tag);
  }

  static isTagged(fsPath: string): boolean {
    return Tags.getTagsForPath(fsPath).length > 0;
  }

  /** Tags shared by every given path. */
  static getCommonTags(fsPaths: string[]): string[] {
    if (!fsPaths.length) return [];
    return fsPaths.map((p) => Tags.getTagsForPath(p)).reduce((acc, tags) => acc.filter((t) => tags.includes(t)));
  }

  /** Every existing tagged path, used for watchers. Smart folder keys are not paths and are skipped. */
  static getAllTaggedPaths(): string[] {
    const all = new Map<string, string>();
    Tags.getIndex().byTag.forEach((paths) => paths.forEach((p, key) => !isSmartKey(p) && all.set(key, p)));
    return [...all.values()];
  }

  // ---------- Writes ----------

  static addTag(fsPaths: string[], tags: string[]) {
    return Tags.edit({ add: Tags.cross(tags, fsPaths) });
  }

  static removeTag(fsPaths: string[], tags: string[]) {
    return Tags.edit({ remove: Tags.cross(tags, fsPaths) });
  }

  static moveTag(fsPath: string, fromTag: string, toTag: string) {
    return Tags.edit({ remove: [[fromTag, fsPath]], add: [[toTag, fsPath]] });
  }

  /**
   * Applies a picker result to many paths: tags in `previousCommon` that are no longer
   * selected are removed from all paths, and every selected tag is added to all paths.
   */
  static setTagsForPaths(fsPaths: string[], selected: string[], previousCommon: string[]) {
    const removed = previousCommon.filter((t) => !selected.includes(t));
    return Tags.edit({ add: Tags.cross(selected, fsPaths), remove: Tags.cross(removed, fsPaths) });
  }

  /** Re-points stored paths after a rename/move of `oldPath` (including everything below it). */
  static remapPath(oldPath: string, newPath: string): Promise<boolean> {
    return Tags.enqueue(async () => {
      const oldKey = pathKey(oldPath);
      const changed = new Map<ScopeName, TagRecord>();

      for (const scope of Tags.scopes()) {
        const value = Tags.readOwnValue(scope);
        if (!value) continue;
        let dirty = false;
        for (const [tag, entries] of Object.entries(value)) {
          if (!Array.isArray(entries)) continue;
          value[tag] = entries.map((entry) => {
            const resolved = typeof entry === 'string' ? resolveTagPath(entry) : undefined;
            if (!resolved) return entry;
            const key = pathKey(resolved);
            if (key !== oldKey && !key.startsWith(`${oldKey}/`)) return entry;
            dirty = true;
            return Tags.toStoredPath(newPath + resolved.slice(oldPath.length), scope === 'workspace');
          });
        }
        if (dirty) changed.set(scope, value);
      }

      return Tags.write(changed);
    });
  }

  /**
   * Makes `record` the only tag data: it is written to `target` and the other scope's own value is removed,
   * so the merged result equals `record`.
   */
  static replaceAll(record: TagRecord, target: vscode.ConfigurationTarget): Promise<boolean> {
    return Tags.enqueue(async () => {
      const scope: ScopeName = target === vscode.ConfigurationTarget.Workspace ? 'workspace' : 'global';
      const other: ScopeName = scope === 'workspace' ? 'global' : 'workspace';
      try {
        await Settings.writeScoped(SETTING_KEY, record, target);
        if (Tags.readOwnValue(other)) {
          const otherTarget = other === 'workspace' ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global;
          await Settings.writeScoped(SETTING_KEY, undefined, otherTarget);
        }
        Tags.invalidate(true);
        return true;
      } catch (err) {
        log(`Tags: failed to replace tags: ${String(err)}`);
        Tags.invalidate(true);
        return false;
      }
    });
  }

  /** Raw tag entries merged from every scope, as stored in settings. Used to snapshot a saved workspace. */
  static getRawRecord(): Record<string, unknown[]> {
    const inspected = Settings.inspectScoped<TagRecord>(SETTING_KEY);
    const merged: Record<string, unknown[]> = {};
    for (const source of [inspected.defaultValue, inspected.globalValue, inspected.workspaceValue]) {
      if (!source || typeof source !== 'object' || Array.isArray(source)) continue;
      for (const [tag, entries] of Object.entries(source)) {
        if (!Tags.isValidTag(tag) || !Array.isArray(entries)) continue;
        const list = merged[tag] ?? [];
        for (const entry of entries) if (!list.includes(entry)) list.push(entry);
        merged[tag] = list;
      }
    }
    return merged;
  }

  /** Removes the tag itself from every scope. The tagged files and folders are untouched. */
  static deleteTag(tag: string): Promise<boolean> {
    if (!Tags.isValidTag(tag)) return Promise.resolve(false);

    return Tags.enqueue(async () => {
      const changed = new Map<ScopeName, TagRecord>();
      for (const scope of Tags.scopes()) {
        const own = Tags.readOwnValue(scope);
        if (!own || !(tag in own)) continue;
        delete own[tag];
        changed.set(scope, own);
      }
      return Tags.write(changed);
    });
  }

  static edit(change: TagEdit): Promise<boolean> {
    const add = (change.add ?? []).filter(([tag, p]) => Tags.isValidTag(tag) && !!p);
    const remove = (change.remove ?? []).filter(([tag, p]) => Tags.isValidTag(tag) && !!p);
    if (!add.length && !remove.length) return Promise.resolve(true);

    return Tags.enqueue(async () => {
      const values = new Map<ScopeName, TagRecord>();
      for (const scope of Tags.scopes()) {
        const own = Tags.readOwnValue(scope);
        if (own) values.set(scope, own);
      }
      const changed = new Set<ScopeName>();
      // one prompt per change, even when `saveTarget` is "always"
      let promptedScope: ScopeName | undefined;
      for (const [tag, fsPath] of remove) {
        const key = pathKey(fsPath);
        values.forEach((value, scope) => {
          const entries = value[tag];
          if (!Array.isArray(entries)) return;
          const kept = entries.filter((entry) => !Tags.entryMatches(entry, key));
          if (kept.length === entries.length) return;
          value[tag] = kept;
          changed.add(scope);
        });
      }

      for (const [tag, fsPath] of add) {
        const key = pathKey(fsPath);
        const alreadyTagged = [...values.values()].some((value) => {
          const entries = value[tag];
          return Array.isArray(entries) && entries.some((entry) => Tags.entryMatches(entry, key));
        });
        if (alreadyTagged) continue;

        const scope = await Tags.pickWriteScope(tag, values, promptedScope);
        if (!scope) return false;
        promptedScope = scope;

        const value = values.get(scope) ?? {};
        const existing = value[tag];
        if (existing !== undefined && !Array.isArray(existing)) {
          log(`Tags: "${tag}" in ${scope} settings is not an array. Skipped.`);
          continue;
        }
        value[tag] = [...(existing ?? []), Tags.toStoredPath(fsPath, scope === 'workspace')];
        values.set(scope, value);
        changed.add(scope);
      }

      return Tags.write(new Map([...values].filter(([scope]) => changed.has(scope))));
    });
  }

  // ---------- Internals ----------

  private static cross(tags: string[], fsPaths: string[]): Pair[] {
    return tags.flatMap((tag) => fsPaths.map((p): Pair => [tag, p]));
  }

  private static isValidTag(tag: string) {
    return typeof tag === 'string' && tag.trim() !== '' && tag !== NO_TAGS;
  }

  private static scopes(): ScopeName[] {
    return ['global', 'workspace'];
  }

  private static entryMatches(entry: unknown, key: string) {
    if (typeof entry !== 'string') return false;
    const resolved = resolveTagPath(entry);
    return pathKey(resolved ?? entry) === key;
  }

  private static enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = Tags.queue.then(task, task);
    Tags.queue = run.catch((err) => log(`Tags: ${String(err)}`));
    return run;
  }

  private static readOwnValue(scope: ScopeName): TagRecord | undefined {
    const inspected = Settings.inspectScoped<TagRecord>(SETTING_KEY);
    const raw = scope === 'global' ? inspected.globalValue : inspected.workspaceValue;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
    return Object.fromEntries(Object.entries(raw).map(([tag, entries]) => [tag, Array.isArray(entries) ? [...entries] : entries]));
  }

  private static async pickWriteScope(tag: string, values: Map<ScopeName, TagRecord>, promptedScope?: ScopeName): Promise<ScopeName | undefined> {
    if (values.get('workspace')?.[tag] !== undefined) return 'workspace';
    if (values.get('global')?.[tag] !== undefined) return 'global';
    if (values.has('workspace')) return 'workspace';
    if (!vscode.workspace.workspaceFolders?.length) return 'global';
    if (promptedScope) return promptedScope;
    const target = await Settings.resolveSaveTarget();
    if (target === undefined) return undefined;
    return target === vscode.ConfigurationTarget.Workspace ? 'workspace' : 'global';
  }

  private static async write(changed: Map<ScopeName, TagRecord>): Promise<boolean> {
    if (!changed.size) return true;
    try {
      for (const [scope, value] of changed) {
        const target = scope === 'workspace' ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global;
        await Settings.writeScoped(SETTING_KEY, value, target);
      }
      Tags.invalidate(true);
      return true;
    } catch (err) {
      log(`Tags: failed to update settings: ${String(err)}`);
      vscode.window.showErrorMessage(`Secondary Explorer: could not update tags. ${String(err)}`);
      Tags.invalidate(true);
      return false;
    }
  }

  /** Stored form: path variables where possible, matching how `paths` are stored. */
  static toStoredPath(fsPath: string, forWorkspace: boolean): string {
    if (isSmartKey(fsPath)) return fsPath;
    return resolveVariables(fsPath, forWorkspace, Settings.useAbsolutePath);
  }

  private static getIndex(): TagIndex {
    if (Tags.index) return Tags.index;

    const inspected = Settings.inspectScoped<TagRecord>(SETTING_KEY);
    const raw = new Map<string, unknown[]>();
    for (const source of [inspected.defaultValue, inspected.globalValue, inspected.workspaceValue]) {
      if (!source || typeof source !== 'object' || Array.isArray(source)) continue;
      for (const [tag, entries] of Object.entries(source)) {
        if (!Tags.isValidTag(tag)) continue;
        const list = raw.get(tag) ?? [];
        if (Array.isArray(entries)) list.push(...entries);
        raw.set(tag, list);
      }
    }

    const byTag = new Map<string, Map<string, string>>();
    const byPath = new Map<string, string[]>();
    raw.forEach((entries, tag) => {
      const resolvedEntries = new Map<string, string>();
      for (const entry of entries) {
        const resolved = typeof entry === 'string' ? resolveTagPath(entry) : undefined;
        if (!resolved) continue;
        const key = pathKey(resolved);
        if (resolvedEntries.has(key)) continue;
        resolvedEntries.set(key, resolved);
        byPath.set(key, [...(byPath.get(key) ?? []), tag]);
      }
      byTag.set(tag, resolvedEntries);
    });

    Tags.index = { byTag, byPath };
    return Tags.index;
  }
}
