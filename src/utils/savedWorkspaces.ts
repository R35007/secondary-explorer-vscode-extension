// Pure helpers for saved workspaces. Must not import `vscode` so they can run under `node --test`.

export const SAVED_WORKSPACES_VERSION = 1;

/** View settings stored with a saved workspace, next to `paths` and `tags`. */
export const WORKSPACE_SETTING_KEYS = [
  'groupByTags',
  'viewAsList',
  'showEmptyDirectories',
  'showUntaggedAtRoot',
  'addFoldersOnly',
  'rootPathSortOrder',
  'itemsSortBy',
  'itemsSortOrderPattern',
  'itemDetails',
  'itemDetailsVisibility',
] as const;

export type WorkspaceSettingKey = (typeof WORKSPACE_SETTING_KEYS)[number];

export type WorkspaceSnapshot = {
  paths: unknown[];
  tags: Record<string, unknown[]>;
  settings: Partial<Record<WorkspaceSettingKey, unknown>>;
};

/** The `.code-workspace` file an entry was imported from, so later imports and syncs update the same entry. */
export type WorkspaceSource = {
  path: string;
  origin: 'import';
};

export type SavedWorkspace = WorkspaceSnapshot & {
  id: string;
  name: string;
  savedAt: string;
  source?: WorkspaceSource;
};

export type SavedWorkspacesFile = {
  version: number;
  workspaces: SavedWorkspace[];
};

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

/** Stable JSON: object keys are sorted so equal values always serialise the same way. */
export function stableStringify(value: unknown): string {
  return JSON.stringify(value, (_key, val) =>
    isRecord(val)
      ? Object.fromEntries(Object.keys(val)
          .sort()
          .map((k) => [k, val[k]]))
      : val,
  );
}

export function snapshotKey(snapshot: WorkspaceSnapshot): string {
  return stableStringify({ paths: snapshot.paths, tags: snapshot.tags, settings: snapshot.settings });
}

export function isSameSnapshot(a: WorkspaceSnapshot, b: WorkspaceSnapshot): boolean {
  return snapshotKey(a) === snapshotKey(b);
}

/** Tag assignments only. Tags without paths (such as the built-in default tags) carry no data, so they are ignored when comparing. */
export function effectiveTags(tags: Record<string, unknown[]>): Record<string, unknown[]> {
  return Object.fromEntries(Object.entries(tags).filter(([, entries]) => Array.isArray(entries) && entries.length > 0));
}

export const sameTags = (a: Record<string, unknown[]>, b: Record<string, unknown[]>) => stableStringify(effectiveTags(a)) === stableStringify(effectiveTags(b));

/** True when two snapshots hold the same data. Unlike `isSameSnapshot`, tags without paths are ignored. */
export function isSameState(a: WorkspaceSnapshot, b: WorkspaceSnapshot): boolean {
  return stableStringify(a.paths) === stableStringify(b.paths) && sameTags(a.tags, b.tags) && stableStringify(a.settings) === stableStringify(b.settings);
}

/**
 * True when loading `saved` would change nothing. Only the view settings the saved workspace stores are compared,
 * because applying it leaves the others untouched (imported `.code-workspace` entries store none).
 */
export function matchesCurrent(saved: WorkspaceSnapshot, current: WorkspaceSnapshot): boolean {
  if (stableStringify(saved.paths) !== stableStringify(current.paths)) return false;
  if (!sameTags(saved.tags, current.tags)) return false;
  return (Object.keys(saved.settings) as WorkspaceSettingKey[]).every(
    (key) => saved.settings[key] === undefined || stableStringify(saved.settings[key]) === stableStringify(current.settings[key]),
  );
}

export function isNameTaken(workspaces: readonly SavedWorkspace[], name: string, ignoreId?: string): boolean {
  const wanted = name.trim().toLowerCase();
  return workspaces.some((w) => w.id !== ignoreId && w.name.trim().toLowerCase() === wanted);
}

