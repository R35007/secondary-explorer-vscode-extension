import fg from 'fast-glob';
import * as fsx from 'fs-extra';
import micromatch from 'micromatch';
import * as path from 'path';
import * as vscode from 'vscode';
import { Commands, isCaseInsensitiveFileSystem, isWindows } from '../constants';
import { RecentFiles } from '../RecentFiles';
import { NormalizedPaths, Settings } from '../Settings';
import { exists, log, normalizePath } from '../utils';
import { computeFileDisplayNames, hasDisplayName } from '../utils/displayName';

const MAX_RESULTS = 300;
const MAX_SCANNED_FILES = 50000;

type FileEntry = {
  filePath: string;
  name: string;
  location: string;
  // Custom name from `secondaryExplorer.paths`, only set when the configured basePath is a file
  alias?: string;
  // How the tree labels the file when the root sets `fileDisplayName`
  displayName?: string;
  isRecent: boolean;
  recentIndex: number;
};
type FileQuickPickItem = vscode.QuickPickItem & { filePath: string };
type SearchQuickPickItem = FileQuickPickItem | (vscode.QuickPickItem & { kind: vscode.QuickPickItemKind.Separator });
type Root = { config: NormalizedPaths; key: string; isFile: boolean };

const openToSideButton: vscode.QuickInputButton = { iconPath: new vscode.ThemeIcon('split-horizontal'), tooltip: 'Open to the Side' };
const removeRecentButton: vscode.QuickInputButton = { iconPath: new vscode.ThemeIcon('close'), tooltip: 'Remove from Recently Opened' };

const toSlashes = (p: string) => p.replace(/\\/g, '/');
const toKey = (p: string) => (isCaseInsensitiveFileSystem ? normalizePath(p).toLowerCase() : normalizePath(p));

const isInsideRoot = (key: string, rootKey: string) => {
  const base = rootKey.replace(/[\\/]+$/, '');
  return key.startsWith(base) && (key.length === base.length || /[\\/]/.test(key[base.length]));
};

function getRoots(): Root[] {
  return Settings.parsedPaths.map((config) => {
    let isFile = false;
    try {
      isFile = fsx.statSync(config.basePath).isFile();
    } catch {
      // root vanished since the settings were parsed
    }
    return { config, key: toKey(config.basePath), isFile };
  });
}

function findOwner(key: string, roots: Root[]): Root | undefined {
  return roots.filter((r) => !r.isFile && isInsideRoot(key, r.key)).sort((a, b) => b.key.length - a.key.length)[0];
}

/** Display names for files under roots that configure `fileDisplayName`, keyed by file key. */
function computeDisplayNames(files: string[], roots: Root[]): Map<string, string> {
  const byOwner = new Map<Root, string[]>();
  for (const file of files) {
    const owner = findOwner(toKey(file), roots);
    if (!owner || !hasDisplayName(owner.config.fileDisplayName)) continue;
    byOwner.set(owner, [...(byOwner.get(owner) ?? []), file]);
  }
  const result = new Map<string, string>();
  for (const [owner, ownerFiles] of byOwner) {
    for (const [file, displayName] of computeFileDisplayNames(owner.config.basePath, ownerFiles, owner.config.fileDisplayName as string)) {
      if (displayName !== path.basename(file)) result.set(toKey(file), displayName);
    }
  }
  return result;
}

function createEntry(filePath: string, roots: Root[], recentIndex = -1, displayNames?: Map<string, string>): FileEntry {
  const key = toKey(filePath);
  const fileRoot = roots.find((r) => r.isFile && r.key === key);
  const owner = findOwner(key, roots);
  const dir = path.dirname(filePath);
  const location = owner ? toSlashes(path.relative(path.dirname(owner.config.basePath), dir)) || toSlashes(dir) : toSlashes(dir);
  const name = path.basename(filePath);
  const alias = fileRoot && fileRoot.config.name && fileRoot.config.name !== name ? fileRoot.config.name : undefined;
  const displayName = (displayNames ?? computeDisplayNames([filePath], roots)).get(key);
  return { filePath, name, location, alias, displayName, isRecent: recentIndex >= 0, recentIndex };
}

