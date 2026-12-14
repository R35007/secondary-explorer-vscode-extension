export const SMART_KEY_PREFIX = 'smart:';
const SMART_KEY_RE = /^smart:[A-Za-z0-9._-]+$/;

export function isSmartKey(value: string): boolean {
  return SMART_KEY_RE.test(value);
}

export function slugify(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'smart';
}

/** Assigns a unique `smart:<id>` key to each entry; later duplicates get a `-2`, `-3`, ... suffix. */
export function assignSmartKeys(entries: Array<{ id?: string; name?: string }>): string[] {
  const used = new Set<string>();
  return entries.map((e) => {
    const base = SMART_KEY_PREFIX + (e.id && /^[A-Za-z0-9._-]+$/.test(e.id) ? e.id : slugify(e.name ?? ''));
    let key = base;
    for (let n = 2; used.has(key.toLowerCase()); n++) key = `${base}-${n}`;
    used.add(key.toLowerCase());
    return key;
  });
}