export function validateWorkspaceName(workspaces: readonly SavedWorkspace[], name: string, ignoreId?: string): string | undefined {
  if (!name.trim()) return 'Enter a name for the workspace.';
  if (isNameTaken(workspaces, name, ignoreId)) return `A saved workspace named "${name.trim()}" already exists. Choose another name.`;
  return undefined;
}

function normalizeTags(raw: unknown): Record<string, unknown[]> {
  if (!isRecord(raw)) return {};
  return Object.fromEntries(Object.entries(raw).map(([tag, entries]) => [tag, Array.isArray(entries) ? entries : []]));
}

function normalizeSettings(raw: unknown): WorkspaceSnapshot['settings'] {
  if (!isRecord(raw)) return {};
  const settings: WorkspaceSnapshot['settings'] = {};
  for (const key of WORKSPACE_SETTING_KEYS) {
    if (key in raw && raw[key] !== undefined) settings[key] = raw[key];
  }
  return settings;
}

function normalizeSource(raw: unknown): WorkspaceSource | undefined {
  if (!isRecord(raw) || typeof raw.path !== 'string' || !raw.path.trim()) return undefined;
  // Older files may hold other origin values, they all mean an imported file now
  return { path: raw.path, origin: 'import' };
}

/**
 * Reads untrusted file contents. Entries that are malformed or reuse a name/id are dropped,
 * so a hand-edited file can never break the view or the paths that get applied.
 */
export function parseSavedWorkspaces(text: string): { workspaces: SavedWorkspace[]; dropped: number; error?: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    return { workspaces: [], dropped: 0, error: `Invalid JSON: ${err instanceof Error ? err.message : String(err)}` };
  }

  const list = Array.isArray(raw) ? raw : isRecord(raw) ? raw.workspaces : undefined;
  if (!Array.isArray(list)) return { workspaces: [], dropped: 0, error: 'Expected a "workspaces" array.' };

  const workspaces: SavedWorkspace[] = [];
  const ids = new Set<string>();
  let dropped = 0;
  for (const entry of list) {
    if (!isRecord(entry) || typeof entry.name !== 'string' || !entry.name.trim() || !Array.isArray(entry.paths)) {
      dropped++;
      continue;
    }
    const id = typeof entry.id === 'string' && entry.id.trim() ? entry.id : generateId();
    if (ids.has(id) || isNameTaken(workspaces, entry.name)) {
      dropped++;
      continue;
    }
    ids.add(id);
    const source = normalizeSource(entry.source);
    workspaces.push({
      id,
      name: entry.name.trim(),
      savedAt: typeof entry.savedAt === 'string' ? entry.savedAt : new Date().toISOString(),
      paths: entry.paths,
      tags: normalizeTags(entry.tags),
      settings: normalizeSettings(entry.settings),
      ...(source && { source }),
    });
  }
  return { workspaces, dropped };
}

export type IncomingWorkspace = {
  file: string;
  name: string;
  paths: unknown[];
  origin: WorkspaceSource['origin'];
};

export type MergeResult = {
  next: SavedWorkspace[];
  added: number;
  updated: number;
  unchanged: number;
};

function uniqueName(workspaces: readonly SavedWorkspace[], base: string): string {
  if (!isNameTaken(workspaces, base)) return base;
  for (let n = 2; ; n++) {
    const candidate = `${base} (${n})`;
    if (!isNameTaken(workspaces, candidate)) return candidate;
  }
}

/**
 * Applies imported `.code-workspace` files to the saved list. A file that was imported before updates its
 * entry's paths only (the user's name, tags and settings stay), anything else becomes a new entry.
 * `keyOf` compares file paths, so the caller decides about case and separators.
 */