/** Same semantics as the tree: include first (a matching parent folder counts), then an exclude match on the file or any parent folder removes it. */
function createRootFilter({ basePath, include, exclude }: NormalizedPaths) {
  const options = { dot: true, nocase: isWindows };
  const excludeMatchers = exclude.map((p) => micromatch.matcher(p, options));
  const includeMatchers = include.map((p) => micromatch.matcher(p, options));
  const rootPath = toSlashes(basePath).replace(/\/+$/, '');
  const excludedPaths = new Map<string, boolean>();
  const includedPaths = new Map<string, boolean>();

  const cached = (cache: Map<string, boolean>, matchers: ((p: string) => boolean)[], candidate: string) => {
    let result = cache.get(candidate);
    if (result === undefined) {
      result = matchers.some((match) => match(candidate));
      cache.set(candidate, result);
    }
    return result;
  };

  return (file: string) => {
    const segments = toSlashes(file).slice(rootPath.length).split('/').filter(Boolean);
    const candidates: string[] = [];
    let current = '';
    for (const segment of segments) {
      current = current ? `${current}/${segment}` : segment;
      candidates.push(current);
    }
    if (includeMatchers.length && !candidates.some((c) => cached(includedPaths, includeMatchers, c))) return false;
    return !candidates.some((c) => cached(excludedPaths, excludeMatchers, c));
  };
}

async function scanFiles(roots: Root[]): Promise<string[]> {
  const found = new Set<string>();
  await Promise.all(
    roots.map(async ({ config, isFile }) => {
      try {
        if (isFile) {
          found.add(config.basePath);
          return;
        }
        const isAllowed = createRootFilter(config);
        // "<pattern>/**" lets fast-glob skip excluded folders instead of walking them
        const stream = fg.stream(['**/*'], {
          cwd: config.basePath,
          ignore: config.exclude.flatMap((p) => [p, `${p}/**`]),
          onlyFiles: true,
          dot: true,
          absolute: true,
          followSymbolicLinks: false,
          suppressErrors: true,
        });
        for await (const file of stream) {
          if (!isAllowed(String(file))) continue;
          found.add(path.normalize(String(file)));
          if (found.size >= MAX_SCANNED_FILES) break;
        }
      } catch (err) {
        log(`Failed to scan ${config.basePath}: ${String(err)}`);
      }
    }),
  );
  return [...found];
}

function isSubsequence(query: string, text: string) {
  let i = 0;
  for (const ch of text) if (ch === query[i] && ++i === query.length) return true;
  return false;
}

/** Lower is better, -1 means no match. */
function rank(entry: FileEntry, query: string): number {
  const name = entry.name.toLowerCase();
  const fullPath = `${entry.location}/${name}`.toLowerCase();
  const stem = path.parse(name).name;
  const alias = entry.alias?.toLowerCase();
  const display = entry.displayName?.toLowerCase();
  const displayStem = display ? path.parse(display).name : undefined;

  if (name === query || stem === query || alias === query || display === query || displayStem === query) return 0;
  if (name.startsWith(query) || alias?.startsWith(query) || display?.startsWith(query)) return 1;
  if (name.includes(query) || alias?.includes(query) || display?.includes(query)) return 2;
  if (fullPath.includes(query)) return 3;
  if (isSubsequence(query, name) || (alias && isSubsequence(query, alias)) || (display && isSubsequence(query, display))) return 4;
  if (isSubsequence(query, fullPath)) return 5;
  return -1;
}

function toItem(entry: FileEntry): FileQuickPickItem {
  const details = [entry.alias, entry.displayName, entry.location].filter(Boolean);
  return {
    label: entry.name,
    description: details.join('  ·  '),
    filePath: entry.filePath,
    iconPath: vscode.ThemeIcon.File,
    resourceUri: vscode.Uri.file(entry.filePath),
    buttons: entry.isRecent ? [openToSideButton, removeRecentButton] : [openToSideButton],
    alwaysShow: true,
  };
}

