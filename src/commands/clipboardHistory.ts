import * as vscode from 'vscode';
import { ClipboardHistory } from '../ClipboardHistory';
import { Commands } from '../constants';
import { FSItem } from '../FSItem';
import { getSelectedItems, safePromise } from '../utils';

export function getClipboardHistoryCommands(treeView: vscode.TreeView<FSItem>) {
  const entryOf = (item?: FSItem) => {
    const row = (item ?? getSelectedItems(treeView).at(-1))?.virtual;
    return row?.kind === 'clipboardEntry' ? row : undefined;
  };

  /** The editor that had the cursor before the tree was clicked, or any visible one. */
  const targetEditor = () => vscode.window.activeTextEditor ?? vscode.window.visibleTextEditors.find((e) => e.viewColumn !== undefined);

  const pasteEntry = async (item?: FSItem) => {
    const row = entryOf(item);
    if (!row) return;
    const editor = targetEditor();
    const [inserted, error] = editor
      ? await safePromise(
          Promise.resolve(
            editor.edit((builder) => editor.selections.forEach((selection) => builder.replace(selection, row.text)), {
              undoStopBefore: true,
              undoStopAfter: true,
            }),
          ),
        )
      : [false, undefined];
    if (inserted) {
      await vscode.window.showTextDocument(editor!.document, { viewColumn: editor!.viewColumn, selection: editor!.selection, preserveFocus: false });
      return;
    }
    if (error) void vscode.window.showErrorMessage(`Could not paste: ${error.message}`);
    // No editor to paste into, or it is read-only: keep the text available
    ClipboardHistory.markSeen(row.text);
    await vscode.env.clipboard.writeText(row.text);
    void vscode.window.showInformationMessage('There is no editable editor to paste into. The text was copied to the clipboard.');
  };

  const copyEntry = async (item?: FSItem) => {
    const row = entryOf(item);
    if (!row) return;
    // Mark first, so the next poll does not move the entry to the top
    ClipboardHistory.markSeen(row.text);
    await vscode.env.clipboard.writeText(row.text);
    void vscode.window.setStatusBarMessage('Copied to clipboard', 3000);
  };

  const deleteEntry = async (item?: FSItem) => {
    const row = entryOf(item);
    if (row) await ClipboardHistory.remove(row.id);
  };

  const clearHistory = async () => {
    const count = ClipboardHistory.list.length;
    if (!count) {
      void vscode.window.showInformationMessage('The clipboard history is already empty.');
      return;
    }
    const clear = 'Clear All';
    const choice = await vscode.window.showWarningMessage(
      `Clear all ${count} copied item${count === 1 ? '' : 's'}?`,
      { modal: true, detail: 'This cannot be undone.' },
      clear,
    );
    if (choice === clear) await ClipboardHistory.clear();
  };

  return {
    [Commands.PasteClipboardEntry]: pasteEntry,
    [Commands.CopyClipboardEntry]: copyEntry,
    [Commands.DeleteClipboardEntry]: deleteEntry,
    [Commands.ClearClipboardHistory]: clearHistory,
    [Commands.PauseClipboardCapture]: () => ClipboardHistory.setPaused(true),
    [Commands.ResumeClipboardCapture]: () => ClipboardHistory.setPaused(false),
  };
}