export function mergeImported(
  existing: readonly SavedWorkspace[],
  incoming: readonly IncomingWorkspace[],
  keyOf: (file: string) => string,
  now = new Date().toISOString(),
): MergeResult {
  let next = [...existing];
  let added = 0;
  let updated = 0;
  let unchanged = 0;

  for (const item of incoming) {
    const key = keyOf(item.file);
    const index = next.findIndex((w) => w.source && keyOf(w.source.path) === key);
    if (index < 0) {
      next.push({
        id: generateId(),
        name: uniqueName(next, item.name),
        savedAt: now,
        paths: item.paths,
        tags: {},
        settings: {},
        source: { path: item.file, origin: item.origin },
      });
      added++;
    } else if (stableStringify(next[index].paths) === stableStringify(item.paths)) {
      unchanged++;
    } else {
      next = next.map((w, i) => (i === index ? { ...w, paths: item.paths, savedAt: now } : w));
      updated++;
    }
  }
  return { next, added, updated, unchanged };
}

/**
 * Adds entries to the `paths` setting without repeating what is already there.
 * `keyOf` returns a comparison key for an entry, or undefined when it cannot be resolved (the entry is then compared as JSON).
 */
export function appendPaths(
  current: readonly unknown[],
  incoming: readonly unknown[],
  keyOf: (entry: unknown) => string | undefined,
): { next: unknown[]; added: number; duplicates: number } {
  const keyFor = (entry: unknown) => keyOf(entry) ?? `json:${stableStringify(entry)}`;
  const seen = new Set(current.map(keyFor));
  const next = [...current];
  let duplicates = 0;
  for (const entry of incoming) {
    const key = keyFor(entry);
    if (seen.has(key)) {
      duplicates++;
      continue;
    }
    seen.add(key);
    next.push(entry);
  }
  return { next, added: next.length - current.length, duplicates };
}

/**
 * Removes the path at `index` of a saved workspace. Returns undefined when the workspace is gone or the entry at `index`
 * is no longer `entry`, so a list that changed in the meantime (file reload) is never edited by a stale index.
 */
export function removePathAt(workspaces: readonly SavedWorkspace[], id: string, index: number, entry: unknown): SavedWorkspace[] | undefined {
  return changePathAt(workspaces, id, index, entry, (paths) => paths.filter((_, i) => i !== index));
}

/** Replaces the path at `index` with `replacement`. Returns undefined under the same conditions as `removePathAt`. */
export function replacePathAt(workspaces: readonly SavedWorkspace[], id: string, index: number, entry: unknown, replacement: unknown): SavedWorkspace[] | undefined {
  return changePathAt(workspaces, id, index, entry, (paths) => paths.map((p, i) => (i === index ? replacement : p)));
}

function changePathAt(workspaces: readonly SavedWorkspace[], id: string, index: number, entry: unknown, change: (paths: unknown[]) => unknown[]): SavedWorkspace[] | undefined {
  const target = workspaces.find((w) => w.id === id);
  if (!target || index < 0 || index >= target.paths.length || stableStringify(target.paths[index]) !== stableStringify(entry)) return undefined;
  return workspaces.map((w) => (w.id === id ? { ...w, savedAt: new Date().toISOString(), paths: change(w.paths) } : w));
}

/** The entry with a new location, keeping every other property. */
export function withEntryPath(entry: unknown, newPath: string): unknown {
  return typeof entry === 'string' ? newPath : { ...(entry as Record<string, unknown>), basePath: newPath };
}

/** The entry with a new display name. An empty name removes the name, and a plain string entry becomes an object only when it needs one. */
export function withEntryName(entry: unknown, name: string): unknown {
  const trimmed = name.trim();
  if (typeof entry === 'string') return trimmed ? { basePath: entry, name: trimmed } : entry;
  const { name: _previous, ...rest } = entry as Record<string, unknown>;
  return trimmed ? { ...rest, name: trimmed } : rest;
}

export function serializeSavedWorkspaces(workspaces: readonly SavedWorkspace[]): string {
  const file: SavedWorkspacesFile = { version: SAVED_WORKSPACES_VERSION, workspaces: [...workspaces] };
  return `${JSON.stringify(file, null, 2)}\n`;
}

export function generateId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}
