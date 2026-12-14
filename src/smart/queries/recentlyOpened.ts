import * as fs from 'fs';
import { passesFilters, pathKey } from '../pathUtil';
import { SmartQuery, SmartResult } from '../types';
import { finish } from './common';

export const recentlyOpenedQuery: SmartQuery<'recentlyOpened'> = {
  kind: 'recentlyOpened',
  async run(root, cfg, deps, ctx) {
    const seen = new Set<string>();
    const results: SmartResult[] = [];
    let truncated = false;

    // RecentFiles is ordered most-recent first
    for (const filePath of deps.recentFiles()) {
      if (ctx.signal.aborted) break;
      const key = pathKey(filePath);
      if (seen.has(key) || !passesFilters(root, filePath)) continue;
      seen.add(key);
      let stats: fs.Stats;
      try {
        stats = await fs.promises.stat(filePath);
      } catch {
        continue;
      }
      if (!stats.isFile()) continue;
      if (results.length >= cfg.limit) {
        truncated = true;
        break;
      }
      results.push({ filePath, mtimeMs: stats.mtimeMs, size: stats.size });
    }
    return finish(ctx, results, truncated);
  },
};
