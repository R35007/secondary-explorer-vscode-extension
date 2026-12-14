import { scanFiles } from '../scan';
import { TopN } from '../topN';
import { SmartQuery, SmartResult } from '../types';
import { byMtimeDesc, finish, scanNotes } from './common';

export const recentlyModifiedQuery: SmartQuery<'recentlyModified'> = {
  kind: 'recentlyModified',
  async run(root, cfg, deps, ctx) {
    const cutoff = deps.now() - cfg.sinceMs;
    const top = new TopN<SmartResult>(cfg.limit, byMtimeDesc);
    const summary = await scanFiles(root, { signal: ctx.signal }, ({ filePath, stats }) => {
      if (stats.mtimeMs >= cutoff) top.add({ filePath, mtimeMs: stats.mtimeMs, size: stats.size });
    });
    return finish(ctx, top.toArray(), top.truncated, scanNotes(summary));
  },
};
