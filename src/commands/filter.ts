import * as vscode from 'vscode';
import { Commands } from '../constants';
import { TreeDataProvider } from '../providers/TreeDataProvider';
import { compileQuickFilter } from '../utils/quickFilter';

export function getFilterCommands(provider: TreeDataProvider) {
  const quickFilter = async () => {
    const value = await vscode.window.showInputBox({
      title: 'Quick Filter',
      prompt: 'Show only files matching a glob, such as *.md or *{test,spec}*. Leave empty to clear the filter.',
      placeHolder: '*.md',
      value: provider.sessionFilter?.glob,
      validateInput: (input) => (input.trim() ? compileQuickFilter(input).error : undefined),
    });
    if (value === undefined) return;
    provider.sessionFilter = value.trim() ? compileQuickFilter(value).filter : undefined;
  };

  const clearQuickFilter = () => {
    provider.sessionFilter = undefined;
  };

  return { [Commands.QuickFilter]: quickFilter, [Commands.ClearQuickFilter]: clearQuickFilter };
}
