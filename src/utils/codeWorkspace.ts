// Pure parser for `.code-workspace` files. Must not import `vscode` so it can run under `node --test`.
import { parse, ParseError, printParseErrorCode } from 'jsonc-parser';
import path from 'path';

export const CODE_WORKSPACE_EXTENSION = '.code-workspace';
export const MAX_WORKSPACE_FILE_BYTES = 1024 * 1024;

export type WorkspacePathEntry = string | { basePath: string; name: string };

export type ParsedCodeWorkspace =
  | { ok: true; file: string; paths: WorkspacePathEntry[]; skippedFolders: number }
  | { ok: false; file: string; error: string };

export const isCodeWorkspaceFile = (file: string) => file.toLowerCase().endsWith(CODE_WORKSPACE_EXTENSION);

/** Workspace name used for an imported file, e.g. `C:/work/app.code-workspace` becomes `app`. */
export function workspaceNameFromFile(file: string): string {
  const base = path.basename(file);
  return isCodeWorkspaceFile(base) ? base.slice(0, -CODE_WORKSPACE_EXTENSION.length) || base : base;
}

/**
 * Reads the folders of a `.code-workspace` file. The file is JSONC, so comments and trailing commas are accepted.
 * Relative folder paths are resolved against the folder that contains the file, as VS Code does.
 */
export function parseCodeWorkspace(text: string, file: string): ParsedCodeWorkspace {
  const errors: ParseError[] = [];
  const raw: unknown = parse(text, errors, { allowTrailingComma: true, disallowComments: false });
  if (errors.length) return { ok: false, file, error: `Invalid JSON (${printParseErrorCode(errors[0].error)})` };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, file, error: 'Expected a JSON object.' };

  const folders = (raw as { folders?: unknown }).folders;
  if (!Array.isArray(folders) || !folders.length) return { ok: false, file, error: 'No folders defined.' };

  const dir = path.dirname(file);
  const paths: WorkspacePathEntry[] = [];
  let skippedFolders = 0;
  for (const folder of folders) {
    const entry = folder && typeof folder === 'object' ? (folder as { path?: unknown; name?: unknown }) : undefined;
    // Folders given as a `uri` are remote or virtual, so they cannot be opened as local paths
    if (!entry || typeof entry.path !== 'string' || !entry.path.trim()) {
      skippedFolders++;
      continue;
    }
    const basePath = path.resolve(dir, entry.path.trim());
    const name = typeof entry.name === 'string' ? entry.name.trim() : '';
    paths.push(name ? { basePath, name } : basePath);
  }

  if (!paths.length) return { ok: false, file, error: 'No local folders found.' };
  return { ok: true, file, paths, skippedFolders };
}
