import * as path from 'path';
import * as vscode from 'vscode';
import { isSmartKey } from '../smart/smartKey';
import { normalizePath } from './path';

// Safe (non-evaluating) resolver for paths stored in `secondaryExplorer.tags`.
const TAG_PATH_VARIABLE = /\$\{\s*(workspaceFolders\[(\d+)\]|workspaceFolderBasename|workspaceFolderName|workspaceFolder|userHome)\s*(?::[^}]*)?\}/g;

export function resolveTagPath(raw: string): string | undefined {
  const input = typeof raw === 'string' ? raw.trim().replace(/\\/g, '/') : '';
  if (!input) return undefined;
  // smart folders are tagged by their synthetic key, not by a path
  if (isSmartKey(input)) return input;

  const ctx = getInterpolateObject();
  let unresolved = false;
  const substituted = input.replace(TAG_PATH_VARIABLE, (_match, key: string, index?: string) => {
    let value: string | undefined;
    if (index !== undefined) value = ctx.workspaceFolders[Number(index)];
    else if (key === 'workspaceFolder') value = ctx.workspaceFolder;
    else if (key === 'workspaceFolderBasename') value = ctx.workspaceFolderBasename;
    else if (key === 'workspaceFolderName') value = ctx.workspaceFolderName;
    else if (key === 'userHome') value = ctx.userHome;
    if (!value) unresolved = true;
    return value ?? '';
  });
  if (unresolved || substituted.includes('${')) return undefined;

  let absolute = substituted;
  if (!path.isAbsolute(absolute)) {
    if (!ctx.workspaceFolder) return undefined;
    absolute = path.resolve(ctx.workspaceFolder, absolute);
  }
  const normalized = normalizePath(absolute);
  return normalized || undefined;
}

export function resolveVariables(input: string, hasWorkspaceSetting?: boolean, useAbsolutePath?: boolean): string {
  const normInput = normalizePath(input);
  const interpolateObject = getInterpolateObject();
  const home = normalizePath(interpolateObject.userHome);
  const lowInput = normInput.toLowerCase();

  if (useAbsolutePath) return normInput;

  if (hasWorkspaceSetting) {
    const targets = [
      ...interpolateObject.workspaceFolders.map((p, i) => ({
        path: normalizePath(p),
        key: `\${workspaceFolders[${i}]}`,
      })),
      { path: home, key: '${userHome}' },
    ].sort((a, b) => b.path.length - a.path.length);

    const match = targets.find((t) => t.path && lowInput.startsWith(t.path.toLowerCase()));
    return match ? normInput.replace(new RegExp(match.path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'), match.key) : normInput;
  }

  return home && lowInput.startsWith(home.toLowerCase())
    ? normInput.replace(new RegExp(home.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'), '${userHome}')
    : normInput;
}
export function extractVariableAndValue(input: string): [string, string] {
  // Match ${variableName: value} followed by optional suffix
  const match = input.match(/\$\{([^:}]+):\s*([^}]*)\}([^\s]*)?/);
  if (!match) return [input, ''];

  const variable = `\${${match[1].trim()}}${match[3] || ''}`;
  const FolderName = match[2].trim();
  return [variable, FolderName];
}
export function getInterpolateObject() {
  const workspaceFolders = vscode.workspace.workspaceFolders || [];
  return {
    workspaceFolders: workspaceFolders?.map((wf) => normalizePath(wf.uri.fsPath)) || [],
    workspaceFolder: normalizePath(workspaceFolders[0]?.uri.fsPath || ''),
    workspaceFolderName: workspaceFolders[0]?.name || '',
    workspaceFolderBasename: path.basename(workspaceFolders[0]?.uri.fsPath || ''),
    userHome: normalizePath(process.env.HOME || process.env.USERPROFILE || ''),
  };
}
export const getFormattedPatternPaths = (paths: string[]) =>
  paths.filter(Boolean).map((item) => {
    if (item.startsWith('**/')) return item.replace(/\\/g, '/');
    return `**/${item.replace(/\\/g, '/')}`;
  });

export const interpolate = (format: string, object: object): string => {
  try {
    const keys = Object.keys(object);
    const values = Object.values(object);
    return new Function(...keys, `return \`${format}\`;`)(...values);
  } catch (error) {
    return format;
  }
};
