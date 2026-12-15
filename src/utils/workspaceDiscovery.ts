import fg from 'fast-glob';
import fsx from 'fs-extra';
import { isCodeWorkspaceFile, MAX_WORKSPACE_FILE_BYTES, parseCodeWorkspace, ParsedCodeWorkspace } from './codeWorkspace';

/** Finds `.code-workspace` files below a folder. */
export async function findWorkspaceFiles(root: string, signal?: AbortSignal): Promise<string[]> {
  const files: string[] = [];
  const stream = fg.stream(['**/*.code-workspace'], {
    cwd: root,
    absolute: true,
    onlyFiles: true,
    followSymbolicLinks: false,
    caseSensitiveMatch: false,
    dot: true,
  });

  for await (const entry of stream) {
    if (signal?.aborted) break;
    files.push(String(entry));
  }
  return files;
}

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
