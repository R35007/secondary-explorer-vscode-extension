export interface ContentCacheEntry {
  mtimeMs: number;
  size: number;
  matched: boolean;
  /** 1-based line of the first match. */
  line?: number;
}

const MAX_ENTRIES = 50_000;

/** Per-file content-match cache. Entries are partitioned by query signature and validated against mtime/size on read. */
export class ContentCache {
  private readonly bySignature = new Map<string, Map<string, ContentCacheEntry>>();
  private count = 0;

  get(signature: string, key: string, mtimeMs: number, size: number): ContentCacheEntry | undefined {
    const bucket = this.bySignature.get(signature);
    const entry = bucket?.get(key);
    if (!bucket || !entry) return undefined;
    if (entry.mtimeMs !== mtimeMs || entry.size !== size) {
      bucket.delete(key);
      this.count--;
      return undefined;
    }
    // refresh recency
    bucket.delete(key);
    bucket.set(key, entry);
    return entry;
  }

  set(signature: string, key: string, entry: ContentCacheEntry): void {
    let bucket = this.bySignature.get(signature);
    if (!bucket) this.bySignature.set(signature, (bucket = new Map()));
    if (!bucket.delete(key)) this.count++;
    bucket.set(key, entry);
    if (this.count > MAX_ENTRIES) this.evict();
  }

  invalidateFile(key: string): void {
    for (const bucket of this.bySignature.values()) {
      if (bucket.delete(key)) this.count--;
    }
  }

  /** Drops signatures that are no longer configured. */
  retainSignatures(active: Set<string>): void {
    for (const [signature, bucket] of this.bySignature) {
      if (active.has(signature)) continue;
      this.count -= bucket.size;
      this.bySignature.delete(signature);
    }
  }

  clear(): void {
    this.bySignature.clear();
    this.count = 0;
  }

  private evict(): void {
    for (const bucket of this.bySignature.values()) {
      for (const key of bucket.keys()) {
        bucket.delete(key);
        this.count--;
        if (this.count <= MAX_ENTRIES * 0.9) return;
      }
    }
  }
}
