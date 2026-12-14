import * as fs from 'fs';
import * as path from 'path';
import { StringDecoder } from 'string_decoder';
import { ContentCache } from './contentCache';
import { buildRegex } from './parse';
import { pathKey } from './pathUtil';
import { runPool } from './pool';
import { ContainsConfig, ContentMatcher, QueryContext, SmartResult, SmartRoot } from './types';

export const MAX_FILE_BYTES = 1024 * 1024;
export const MAX_CANDIDATES = 20_000;
export const MAX_LINE_CHARS = 10_000;
const SNIFF_BYTES = 8192;
const CONCURRENCY = 8;

const BINARY_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.bmp', '.ico', '.webp', '.tif', '.tiff', '.psd', '.svgz',
  '.zip', '.gz', '.tgz', '.bz2', '.xz', '.7z', '.rar', '.tar', '.jar', '.war', '.vsix', '.nupkg',
  '.exe', '.dll', '.so', '.dylib', '.bin', '.obj', '.o', '.a', '.lib', '.pdb', '.class', '.wasm', '.node',
  '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx',
  '.mp3', '.mp4', '.mov', '.avi', '.mkv', '.wav', '.flac', '.ogg', '.webm',
  '.woff', '.woff2', '.ttf', '.otf', '.eot', '.sqlite', '.db', '.lock',
]); // prettier-ignore

export function isLikelyBinaryExtension(filePath: string): boolean {
  return BINARY_EXTENSIONS.has(path.extname(filePath).toLowerCase());
}

/** Streams a file and returns the first matching line. Binary files (NUL byte in the first 8 KB) never match. */
export function findFirstMatch(filePath: string, regex: RegExp, signal: AbortSignal): Promise<{ matched: boolean; line?: number }> {
  return new Promise((resolve, reject) => {
    const stream = fs.createReadStream(filePath, { highWaterMark: 64 * 1024 });
    const decoder = new StringDecoder('utf8');
    let carry = '';
    let skippingLongLine = false;
    let lineNo = 0;
    let first = true;
    let done = false;

    const finish = (result: { matched: boolean; line?: number } | Error) => {
      if (done) return;
      done = true;
      signal.removeEventListener('abort', onAbort);
      stream.destroy();
      if (result instanceof Error) reject(result);
      else resolve(result);
    };
    const onAbort = () => finish({ matched: false });
    signal.addEventListener('abort', onAbort, { once: true });

    const testLine = (line: string): boolean => {
      lineNo++;
      if (line.length > MAX_LINE_CHARS) return false;
      return regex.test(line.endsWith('\r') ? line.slice(0, -1) : line);
    };

    stream.on('data', (chunk: string | Buffer) => {
      const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
      if (first) {
        first = false;
        if (buf.subarray(0, SNIFF_BYTES).includes(0)) return finish({ matched: false });
      }
      const lines = (carry + decoder.write(buf)).split('\n');
      carry = lines.pop() ?? '';
      for (const line of lines) {
        if (skippingLongLine) {
          skippingLongLine = false;
          lineNo++;
          continue;
        }
        if (testLine(line)) return finish({ matched: true, line: lineNo });
      }
      if (carry.length > MAX_LINE_CHARS) {
        carry = '';
        skippingLongLine = true;
      }
    });
    stream.on('end', () => {
      if (skippingLongLine) return finish({ matched: false });
      carry += decoder.end();
      finish(carry && testLine(carry) ? { matched: true, line: lineNo } : { matched: false });
    });
    stream.on('error', (err) => finish(err));
  });
}

/** Baseline matcher: reads candidates (already sorted by preference) with bounded concurrency and a per-file cache. */
export function createStreamMatcher(cache: ContentCache): ContentMatcher {
  return {
    async search(_root: SmartRoot, cfg: ContainsConfig, candidates: SmartResult[], ctx: QueryContext) {
      const regex = buildRegex(cfg.pattern, cfg.isRegex, cfg.caseSensitive);
      const outcomes: Array<{ matched: boolean; line?: number } | undefined> = new Array(candidates.length);
      let prefix = 0;
      let found = 0;
      let limitIndex = -1;

      const shouldStop = () => ctx.signal.aborted || found >= cfg.limit;
      const advance = () => {
        while (prefix < candidates.length && outcomes[prefix] && found < cfg.limit) {
          if (outcomes[prefix]!.matched && ++found >= cfg.limit) limitIndex = prefix;
          prefix++;
        }
      };

      await runPool(
        candidates.length,
        CONCURRENCY,
        async (i) => {
          const c = candidates[i];
          const key = pathKey(c.filePath);
          // entries are validated against mtime/size, so a manual refresh can safely reuse them
          const cached = cache.get(cfg.signature, key, c.mtimeMs ?? 0, c.size ?? 0);
          if (cached) {
            outcomes[i] = cached;
          } else {
            try {
              const r = await findFirstMatch(c.filePath, regex, ctx.signal);
              outcomes[i] = r;
              if (!ctx.signal.aborted) cache.set(cfg.signature, key, { mtimeMs: c.mtimeMs ?? 0, size: c.size ?? 0, ...r });
            } catch {
              outcomes[i] = { matched: false };
            }
          }
          advance();
        },
        shouldStop,
      );

      const results: SmartResult[] = [];
      for (let i = 0; i < prefix && results.length < cfg.limit; i++) {
        const o = outcomes[i];
        if (o?.matched) results.push({ ...candidates[i], detail: o.line ? `line ${o.line}` : undefined });
      }
      return { results, truncated: limitIndex >= 0 && limitIndex < candidates.length - 1, notes: [] };
    },
  };
}
