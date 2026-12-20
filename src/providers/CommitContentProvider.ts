import * as vscode from 'vscode';
import { readFileAtRevision } from '../smart/gitLog';
import { parseCommitFileUri } from './commitUri';

/** Serves a file as it was in a Git commit, read-only. */
export class CommitContentProvider implements vscode.TextDocumentContentProvider {
  async provideTextDocumentContent(uri: vscode.Uri, token: vscode.CancellationToken): Promise<string> {
    const ref = parseCommitFileUri(uri);
    if (!ref) return 'This commit file link is not valid.';
    const controller = new AbortController();
    token.onCancellationRequested(() => controller.abort());
    const result = await readFileAtRevision(ref.repoRoot, ref.revision, ref.filePath, controller.signal);
    return result.ok ? result.value : `Could not read "${ref.filePath}" from commit ${ref.revision.slice(0, 7)}.\n\n${result.error}`;
  }
}
