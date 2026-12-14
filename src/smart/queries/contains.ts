import { isLikelyBinaryExtension, MAX_CANDIDATES, MAX_FILE_BYTES } from '../contentSearch';
import { scanFiles } from '../scan';
import { TopN } from '../topN';
import { SmartQuery, SmartResult } from '../types';
import { byMtimeDesc, finish, scanNotes } from './common';

export const containsQuery: SmartQuery<'contains'> = {
  kind: 'contains',
  async run(root, cfg, deps, ctx) {
    // Most recently modified files are searched first so the limit favours fresh matches
    const candidates = new TopN<SmartResult>(MAX_CANDIDATES, byMtimeDesc);
    const summary = await scanFiles(root, { signal: ctx.signal }, ({ filePath, stats }) => {
      if (stats.size === 0 || stats.size > MAX_FILE_BYTES || isLikelyBinaryExtension(filePath)) return;
      candidates.add({ filePath, mtimeMs: stats.mtimeMs, size: stats.size });
    });
    if (ctx.signal.aborted) return { status: 'aborted' };

    const notes = scanNotes(summary);
    if (candidates.truncated) notes.push(`Only the ${MAX_CANDIDATES} most recently modified files were searched.`);
    const found = await deps.content.search(root, cfg, candidates.toArray(), ctx);
    return finish(ctx, found.results, found.truncated, [...notes, ...found.notes]);
  },
};
