import * as fsx from 'fs-extra';
import * as path from 'path';
import * as vscode from 'vscode';
import { Commands } from '../constants';
import { FSItem } from '../FSItem';
import { Settings } from '../Settings';
import { getInterpolateObject, getSelectedItems, log, pickPatterns, safePromise } from '../utils';
import {
    ActionError,
    ActionItem,
    ActionItemSetting,
    ActionSubject,
    ActionTarget,
    buildActionVars,
    detectShell,
    joinArgs,
    parseEnvFile,
    ResolvedAction,
    resolveAction,
    splitArgs,
} from '../utils/actionItem';
import { normalizePatterns } from '../utils/filteredFolder';

const MAX_PICK_DESCRIPTION = 80;

/** Starting values for a new action, so the prompts show what a finished action looks like. */
const EXAMPLE_ACTION: ActionItemSetting = {
  name: 'Run Jest test',
  command: 'npx jest',
  args: ['--config', 'libs/core/jest.config.ts', '--runTestsByPath', '${filePath}'],
  target: 'file',
  include: ['*.test.ts', '*.test.tsx'],
  cwd: '${rootPath}',
  terminal: 'reuse',
  terminalName: 'Jest',
};

export function getActionItemCommands(context: vscode.ExtensionContext, treeView: vscode.TreeView<FSItem>) {
  const reusable = new Map<string, vscode.Terminal>();
  context.subscriptions.push(
    vscode.window.onDidCloseTerminal((closed) => {
      for (const [key, terminal] of reusable) if (terminal === closed) reusable.delete(key);
    }),
  );

  const fail = (message: string) => {
    log(`Action item: ${message}`);
    void vscode.window.showErrorMessage(message);
  };

  const pickAction = async (actions: ActionItem[]) => {
    const choice = await vscode.window.showQuickPick(
      actions.map((action) => ({
        label: action.name ?? action.command,
        description: action.name ? action.command.slice(0, MAX_PICK_DESCRIPTION) : undefined,
        action,
      })),
      { placeHolder: 'Select the action to run', title: 'Run Action' },
    );
    return choice?.action;
  };

  /** The variables and settings are resolved when the icon is clicked, so they always match the clicked item. */
  const resolve = (action: ActionItem, item: FSItem): ResolvedAction | undefined => {
    const root = item.actionRoot!;
    const folders = vscode.workspace.workspaceFolders ?? [];
    const interpolate = getInterpolateObject();
    const subject: ActionSubject = { path: item.basePath, kind: item.type, isRoot: item.isRoot };
    const vars = buildActionVars(subject, root, {
      workspaceFolders: interpolate.workspaceFolders,
      workspaceFolderNames: folders.map((folder) => folder.name),
      userHome: interpolate.userHome,
      env: process.env,
    });
    try {
      return resolveAction(action, vars, detectShell(vscode.env.shell), root.basePath);
    } catch (err) {
      if (err instanceof ActionError) fail(`${action.name ?? action.command}: ${err.message}`);
      else fail(`${action.name ?? action.command}: ${String(err)}`);
      return undefined;
    }
  };

  /** The folder to run in, or an error message. A file path runs in its parent folder. */
  const resolveCwd = async (cwd: string): Promise<string | undefined> => {
    const [stats] = await safePromise(fsx.stat(cwd));
    if (!stats) return undefined;
    return stats.isDirectory() ? cwd : path.dirname(cwd);
  };

  const readEnvFiles = async (files: string[]): Promise<Record<string, string> | undefined> => {
    const env: Record<string, string> = {};
    for (const file of files) {
      const [text, error] = await safePromise(fsx.readFile(file, 'utf8'));
      if (text === undefined) {
        fail(`Cannot read the env file "${file}": ${error?.message ?? 'unknown error'}`);
        return undefined;
      }
      Object.assign(env, parseEnvFile(text));
    }
    return env;
  };

  const run = async (item?: FSItem) => {
    const target = item ?? getSelectedItems(treeView).at(-1);
    if (!target) return;
    const actions = target.getApplicableActions();
    if (!actions.length) {
      void vscode.window.showInformationMessage('No action is configured for this item.');
      return;
    }
    const action = actions.length === 1 ? actions[0] : await pickAction(actions);
    if (!action) return;

    const resolved = resolve(action, target);
    if (!resolved) return;

    const cwd = await resolveCwd(resolved.cwd);
    if (!cwd) {
      fail(`The working directory "${resolved.cwd}" does not exist.`);
      return;
    }
    const fileEnv = await readEnvFiles(resolved.envFiles);
    if (!fileEnv) return;

    const env = { ...fileEnv, ...resolved.env };
    const key = JSON.stringify([resolved.terminalName, cwd, env]);
    let terminal = resolved.terminal === 'reuse' ? reusable.get(key) : undefined;
    if (terminal?.exitStatus !== undefined) terminal = undefined;
    if (!terminal) {
      terminal = vscode.window.createTerminal({ name: resolved.terminalName, cwd, env: Object.keys(env).length ? env : undefined });
      if (resolved.terminal === 'reuse') reusable.set(key, terminal);
    }

    terminal.show(!resolved.focus);
    terminal.sendText(resolved.commandLine);
    log(`Action item: ran "${resolved.commandLine}" in ${cwd}`);
  };

  const toList = (value: string | string[] | undefined) => normalizePatterns(([] as string[]).concat(value ?? []));

  const configure = async (item?: FSItem) => {
    const target = item ?? getSelectedItems(treeView).at(-1);
    if (!target?.isRoot || target.rootIndex < 0 || target.smartKey) return;
    try {
      const entry = Settings.paths[target.rootIndex];
      const raw = typeof entry === 'object' && entry ? entry.actionItem : undefined;
      const list: ActionItemSetting[] = raw === undefined ? [] : [...([] as ActionItemSetting[]).concat(raw)];

      let index = -1;
      if (list.length) {
        const choice = await vscode.window.showQuickPick(
          [
            ...list.map((existing, i) => ({ label: existing.name || existing.command, description: existing.command, index: i })),
            { label: '$(add) Add a new action', description: undefined, index: -1 },
          ],
          { title: 'Configure Action Item', placeHolder: 'Edit an action or add a new one' },
        );
        if (!choice) return;
        index = choice.index;
      }
      const current: ActionItemSetting = list[index] ?? EXAMPLE_ACTION;

      const name = await vscode.window.showInputBox({
        title: 'Configure Action Item (1/7): Name',
        prompt: 'Label shown when several actions apply to one item. Optional.',
        value: current.name ?? '',
        ignoreFocusOut: true,
      });
      if (name === undefined) return;

      const command = await vscode.window.showInputBox({
        title: 'Configure Action Item (2/7): Command',
        prompt: 'The command to run, for example "npx jest". Variables such as ${filePath} are supported.',
        value: current.command,
        ignoreFocusOut: true,
        validateInput: (input) => (input.trim() ? undefined : 'Enter a command'),
      });
      if (command === undefined) return;

      const args = await vscode.window.showInputBox({
        title: 'Configure Action Item (3/7): Arguments',
        prompt: 'Arguments separated by spaces. Quote a value that contains spaces. Variables such as ${filePath} are supported. Optional.',
        value: joinArgs(current.args ?? []),
        ignoreFocusOut: true,
      });
      if (args === undefined) return;

      const currentTarget = current.target ?? 'file';
      const targetOptions: { label: ActionTarget; description: string }[] = [
        { label: 'file', description: 'Files only' },
        { label: 'folder', description: 'Folders only' },
        { label: 'both', description: 'Files and folders' },
      ];
      const chosenTarget = await vscode.window.showQuickPick(
        [...targetOptions].sort((a, b) => Number(b.label === currentTarget) - Number(a.label === currentTarget)),
        { title: 'Configure Action Item (4/7): Target', placeHolder: 'Which items get the play icon', ignoreFocusOut: true },
      );
      if (!chosenTarget) return;

      const include = await pickPatterns({
        title: 'Configure Action Item (5/7): Include patterns',
        initial: toList(current.include),
        allowEmpty: true,
      });
      if (!include) return;

      const exclude = await pickPatterns({
        title: 'Configure Action Item (6/7): Exclude patterns',
        initial: toList(current.exclude),
        allowEmpty: true,
      });
      if (!exclude) return;

      const cwd = await vscode.window.showInputBox({
        title: 'Configure Action Item (7/7): Working directory',
        prompt: 'Folder the command runs in. Leave empty to run in the folder of the clicked item.',
        value: current.cwd ?? '',
        ignoreFocusOut: true,
      });
      if (cwd === undefined) return;

      const { name: _name, command: _command, args: _args, include: _include, exclude: _exclude, cwd: _cwd, ...rest } = current;
      const argList = splitArgs(args);
      const updated: ActionItemSetting = {
        ...(name.trim() ? { name: name.trim() } : {}),
        command: command.trim(),
        ...(argList.length ? { args: argList } : {}),
        ...rest,
        target: chosenTarget.label,
        ...(include.length ? { include } : {}),
        ...(exclude.length ? { exclude } : {}),
        ...(cwd.trim() ? { cwd: cwd.trim() } : {}),
      };

      if (index < 0) list.push(updated);
      else list[index] = updated;
      const actionItem = list.length === 1 ? list[0] : list;
      if (await Settings.updatePathConfig(target.rootIndex, { actionItem })) {
        log(`Configured action "${updated.name ?? updated.command}" of "${target.basePath}"`);
      }
    } catch (err) {
      log(`Failed to configure action item: ${String(err)}`);
      void vscode.window.showErrorMessage(`Could not configure the action item: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  return { [Commands.RunActionItem]: run, [Commands.ConfigureActionItem]: configure };
}
