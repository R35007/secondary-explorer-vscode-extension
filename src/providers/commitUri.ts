import * as vscode from 'vscode';
import { COMMIT_SCHEME } from '../constants';

export interface CommitFileRef {
  repoRoot: string;
  /** `<sha>`, or `<sha>^` to read the version a commit deleted. */
  revision: string;
  /** Path relative to the repository root, with forward slashes. */
  filePath: string;
}

/**
 * The commit is part of the path so that the same file at two commits gets distinct editor tabs,
 * and the file name keeps its extension so VS Code picks the language and icon.
 */
export function buildCommitFileUri({ repoRoot, revision, filePath }: CommitFileRef): vscode.Uri {
  return vscode.Uri.from({
    scheme: COMMIT_SCHEME,
    path: `/${revision.slice(0, 7)}${revision.endsWith('^') ? '^' : ''}/${filePath}`,
    query: JSON.stringify({ repoRoot, revision, filePath }),
  });
}

export function parseCommitFileUri(uri: vscode.Uri): CommitFileRef | undefined {
  try {
    const { repoRoot, revision, filePath } = JSON.parse(uri.query) as Partial<CommitFileRef>;
    return typeof repoRoot === 'string' && typeof revision === 'string' && typeof filePath === 'string' ? { repoRoot, revision, filePath } : undefined;
  } catch {
    return undefined;
  }
}
