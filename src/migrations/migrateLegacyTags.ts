import * as vscode from 'vscode';
import { NO_TAGS } from '../constants';
import { Settings } from '../Settings';
import { extractVariableAndValue, log, pathKey, resolveTagPath } from '../utils';

type TagRecord = Record<string, unknown>;
type PathEntry = string | (Record<string, unknown> & { basePath?: string; tags?: unknown });
type LegacyEntry = Exclude<PathEntry, string>;

const SCOPES = [
  { name: 'Global', target: vscode.ConfigurationTarget.Global },
  { name: 'Workspace', target: vscode.ConfigurationTarget.Workspace },
] as const;

let running = false;

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const hasLegacyTags = (entry: unknown): entry is LegacyEntry => isRecord(entry) && 'tags' in entry;

const ownPaths = (target: vscode.ConfigurationTarget): PathEntry[] | undefined => {
  const { globalValue, workspaceValue } = Settings.inspectScoped<PathEntry[]>('paths');
  const value = target === vscode.ConfigurationTarget.Global ? globalValue : workspaceValue;
  return Array.isArray(value) ? value : undefined;
};

const ownTags = (target: vscode.ConfigurationTarget): TagRecord | undefined => {
  const { globalValue, workspaceValue } = Settings.inspectScoped<TagRecord>('tags');
  const value = target === vscode.ConfigurationTarget.Global ? globalValue : workspaceValue;
  return isRecord(value) ? value : undefined;
};

const toTagList = (value: unknown): string[] => {
  const list = typeof value === 'string' ? [value] : Array.isArray(value) ? value : [];
  return [...new Set(list.filter((t): t is string => typeof t === 'string').map((t) => t.trim()))].filter((t) => t && t !== NO_TAGS);
};

const entryKey = (raw: string) => pathKey(resolveTagPath(raw) ?? raw);

/** True when any `paths` entry in the user or workspace settings still carries a legacy `tags` property. */
export function hasLegacyPathTags(): boolean {
  return SCOPES.some(({ target }) => !!ownPaths(target)?.some(hasLegacyTags));
}

/**
 * Moves `secondaryExplorer.paths[].tags` into `secondaryExplorer.tags`, per settings scope.
 * Existing tag entries are never overwritten or reordered, paths are de-duplicated after normalization,
 * and `tags` is only removed from a `paths` entry once its associations are verified in the target scope.
 * Safe to run repeatedly.
 */
export async function migrateLegacyTags(): Promise<void> {
  if (running) return;
  running = true;
  try {
    for (const scope of SCOPES) {
      await migrateScope(scope.name, scope.target);
    }
  } catch (err) {
    log(`Tag migration failed: ${String(err)}`);
    const open = 'Open Settings (JSON)';
    void vscode.window
      .showWarningMessage(
        'Secondary Explorer could not move tags from "secondaryExplorer.paths" to "secondaryExplorer.tags". Your settings were left unchanged and the migration will retry next time.',
        open,
      )
      .then((choice) => {
        if (choice === open) void vscode.commands.executeCommand('workbench.action.openSettingsJson');
      });
  } finally {
    running = false;
  }
}

async function migrateScope(scopeName: string, target: vscode.ConfigurationTarget) {
  const paths = ownPaths(target);
  if (!paths?.some(hasLegacyTags)) return;

  const tags: TagRecord = { ...ownTags(target) };
  const expected = new Map<number, Array<[tag: string, key: string]>>();
  const blocked = new Set<number>();
  let changed = false;

  paths.forEach((entry, index) => {
    if (!hasLegacyTags(entry)) return;
    const basePath = typeof entry.basePath === 'string' && entry.basePath ? entry.basePath : '${workspaceFolder}';
    const raw = (extractVariableAndValue(basePath)[0] || '').trim();
    const pairs: Array<[string, string]> = [];
    expected.set(index, pairs);

    for (const tag of toTagList(entry.tags)) {
      const existing = tags[tag];
      if (existing !== undefined && !Array.isArray(existing)) {
        log(`Tag migration (${scopeName}): "${tag}" is not an array in secondaryExplorer.tags. Keeping legacy tags.`);
        blocked.add(index);
        continue;
      }
      const list = [...((existing as unknown[] | undefined) ?? [])];
      const key = entryKey(raw);
      if (!list.some((item) => typeof item === 'string' && entryKey(item) === key)) {
        list.push(raw);
        changed = true;
      }
      if (existing === undefined) changed = true;
      tags[tag] = list;
      pairs.push([tag, key]);
    }
  });

  if (changed) {
    await Settings.writeScoped('tags', tags, target);
    const written = ownTags(target);
    expected.forEach((pairs, index) => {
      const ok = pairs.every(([tag, key]) => {
        const list = written?.[tag];
        return Array.isArray(list) && list.some((item) => typeof item === 'string' && entryKey(item) === key);
      });
      if (!ok) blocked.add(index);
    });
  }

  const cleaned = paths.map((entry, index) => {
    if (!hasLegacyTags(entry) || blocked.has(index)) return entry;
    const { tags: _tags, ...rest } = entry;
    return rest;
  });
  if (cleaned.some((entry, i) => entry !== paths[i])) {
    await Settings.writeScoped('paths', cleaned, target);
    log(`Tag migration (${scopeName}): moved legacy path tags to secondaryExplorer.tags.`);
  }
}
