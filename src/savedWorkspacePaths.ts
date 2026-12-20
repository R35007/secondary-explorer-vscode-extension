import { smartKindIcon, smartKindLabel } from './smart/parse';
import { SMART_KINDS, SmartKind } from './smart/types';
import { pathKey, resolveTagPath } from './utils';
import { GIT_REPOS_KIND } from './utils/gitRepos';
import { stableStringify } from './utils/savedWorkspaces';

export const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
export const isSmartEntry = (entry: unknown) => isRecord(entry) && !!entry.smart;
/** Codicon of a smart entry, the same one the Add Smart Folder quick pick shows for its kind. */
export const smartEntryIcon = (entry: unknown): string => {
  const kind = isRecord(entry) && isRecord(entry.smart) ? entry.smart.kind : undefined;
  if (kind === GIT_REPOS_KIND) return 'repo';
  return SMART_KINDS.includes(kind as SmartKind) ? smartKindIcon(kind as SmartKind) : 'search';
};
/** Kind name of a smart entry as the Add Smart Folder quick pick words it. */
export const smartEntryLabel = (entry: unknown): string => {
  const smart = isRecord(entry) ? entry.smart : undefined;
  return isRecord(smart) && smart.kind === GIT_REPOS_KIND ? 'Git Repos' : smartKindLabel(smart);
};
export const entryPath = (entry: unknown): string | undefined =>
  typeof entry === 'string' ? entry : isRecord(entry) && typeof entry.basePath === 'string' ? entry.basePath : undefined;
export const entryName = (entry: unknown): string | undefined => (isRecord(entry) && typeof entry.name === 'string' && entry.name.trim() ? entry.name : undefined);
export const entryIcon = (entry: unknown): string | undefined => (isRecord(entry) && typeof entry.icon === 'string' && entry.icon.trim() ? entry.icon : undefined);

/** Absolute path of a `paths` entry, or undefined for smart folders and entries whose variables cannot be resolved here. */
export function resolveEntryPath(entry: unknown): string | undefined {
  if (isSmartEntry(entry)) return undefined;
  const raw = entryPath(entry);
  return raw === undefined ? undefined : resolveTagPath(raw);
}

export const entryKey = (entry: unknown) => {
  const resolved = resolveEntryPath(entry);
  return resolved && pathKey(resolved);
};

/** Comparison key for any entry. Entries that cannot be resolved are compared as JSON. */
export const entryIdentity = (entry: unknown) => entryKey(entry) ?? `json:${stableStringify(entry)}`;
