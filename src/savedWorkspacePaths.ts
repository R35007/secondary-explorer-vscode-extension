import { pathKey, resolveTagPath } from './utils';
import { stableStringify } from './utils/savedWorkspaces';

export const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
export const isSmartEntry = (entry: unknown) => isRecord(entry) && !!entry.smart;
export const entryPath = (entry: unknown): string | undefined =>
  typeof entry === 'string' ? entry : isRecord(entry) && typeof entry.basePath === 'string' ? entry.basePath : undefined;
export const entryName = (entry: unknown): string | undefined => (isRecord(entry) && typeof entry.name === 'string' && entry.name.trim() ? entry.name : undefined);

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
