import * as fsx from 'fs-extra';
import * as path from 'path';
import * as vscode from 'vscode';

export function getEmojiAssetUri(extensionUri: vscode.Uri, id: string): vscode.Uri {
  return vscode.Uri.joinPath(extensionUri, 'dist', 'emoji', `${id}.svg`);
}

/** Icon for a configured `icon` value: `emoji:<hex>`, an absolute image path or a codicon id. Undefined when an emoji asset is missing. */
export function resolveConfiguredIcon(extensionUri: vscode.Uri, icon: string): vscode.Uri | vscode.ThemeIcon | undefined {
  if (icon.startsWith('emoji:')) {
    const match = /^emoji:([a-f0-9]+(?:-[a-f0-9]+)*)$/.exec(icon);
    const uri = match ? getEmojiAssetUri(extensionUri, match[1]) : undefined;
    return uri && fsx.existsSync(uri.fsPath) ? uri : undefined;
  }
  return path.isAbsolute(icon) ? vscode.Uri.file(icon) : new vscode.ThemeIcon(icon);
}
