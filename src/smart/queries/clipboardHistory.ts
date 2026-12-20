import { SmartQuery } from '../types';

export const clipboardHistoryQuery: SmartQuery<'clipboardHistory'> = {
  kind: 'clipboardHistory',
  async run(_root, cfg, deps, ctx) {
    if (ctx.signal.aborted) return { status: 'aborted' };
    const all = deps.clipboardHistory();
    return { status: 'ok', results: [], truncated: all.length > cfg.limit, notes: [], clipboard: all.slice(0, cfg.limit) };
  },
};
