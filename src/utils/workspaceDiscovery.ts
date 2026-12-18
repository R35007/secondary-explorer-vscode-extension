import fsx from 'fs-extra';
import { isCodeWorkspaceFile, MAX_WORKSPACE_FILE_BYTES, parseCodeWorkspace, ParsedCodeWorkspace } from './codeWorkspace';

/** Reads and parses each file. Failures are returned, never thrown, so one bad file cannot stop a batch. */
export async function loadWorkspaceFiles(files: readonly string[], signal?: AbortSignal): Promise<ParsedCodeWorkspace[]> {
  const results: ParsedCodeWorkspace[] = [];
  for (const file of files) {
    if (signal?.aborted) break;
    if (!isCodeWorkspaceFile(file)) {
      results.push({ ok: false, file, error: 'Not a .code-workspace file.' });
      continue;
    }
    try {
      const { size } = await fsx.stat(file);
      if (size > MAX_WORKSPACE_FILE_BYTES) {
        results.push({ ok: false, file, error: 'File is larger than 1 MB.' });
        continue;
      }
      results.push(parseCodeWorkspace(await fsx.readFile(file, 'utf8'), file));
    } catch (err) {
      results.push({ ok: false, file, error: err instanceof Error ? err.message : String(err) });
    }
  }
  return results;
}
