import * as vscode from 'vscode';
import { FSItem } from '../FSItem';
import { TreeDataProvider } from '../providers/TreeDataProvider';
import { log } from '../utils';
import { getCrudCommands, UndoAction } from './crud';
import { getGeneralCommands } from './general';
import { getRevealCommands } from './reveal';
import { getSearchCommands } from './search';
import { getToggleCommands } from './toggle';

export function registerCommands(
  context: vscode.ExtensionContext,
  treeView: vscode.TreeView<FSItem>,
  provider: TreeDataProvider,
  undoState: { action: UndoAction | null },
) {
  const commands = {
    ...getGeneralCommands(context, treeView, provider),
    ...getCrudCommands(treeView, provider, undoState),
    ...getRevealCommands(treeView, provider),
    ...getToggleCommands(treeView),
    ...getSearchCommands(),
  };

  for (let [command, callback] of Object.entries(commands)) {
    context.subscriptions.push(vscode.commands.registerCommand(`secondary-explorer.${command}`, callback));
  }
  log('Commands registered');
}
