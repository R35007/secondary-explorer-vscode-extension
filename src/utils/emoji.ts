import * as vscode from 'vscode';

export function getEmojiAssetUri(extensionUri: vscode.Uri, id: string): vscode.Uri {
  return vscode.Uri.joinPath(extensionUri, 'dist', 'emoji', `${id}.svg`);
}