function toItems(entries: FileEntry[]): SearchQuickPickItem[] {
  const items: SearchQuickPickItem[] = entries.map(toItem);
  if (entries[0]?.isRecent) items.unshift({ label: 'recently opened', kind: vscode.QuickPickItemKind.Separator });
  return items;
}

export function getSearchCommands() {
  const searchFiles = async () => {
    if (!Settings.parsedPaths.length) {
      vscode.window.showInformationMessage('Add a folder to the Secondary Explorer to search its files.');
      return;
    }

    const roots = getRoots();
    const quickPick = vscode.window.createQuickPick<SearchQuickPickItem>();
    quickPick.placeholder = 'Search files in Secondary Explorer';
    quickPick.matchOnDescription = false;

    let scannedEntries: FileEntry[] = [];
    let disposed = false;
    let scanStarted = false;

    // Files are only scanned once the user types, so opening the picker never touches the disk heavily
    const ensureScanned = () => {
      if (scanStarted) return;
      scanStarted = true;
      quickPick.busy = true;
      void scanFiles(roots).then((files) => {
        const displayNames = computeDisplayNames(files, roots);
        scannedEntries = files.map((f) => createEntry(f, roots, -1, displayNames));
        if (disposed) return;
        quickPick.busy = false;
        quickPick.items = buildItems();
      });
    };

    const buildItems = (): SearchQuickPickItem[] => {
      const query = quickPick.value.trim().toLowerCase();
      const recents = RecentFiles.list;
      const recentIndexOf = new Map(recents.map((p, i) => [toKey(p), i]));
      const recentEntries = recents.map((p, i) => createEntry(p, roots, i));

      if (!query) return toItems(recentEntries);

      const entries = new Map<string, FileEntry>();
      for (const entry of scannedEntries) {
        const key = toKey(entry.filePath);
        const recentIndex = recentIndexOf.get(key) ?? -1;
        entries.set(key, recentIndex >= 0 ? { ...entry, isRecent: true, recentIndex } : entry);
      }
      // Recents stay searchable while the scan is running
      recentEntries.forEach((e) => entries.set(toKey(e.filePath), e));

      const rankedEntries = [...entries.values()]
        .map((entry) => ({ entry, score: rank(entry, query) }))
        .filter((r) => r.score >= 0)
        .sort((a, b) => {
          if (a.score !== b.score) return a.score - b.score;
          if (a.entry.isRecent !== b.entry.isRecent) return a.entry.isRecent ? -1 : 1;
          if (a.entry.isRecent) return a.entry.recentIndex - b.entry.recentIndex;
          return a.entry.name.localeCompare(b.entry.name);
        })
        .slice(0, MAX_RESULTS)
        .map((r) => r.entry);
      return toItems(rankedEntries);
    };

    const openFile = async (filePath: string, toSide: boolean) => {
      if (!(await exists(filePath))) {
        vscode.window.showWarningMessage(`File not found: ${filePath}`);
        await RecentFiles.remove(filePath);
        quickPick.items = buildItems();
        return;
      }
      quickPick.hide();
      await RecentFiles.add(filePath);
      await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(filePath), toSide ? { viewColumn: vscode.ViewColumn.Beside } : {});
    };

    quickPick.onDidChangeValue(() => {
      if (quickPick.value.trim()) ensureScanned();
      quickPick.items = buildItems();
    });
    quickPick.onDidAccept(() => {
      const picked = quickPick.selectedItems[0];
      if (picked && 'filePath' in picked) void openFile(picked.filePath, false);
    });
    quickPick.onDidTriggerItemButton(async ({ item, button }) => {
      if (!('filePath' in item)) return;
      if (button === openToSideButton) return openFile(item.filePath, true);
      await RecentFiles.remove(item.filePath);
      quickPick.items = buildItems();
    });
    quickPick.onDidHide(() => {
      disposed = true;
      quickPick.dispose();
    });

    const missing = (await Promise.all(RecentFiles.list.map(async (p) => ((await exists(p)) ? undefined : p)))).filter((p): p is string => !!p);
    for (const filePath of missing) await RecentFiles.remove(filePath);

    quickPick.items = buildItems();
    quickPick.show();
  };

  return { [Commands.SearchFiles]: searchFiles };
}
