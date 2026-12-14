import { scanFiles } from '../scan';
import { TopN } from '../topN';
import { SmartQuery, SmartResult } from '../types';
import { byMtimeAsc, finish, formatAge, loadIgnore, scanNotes } from './common';

const DAY_MS = 86_400_000;

export const olderThanQuery: SmartQuery<'olderThan'> = {
  kind: 'olderThan',
  async run(root, cfg, deps, ctx) {
    const now = deps.now();
    const cutoff = now - cfg.days * DAY_MS;
    const gitignore = await loadIgnore(root, cfg, ctx);
    const top = new TopN<SmartResult>(cfg.limit, byMtimeAsc);
    const summary = await scanFiles(root, { signal: ctx.signal, gitignore }, ({ filePath, stats }) => {
      // a zero or future timestamp means the clock data is unreliable
      if (stats.mtimeMs <= 0 || stats.mtimeMs > now || stats.mtimeMs > cutoff) return;
      top.add({ filePath, mtimeMs: stats.mtimeMs, size: stats.size, detail: `Last modified ${formatAge(now - stats.mtimeMs)}` });
    });
    return finish(ctx, top.toArray(), top.truncated, scanNotes(summary));
  },
};
