import * as fsx from 'fs-extra';
import * as path from 'path';
import * as vscode from 'vscode';
import { getEmojiAssetUri } from '../utils/emoji';

type IconQuickPickItem = vscode.QuickPickItem &
  ({ action: 'browse' | 'reset' | 'emoji' } | { action: 'icon'; id: string });

type EmojiQuickPickItem = vscode.QuickPickItem & { id: string };

async function pickEmoji(context: vscode.ExtensionContext, currentIcon?: string): Promise<string | undefined> {
  const catalog: unknown = await fsx.readJson(vscode.Uri.joinPath(context.extensionUri, 'media', 'emoji.json').fsPath);
  if (
    !Array.isArray(catalog) ||
    !catalog.length ||
    !catalog.every(
      (entry): entry is [string, string] =>
        Array.isArray(entry) &&
        entry.length === 2 &&
        typeof entry[0] === 'string' &&
        /^[a-f0-9]+(?:-[a-f0-9]+)*$/.test(entry[0]) &&
        typeof entry[1] === 'string' &&
        !!entry[1],
    )
  ) {
    throw new Error('The bundled emoji catalog is invalid.');
  }

  const emojis: EmojiQuickPickItem[] = catalog.map(([id, name]) => ({
    label: name,
    description: currentIcon === `emoji:${id}` ? 'Current' : undefined,
    iconPath: getEmojiAssetUri(context.extensionUri, id),
    id,
  }));
  const selected = await vscode.window.showQuickPick(emojis, {
    title: 'Choose an emoji',
    placeHolder: 'Search emojis by name',
  });
  return selected ? `emoji:${selected.id}` : undefined;
}

export async function pickRootIcon(context: vscode.ExtensionContext, currentIcon?: string): Promise<string | null | undefined> {
  const [major, minor] = vscode.version.split('.').map(Number);
  const catalogFile = major > 1 || (major === 1 && minor >= 150) ? 'product-icons.json' : 'product-icons-baseline.json';
  const catalog: unknown = await fsx.readJson(vscode.Uri.joinPath(context.extensionUri, 'media', catalogFile).fsPath);
  if (
    !Array.isArray(catalog) ||
    !catalog.length ||
    !catalog.every((id): id is string => typeof id === 'string' && /^[a-z0-9-]+$/.test(id))
  ) {
    throw new Error('The bundled product icon catalog is invalid.');
  }

  const icons: IconQuickPickItem[] = catalog.map((id) => ({
    label: id,
    description: id === currentIcon ? 'Current' : undefined,
    iconPath: new vscode.ThemeIcon(id),
    action: 'icon',
    id,
  }));
  const initialItems: IconQuickPickItem[] = [
    { label: 'Browse SVG...', iconPath: new vscode.ThemeIcon('file-media'), action: 'browse' },
    { label: 'Default icon', iconPath: new vscode.ThemeIcon('discard'), action: 'reset' },
    { label: 'Emoji', iconPath: new vscode.ThemeIcon('smiley'), action: 'emoji' },
    ...icons,
  ];
  const picker = vscode.window.createQuickPick<IconQuickPickItem>();
  picker.title = 'Change icon';
  picker.placeholder = 'Search icons or browse for an SVG';
  picker.items = initialItems;

  const selected = await new Promise<IconQuickPickItem | undefined>((resolve) => {
    let finished = false;
    const finish = (item?: IconQuickPickItem) => {
      if (finished) return;
      finished = true;
      picker.dispose();
      resolve(item);
    };

    picker.onDidChangeValue((value) => {
      picker.items = value ? icons : initialItems;
    });
    picker.onDidAccept(() => {
      const item = picker.selectedItems[0];
      if (item) finish(item);
    });
    picker.onDidHide(() => finish());
    picker.show();
  });

  if (!selected) return undefined;
  if (selected.action === 'reset') return null;
  if (selected.action === 'icon') return selected.id;
  if (selected.action === 'emoji') return pickEmoji(context, currentIcon);

  const selection = await vscode.window.showOpenDialog({
    title: 'Choose an SVG icon',
    canSelectFiles: true,
    canSelectFolders: false,
    canSelectMany: false,
    filters: { 'SVG images': ['svg'] },
  });
  if (!selection?.length) return undefined;
  const file = selection[0];
  if (file.scheme !== 'file' || path.extname(file.fsPath).toLowerCase() !== '.svg' || !(await fsx.stat(file.fsPath)).isFile()) {
    throw new Error('Choose a local SVG file.');
  }
  return file.fsPath;
}
