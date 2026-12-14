import { scanFiles } from '../scan';
import { TopN } from '../topN';
import { SmartQuery, SmartResult } from '../types';
import { bySizeDesc, finish, scanNotes } from './common';

export const largerThanQuery: SmartQuery<'largerThan'> = {
  kind: 'largerThan',
  async run(root, cfg, _deps, ctx) {
    const top = new TopN<SmartResult>(cfg.limit, bySizeDesc);
    const summary = await scanFiles(root, { signal: ctx.signal }, ({ filePath, stats }) => {
      if (stats.size > cfg.minBytes) top.add({ filePath, mtimeMs: stats.mtimeMs, size: stats.size });
    });
    return finish(ctx, top.toArray(), top.truncated, scanNotes(summary));
  },
};
