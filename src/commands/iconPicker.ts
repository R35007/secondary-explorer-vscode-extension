import * as fsx from 'fs-extra';
import * as path from 'path';
import * as vscode from 'vscode';
import { getEmojiAssetUri } from '../utils/emoji';

type IconQuickPickItem = vscode.QuickPickItem &
  ({ action: 'browse' | 'reset' | 'emoji' } | { action: 'icon'; id: string });

type EmojiQuickPickItem = vscode.QuickPickItem & { id: string };

const SELECTED = '$(check) Selected';
const BACK = Symbol('back');

async function pickEmoji(context: vscode.ExtensionContext, currentIcon?: string): Promise<string | typeof BACK | undefined> {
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
    description: currentIcon === `emoji:${id}` ? SELECTED : undefined,
    iconPath: getEmojiAssetUri(context.extensionUri, id),
    id,
  }));
  const currentIndex = emojis.findIndex((item) => item.description === SELECTED);
  if (currentIndex > 0) emojis.unshift(...emojis.splice(currentIndex, 1));

  const picker = vscode.window.createQuickPick<EmojiQuickPickItem>();
  picker.title = 'Choose an emoji';
  picker.placeholder = 'Search emojis by name';
  picker.items = emojis;
  picker.buttons = [vscode.QuickInputButtons.Back];
  if (currentIndex >= 0) picker.activeItems = [emojis[0]];

  const selected = await new Promise<EmojiQuickPickItem | typeof BACK | undefined>((resolve) => {
    let finished = false;
    const finish = (item?: EmojiQuickPickItem | typeof BACK) => {
      if (finished) return;
      finished = true;
      picker.dispose();
      resolve(item);
    };

    picker.onDidTriggerButton((button) => {
      if (button === vscode.QuickInputButtons.Back) finish(BACK);
    });
    picker.onDidAccept(() => {
      const item = picker.selectedItems[0];
      if (item) finish(item);
    });
    picker.onDidHide(() => finish());
    picker.show();
  });
  if (selected === BACK) return BACK;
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
    iconPath: new vscode.ThemeIcon(id),
    action: 'icon',
    id,
  }));
  const currentIconIndex = currentIcon ? icons.findIndex((item) => item.action === 'icon' && item.id === currentIcon) : -1;
  const [currentIconItem] = currentIconIndex >= 0 ? icons.splice(currentIconIndex, 1) : [];
  if (currentIconItem) currentIconItem.description = SELECTED;

  const currentEmojiId = /^emoji:([a-f0-9]+(?:-[a-f0-9]+)*)$/.exec(currentIcon ?? '')?.[1];
  const isSvg = !!currentIcon && !currentIconItem && !currentEmojiId;
  const browseItem: IconQuickPickItem = {
    label: 'Browse SVG...',
    description: isSvg ? SELECTED : undefined,
    detail: isSvg ? currentIcon : undefined,
    iconPath: new vscode.ThemeIcon('file-media'),
    action: 'browse',
  };
  const resetItem: IconQuickPickItem = {
    label: 'Default icon',
    description: currentIcon ? undefined : SELECTED,
    iconPath: new vscode.ThemeIcon('discard'),
    action: 'reset',
  };
  const emojiItem: IconQuickPickItem = {
    label: 'Emoji',
    description: currentEmojiId ? SELECTED : undefined,
    iconPath: currentEmojiId ? getEmojiAssetUri(context.extensionUri, currentEmojiId) : new vscode.ThemeIcon('smiley'),
    action: 'emoji',
  };
  const searchItems = currentIconItem ? [currentIconItem, ...icons] : icons;
  const initialItems: IconQuickPickItem[] = [browseItem, resetItem, ...(currentIconItem ? [currentIconItem] : []), emojiItem, ...icons];
  const initialActive = [currentIconItem ?? (currentEmojiId ? emojiItem : isSvg ? browseItem : currentIcon ? undefined : resetItem)].filter(
    (item): item is IconQuickPickItem => !!item,
  );
  const picker = vscode.window.createQuickPick<IconQuickPickItem>();
  picker.title = 'Change icon';
  picker.placeholder = 'Search icons or browse for an SVG';
  picker.items = initialItems;
  picker.activeItems = initialActive;

  const selected = await new Promise<IconQuickPickItem | undefined>((resolve) => {
    let finished = false;
    const finish = (item?: IconQuickPickItem) => {
      if (finished) return;
      finished = true;
      picker.dispose();
      resolve(item);
    };

    picker.onDidChangeValue((value) => {
      picker.items = value ? searchItems : initialItems;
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
  if (selected.action === 'emoji') {
    const emoji = await pickEmoji(context, currentIcon);
    return emoji === BACK ? pickRootIcon(context, currentIcon) : emoji;
  }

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
