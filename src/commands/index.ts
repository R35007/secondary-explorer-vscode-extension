import * as vscode from 'vscode';
import { FSItem } from '../FSItem';
import { TreeDataProvider } from '../providers/TreeDataProvider';
import { log } from '../utils';
import { getActionItemCommands } from './actionItem';
import { getCrudCommands } from './crud';
import { getClipboardHistoryCommands } from './clipboardHistory';
import { getFilterCommands } from './filter';
import { getGeneralCommands } from './general';
import { getRevealCommands } from './reveal';
import { getSearchCommands } from './search';
import { getToggleCommands } from './toggle';
import { getWorkspaceCommands } from './workspaces';
import type { UndoManager } from '../UndoManager';

export function registerCommands(
  context: vscode.ExtensionContext,
  treeView: vscode.TreeView<FSItem>,
  provider: TreeDataProvider,
  undoManager: UndoManager,
) {
  const commands = {
    ...getGeneralCommands(context, treeView, provider),
    ...getCrudCommands(treeView, provider, undoManager),
    ...getRevealCommands(treeView, provider),
    ...getToggleCommands(treeView),
    ...getSearchCommands(),
    ...getFilterCommands(provider),
    ...getWorkspaceCommands(),
    ...getClipboardHistoryCommands(treeView),
    ...getActionItemCommands(context, treeView),
  };

  for (let [command, callback] of Object.entries(commands)) {
    context.subscriptions.push(vscode.commands.registerCommand(command, callback));
  }
  log('Commands registered');
  return commands;
}
