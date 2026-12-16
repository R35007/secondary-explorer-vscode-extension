import * as fs from 'fs';
import * as path from 'path';
import { isCaseInsensitiveFileSystem } from '../../constants';
import { expandCompanion } from '../parse';
import { relativeTo } from '../pathUtil';
import { runPool } from '../pool';
import { scanFiles } from '../scan';
import { SmartQuery, SmartResult } from '../types';
import { finish, loadIgnore, scanNotes } from './common';

const DECLARATION_FILE_RE = /\.d\.[cm]?ts$/i;
const READDIR_CONCURRENCY = 8;

/** Splits a file name into the `{name}` and `{ext}` placeholder values. `foo.config.ts` -> `foo.config` + `ts`; `Makefile` -> `Makefile` + ``. */
export function splitName(fileName: string): { name: string; ext: string } {
  const dot = fileName.lastIndexOf('.');
  return dot <= 0 || dot === fileName.length - 1 ? { name: fileName, ext: '' } : { name: fileName.slice(0, dot), ext: fileName.slice(dot + 1) };
}

export const missingCompanionQuery: SmartQuery<'missingCompanion'> = {
  kind: 'missingCompanion',
  async run(root, cfg, _deps, ctx) {
    const { template, matcher, usesExt } = cfg.companion;
    const gitignore = await loadIgnore(root, cfg, ctx);

    // directory -> source files in it with the expected companion name
    const wanted = new Map<string, Array<{ filePath: string; companion: string }>>();
    const summary = await scanFiles(root, { signal: ctx.signal, patterns: [cfg.source], gitignore }, ({ filePath }) => {
      const fileName = path.basename(filePath);
      if (DECLARATION_FILE_RE.test(fileName) || matcher.test(fileName)) return;
      const { name, ext } = splitName(fileName);
      if (usesExt && !ext) return;
      const companion = expandCompanion(template, name, ext);
      if (companion === fileName) return;
      const dir = path.dirname(filePath);
      const list = wanted.get(dir);
      if (list) list.push({ filePath, companion });
      else wanted.set(dir, [{ filePath, companion }]);
    });

    // one readdir per folder, independent of include/exclude, so a hidden companion still counts as present
    const dirs = [...wanted.keys()];
    const results: SmartResult[] = [];
    await runPool(
      dirs.length,
      READDIR_CONCURRENCY,
      async (i) => {
        let names: Set<string>;
        try {
          const entries = await fs.promises.readdir(dirs[i]);
          names = new Set(isCaseInsensitiveFileSystem ? entries.map((n) => n.toLowerCase()) : entries);
        } catch {
          return;
        }
        for (const { filePath, companion } of wanted.get(dirs[i])!) {
          if (names.has(isCaseInsensitiveFileSystem ? companion.toLowerCase() : companion)) continue;
          results.push({ filePath, detail: `Missing ${companion}` });
        }
      },
      () => ctx.signal.aborted,
    );

    results.sort((a, b) => relativeTo(root.basePath, a.filePath).localeCompare(relativeTo(root.basePath, b.filePath)));
    const truncated = results.length > cfg.limit;
    return finish(ctx, truncated ? results.slice(0, cfg.limit) : results, truncated, scanNotes(summary));
  },
};
