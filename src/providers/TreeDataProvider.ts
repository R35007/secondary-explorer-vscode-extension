import fg from 'fast-glob';
import * as fs from 'fs-extra';
import micromatch from 'micromatch';
import path from 'path';
import * as vscode from 'vscode';
import { ClipboardHistory } from '../ClipboardHistory';
import { NO_TAGS } from '../constants';
import { FSItem } from '../FSItem';
import { InvalidRoot, NormalizedPaths, Settings } from '../Settings';
import { describeSmart } from '../smart/parse';
import { listCommitFiles } from '../smart/gitLog';
import type { ChangedFile } from '../smart/gitLog';
import type { CommitInfo } from '../smart/contributors';
import { DEFAULT_COMMIT_PAGE_SIZE } from '../smart/types';
import type { QueryOutcome } from '../smart/types';
import { isInside, isExcluded, isIncluded, passesIncludeExclude, relativeTo } from '../smart/pathUtil';
import { isSmartKey } from '../smart/smartKey';
import type { SmartService } from '../smart/SmartService';
import { Tags } from '../Tags';
import { computeFileDisplayNames, hasDisplayName } from '../utils/displayName';
import { log, normalizePath, pathKey, safePromise, setContext } from '../utils';
import { compareEntries, formatSize, ItemDetails, ItemsSortBy, resolveGrouping, SortEntry, usesRelativeTime } from '../utils/details';
import type { QuickFilter } from '../utils/quickFilter';
import { GitIgnoredDecorations } from './GitIgnoredDecorations';
import {
    buildTextSnippet,
    extensionOf,
    fenceFor,
    getImageDimensions,
    getImageMimeType,
    getTextLanguageId,
    HoverPreviewMode,
    MAX_EMBED_BYTES,
    MAX_IMAGE_BYTES,
    MAX_TEXT_BYTES,
    PREVIEW_HEAD_BYTES,
    summarizeFolder,
} from '../utils/hoverPreview';

const THUMBNAIL_WIDTH = 240;
const MAX_CACHED_COMMITS = 200;

const countFiles = (items: FSItem[]): number =>
  items.reduce((total, item) => total + (item.nestedChildren ? countFiles(item.nestedChildren) : item.isMessage ? 0 : 1), 0);

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

async function readHead(fsPath: string, bytes: number): Promise<Buffer> {
  const fd = await fs.open(fsPath, 'r');
  try {
    const buffer = Buffer.alloc(bytes);
    const { bytesRead } = await fs.read(fd, buffer, 0, bytes, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await fs.close(fd);
  }
}

export class TreeDataProvider implements vscode.TreeDataProvider<FSItem> {
  /** Physical roots only; they always have a real folder (or file) behind them. */
  public explorerPaths: NormalizedPaths[] = [];
  /** Physical and smart roots in settings order. */
  public allPaths: NormalizedPaths[] = [];

  #onDidChangeTreeData: vscode.EventEmitter<FSItem | undefined | void> = new vscode.EventEmitter<FSItem | undefined | void>();
  #configListener: vscode.Disposable;
  #tagsListener: vscode.Disposable;
  #smartListener: vscode.Disposable;
  #tagsRefreshTimer: NodeJS.Timeout | undefined;
  /** Rendered smart roots by tree id, so a stale result refreshes only its own subtree. */
  #smartItems = new Map<string, FSItem>();
  /** Physical rows already supplied to VS Code, indexed by path and tree id. */
  #physicalItems = new Map<string, Map<string, FSItem>>();
  #refreshGeneration = 0;
  /** Set while the tree shows the contents of one folder root directly, with no root row. */
  #singleFolderRoot: { worktree: boolean; gitRepos: boolean } | undefined;
  #sessionFilter: QuickFilter | undefined;
  /** Commits revealed so far per contributor row id; rows not listed show one page. */
  #commitPages = new Map<string, number>();
  /** Files of recently expanded commits; a commit never changes, so entries never go stale. */
  #commitFiles = new Map<string, ChangedFile[]>();
  #onDidChangeFilter = new vscode.EventEmitter<QuickFilter | undefined>();
  #gitIgnored = new GitIgnoredDecorations(() => this.refresh());

  readonly onDidChangeTreeData: vscode.Event<FSItem | undefined | void> = this.#onDidChangeTreeData.event;
  readonly onDidChangeFilter = this.#onDidChangeFilter.event;

  constructor(public readonly smart: SmartService) {
    this.loadPaths();

    this.#smartListener = smart.onDidInvalidate((keys) => {
      for (const item of this.#smartItems.values()) {
        if (item.smartKey && keys.includes(item.smartKey)) this.refresh(item);
      }
    });

    // Debounced so a multi-tag write (one event per scope) triggers a single refresh
    this.#tagsListener = Tags.onDidChange(() => {
      this.#gitIgnored.reset();
      clearTimeout(this.#tagsRefreshTimer);
      this.#tagsRefreshTimer = setTimeout(() => this.refresh(), 50);
    });

    this.#configListener = vscode.workspace.onDidChangeConfiguration((e) => {
      if (
        e.affectsConfiguration('workbench.iconTheme') ||
        e.affectsConfiguration('workbench.tree.renderIcons') ||
        e.affectsConfiguration('secondaryExplorer.hoverPreview') ||
        e.affectsConfiguration('explorer.fileNesting.enabled') ||
        e.affectsConfiguration('explorer.fileNesting.patterns')
      ) {
        this.refresh();
      }
    });
  }

  dispose() {
    clearTimeout(this.#tagsRefreshTimer);
    this.#gitIgnored.dispose();
    this.#physicalItems.clear();
    this.#tagsListener.dispose();
    this.#smartListener.dispose();
    this.#configListener.dispose();
    this.#onDidChangeTreeData.dispose();
    this.#onDidChangeFilter.dispose();
  }

  /** Temporary filter that lives only in memory; it narrows every root until it is cleared. */
  get sessionFilter() {
    return this.#sessionFilter;
  }

  set sessionFilter(filter: QuickFilter | undefined) {
    this.#sessionFilter = filter;
    void setContext('secondaryExplorer.isFiltered', !!filter);
    this.#onDidChangeFilter.fire(filter);
    this.refresh();
  }

  private noMatchNotice(parent?: FSItem) {
    return FSItem.createMessage(`No files match "${this.#sessionFilter?.glob}"`, 'info', parent);
  }

  /** True when the folder holds an included item that passes the active filters. */
  private async hasMatchingFile(dir: string, element: FSItem) {
    const filter = this.#sessionFilter;
    const pattern = hasDisplayName(element.fileDisplayName) ? element.fileDisplayName : undefined;
    const rootBase = this.rootBaseOf(element) || element.basePath;
    const include = element.include ?? [];
    const exclude = element.exclude ?? [];
    const showEmptyDirectories = element.showEmptyDirectories ?? Settings.showEmptyDirectories;
    // Patterns match from the root, so every result is checked against its root-relative path.
    const stream = fg.stream(['**/*'], {
      cwd: dir,
      dot: true,
      onlyFiles: !!filter || !showEmptyDirectories,
      absolute: true,
    });
    const unmatched: string[] = [];
    try {
      for await (const file of stream) {
        if (!passesIncludeExclude(relativeTo(rootBase, String(file)), include, exclude)) continue;
        if (!filter || filter.matches(String(file))) return true;
        if (pattern) unmatched.push(String(file));
      }
    } finally {
      (stream as unknown as { destroy?: () => void }).destroy?.();
    }
    if (!pattern || !filter || !unmatched.length) return false;
    const displayNames = computeFileDisplayNames(rootBase, unmatched, pattern);
    return [...displayNames.values()].some((label) => filter.matchesLabel(label));
  }

  loadPaths() {
    this.#gitIgnored.reset();
    Settings.invalidateParsedPaths();
    this.allPaths = Settings.allParsedPaths;
    this.explorerPaths = this.allPaths.filter((p) => !p.smartKey);
    this.smart.setRoots(this.allPaths);
    setContext('secondaryExplorer.hasConfiguredPaths', Settings.paths.length > 0);
  }

  /** True when the tree shows the children of one physical root directly, without a root row. */
  get hasSingleRoot() {
    return this.allPaths.length === 1 && !this.allPaths[0].smartKey && !Settings.invalidRoots.length;
  }

  refresh(element?: FSItem): void {
    // A full refresh also picks up roots whose folders appeared or disappeared on disk
    if (!element) {
      Settings.invalidateParsedPaths();
      this.#refreshGeneration++;
      this.#physicalItems.clear();
    }
    this.#onDidChangeTreeData.fire(element);
  }

  /** Refresh only loaded rows affected by file-content changes. */
  refreshChangedFiles(files: Iterable<string>): void {
    const parents = new Map<string, FSItem>();
    for (const fsPath of files) {
      const changed = this.#physicalItems.get(pathKey(fsPath));
      if (changed && [...changed.values()].some((item) => item.isRoot || !item.parent || item.parent.isTag)) {
        this.refresh();
        return;
      }

      const parentPath = path.dirname(fsPath);
      if (this.hasSingleRoot && pathKey(parentPath) === pathKey(this.allPaths[0].basePath)) {
        this.refresh();
        return;
      }
      this.#physicalItems.get(pathKey(parentPath))?.forEach((item, id) => parents.set(id, item));
      if (changed) {
        for (const item of changed.values()) {
          const parent = item.parent;
          if (!parent || parent.isSmartRoot || parent.isTag) continue;
          if (!parent.id) {
            this.refresh();
            return;
          }
          const current = this.#physicalItems.get(pathKey(parent.basePath))?.get(parent.id);
          if (current) parents.set(parent.id, current);
        }
      }
    }
    for (const parent of parents.values()) {
      if (parent.type === 'folder') this.refresh(parent);
    }
  }

  /** True when any root shows relative times, which go stale while the tree is not re-rendered. */
  get showsRelativeTime() {
    const templates = [Settings.itemDetails, ...this.allPaths.map((p) => p.itemDetails)];
    return templates.some((template) => usesRelativeTime(template));
  }

  findItemByUri(uri: vscode.Uri): FSItem | undefined {
    return FSItem.getItem(normalizePath(uri.fsPath));
  }

  getParent(element: FSItem): vscode.ProviderResult<FSItem> {
    return element.parent;
  }

  getTreeItem(element: FSItem): vscode.TreeItem {
    // VS Code resolves only properties that are still undefined, so the tooltip is held back for items that can show a preview
    if (!element.hasPreviewedTooltip) {
      if (this.canPreview(element, Settings.hoverPreview)) {
        element.baseTooltip ??= element.tooltip ?? element.basePath;
        element.tooltip = undefined;
      } else if (element.baseTooltip !== undefined) {
        element.tooltip = element.baseTooltip;
        element.baseTooltip = undefined;
      }
    }
    return element;
  }

  private canPreview(element: FSItem, mode: HoverPreviewMode) {
    if (mode === 'off' || element.isTag || element.isMessage || element.isSmartRoot || !element.basePath) return false;
    if (element.type === 'folder') return mode === 'all';
    const name = path.basename(element.basePath);
    return !!getImageMimeType(name) || (mode === 'all' && !!getTextLanguageId(name));
  }

  /** Called by VS Code only when an item is hovered, so previews cost nothing while the tree renders. */
  async resolveTreeItem(item: vscode.TreeItem, element: FSItem, token: vscode.CancellationToken): Promise<vscode.TreeItem> {
    const base = element.baseTooltip;
    if (element.hasPreviewedTooltip || base === undefined) return item;

    const [preview, error] = await safePromise(this.buildHoverPreview(element, Settings.hoverPreview, token));
    if (token.isCancellationRequested) return item;
    if (error) log(`Hover preview failed for ${element.basePath}: ${error.message}`);

    let tooltip: string | vscode.MarkdownString = base;
    if (preview) {
      // Keep the existing tooltip text (path, custom root tooltip, modified date) above the preview
      const md = new vscode.MarkdownString(undefined, true);
      md.supportHtml = true;
      if (typeof base === 'string') md.appendText(base);
      else md.appendMarkdown(base.value);
      md.appendMarkdown('\n\n---\n\n');
      md.appendMarkdown(preview);
      tooltip = md;
    }
    element.tooltip = tooltip;
    element.hasPreviewedTooltip = true;
    item.tooltip = tooltip;
    return item;
  }

  private async buildHoverPreview(element: FSItem, mode: HoverPreviewMode, token: vscode.CancellationToken): Promise<string | undefined> {
    const fsPath = element.basePath;
    const stats = await fs.stat(fsPath);

    if (stats.isDirectory()) {
      if (mode !== 'all') return undefined;
      const rootBase = this.rootBaseOf(element) || fsPath;
      const include = element.include ?? [];
      const exclude = element.exclude ?? [];
      const summary = await summarizeFolder(fsPath, {
        exclude,
        accept: (file) => passesIncludeExclude(relativeTo(rootBase, file), include, exclude),
        isCancelled: () => token.isCancellationRequested,
      });
      const files = `${summary.files.toLocaleString()}${summary.incomplete ? '+' : ''} ${summary.files === 1 && !summary.incomplete ? 'file' : 'files'}`;
      const modified = new Date(summary.latestMtimeMs ?? stats.mtimeMs).toLocaleString();
      return `**${files}** · ${formatSize(summary.totalSize)}${summary.incomplete ? '+' : ''}  \nLast modified: ${modified}`;
    }

    const fileName = path.basename(fsPath);
    const extension = extensionOf(fileName);
    const mime = getImageMimeType(fileName);
    if (mime) return this.buildImagePreview(fsPath, stats.size, extension, mime);

    const languageId = mode === 'all' ? getTextLanguageId(fileName) : undefined;
    if (languageId && stats.size <= MAX_TEXT_BYTES) {
      const head = await readHead(fsPath, PREVIEW_HEAD_BYTES);
      const snippet = buildTextSnippet(head, stats.size > head.length);
      if (!snippet) return undefined;
      const fence = fenceFor(snippet.text);
      return `${fence}${languageId}\n${snippet.text}\n${fence}${snippet.truncated ? '\n\n*…*' : ''}`;
    }
    return undefined;
  }

  private async buildImagePreview(fsPath: string, size: number, extension: string, mime: string) {
    const head = await readHead(fsPath, PREVIEW_HEAD_BYTES);
    const dimensions = getImageDimensions(head, extension);
    const info = [dimensions ? `${dimensions.width} × ${dimensions.height}` : undefined, formatSize(size)].filter(Boolean).join(' · ');
    if (size > MAX_IMAGE_BYTES) return `${info}  \n*Too large for a preview.*`;

    // A data URI is read by the extension host, so it renders the same for local, remote and virtual files
    const src = size <= MAX_EMBED_BYTES && head.length === size ? `data:${mime};base64,${head.toString('base64')}` : vscode.Uri.file(fsPath).toString();
    const width = Math.min(dimensions?.width ?? THUMBNAIL_WIDTH, THUMBNAIL_WIDTH);
    return `<img src="${src}" width="${width}" alt="Preview of ${escapeHtml(path.basename(fsPath))}">\n\n${info}`;
  }

  private getSortedItemsByPattern(items: FSItem[], sortOrderPattern?: string[] | null, sortBy: ItemsSortBy = Settings.itemsSortBy) {
    // A root's own pattern (even an empty one) wins; null or undefined inherits the global pattern
    const patterns = (sortOrderPattern ?? Settings.itemsSortOrderPattern).map((p) => p.toLocaleLowerCase());
    const grouping = resolveGrouping(sortBy, Settings.rootPathSortOrder);

    const rank = (label: string) => {
      const lower = label.toLocaleLowerCase();
      const idx = patterns.findIndex((p) => micromatch.isMatch(lower, p));
      return idx === -1 ? patterns.length : idx;
    };

    const decorated = items.map((item) => ({
      item,
      entry: {
        label: item.realName,
        isDirectory: item.type === 'folder',
        size: item.size,
        mtimeMs: item.mtimeMs,
        path: item.basePath,
        rank: patterns.length ? rank(item.realName) : 0,
      } satisfies SortEntry,
    }));
    decorated.sort((a, b) => compareEntries(a.entry, b.entry, { sortBy, grouping }));

    // Sort in place; callers rely on the array they passed being reordered
    items.splice(0, items.length, ...decorated.map((d) => d.item));
    return items;
  }

  /** Applies the effective `itemDetails` of each row: `fallback` (a root's own value), else the global setting. */
  private applyDetails(items: FSItem[], now = Date.now(), fallback?: ItemDetails) {
    const locale = vscode.env.language;
    for (const item of items) {
      if (item.isSmartRoot) continue;
      item.applyDetails(item.itemDetails ?? fallback ?? Settings.itemDetails, now, locale);
    }
    return items;
  }

  private getRootSortedItems = (items: FSItem[]) => {
    return items.sort((a, b) => {
      const aIsDir = a.type === 'folder';
      const bIsDir = b.type === 'folder';

      // FilesFirst / FoldersFirst handling
      if (Settings.rootPathSortOrder === 'filesFirst' && aIsDir !== bIsDir) return aIsDir ? 1 : -1;
      if (Settings.rootPathSortOrder === 'foldersFirst' && aIsDir !== bIsDir) return aIsDir ? -1 : 1;

      // Mixed or fallback: alphabetical
      const an = String(a.label).toLocaleLowerCase();
      const bn = String(b.label).toLocaleLowerCase();
      return an < bn ? -1 : an > bn ? 1 : 0;
    });
  };

  private async getChildrenItems(element: FSItem) {
    const items = await this.listChildren(element);
    return items.length || !this.#sessionFilter ? items : [this.noMatchNotice(element)];
  }

  private async listChildren(element: FSItem) {
    const stat = await fs.stat(element.basePath);
    if (stat.isFile()) return [];

    const filter = this.#sessionFilter;
    // Files that only match the filter by their display name must still be listed before it is known
    const byLabel = !!filter && hasDisplayName(element.fileDisplayName);
    const sortBy = element.itemsSortBy ?? Settings.itemsSortBy;
    const now = Date.now();

    const rootBase = this.rootBaseOf(element) || element.basePath;
    const include = element.include ?? [];
    const exclude = element.exclude ?? [];

    // If list view, ignore hierarchy and show all matching files
    if (element.viewAsList ?? Settings.viewAsList) {
      const allFiles = await fg.glob(['**/*'], {
        cwd: element.basePath,
        ignore: exclude,
        onlyFiles: true,
        dot: true,
        absolute: true,
        stats: true,
      });
      const matchedFiles = allFiles.filter((child) => passesIncludeExclude(relativeTo(rootBase, child.path), include, exclude));
      const items = matchedFiles
        .filter((child) => !filter || byLabel || filter.matches(child.path))
        .map(
          (child) =>
            new FSItem(
              {
                ...element,
                basePath: child.path,
                name: path.basename(child.path),
                isRoot: false,
                rootIndex: -1,
                stats: child.stats,
              },
              element,
            ),
        );
      this.applyDetails(this.getSortedItemsByPattern(items, element.sortOrderPattern, sortBy), now);
      return this.finishDisplayNames(items, element, byLabel ? filter : undefined);
    }

    // immediate children (files + dirs)
    const children = await fg(['*'], {
      cwd: element.basePath,
      dot: true,
      onlyFiles: false,
      deep: 1,
      absolute: true,
      ignore: exclude,
    });

    const items: FSItem[] = [];

    for (const child of children) {
      const [stats, error] = await safePromise(fs.stat(child));

      if (error) continue;

      // Include is the first filter (a file must match, a folder matches itself or its parents); exclude then removes what is left
      const rel = relativeTo(rootBase, child);
      if (isExcluded(rel, exclude)) continue;
      const included = isIncluded(rel, include);
      if (stats.isFile() && !included) continue;
      if (stats.isFile() && filter && !byLabel && !filter.matches(child)) continue;

      const showEmptyDirectories = element.showEmptyDirectories ?? Settings.showEmptyDirectories;

      // A folder outside the include patterns stays only when it holds an included file. While filtering, a folder stays only
      // when it holds a matching file, whatever showEmptyDirectories says
      const shouldCheckNested =
        stats.isDirectory() && (filter || !included || (!showEmptyDirectories && (include.length || exclude.length)));

      // keep dir only if it contains at least one matching file
      if (shouldCheckNested && !(await this.hasMatchingFile(child, element))) continue;

      items.push(
        new FSItem(
          {
            ...element,
            basePath: child,
            name: path.basename(child),
            isRoot: false,
            rootIndex: -1,
            stats,
          },
          element,
        ),
      );
    }

    this.applyDetails(this.getSortedItemsByPattern(items, element.sortOrderPattern, sortBy), now);
    return this.applyFileNesting(this.finishDisplayNames(items, element, byLabel ? filter : undefined));
  }

  private rootBaseOf(item: FSItem) {
    let base = '';
    for (let current: FSItem | undefined = item; current; current = current.parent) {
      if (current.basePath) base = current.basePath;
      if (current.isRoot) break;
    }
    return base;
  }

  /**
   * Applies the custom display names to sorted sibling rows. Indices follow the sorted order and depth counts the folders
   * between the root and the row; a row outside the root (smart results) has depth 0. Without a pattern nothing changes.
   */
  private applyDisplayNames(items: FSItem[], base: string, parentFolderIndex: number) {
    const first = items[0];
    if (!first || (!hasDisplayName(first.fileDisplayName) && !hasDisplayName(first.folderDisplayName))) return;

    let fileIndex = 0;
    let folderIndex = 0;
    for (const item of items) {
      const isFolder = item.type === 'folder';
      if (isFolder) item.folderIndex = folderIndex;
      const depth = isInside(base, item.basePath) ? Math.max(0, relativeTo(base, item.basePath).split('/').length - 1) : 0;
      item.applyDisplayName({ fileIndex, folderIndex: isFolder ? folderIndex : parentFolderIndex, depth });
      if (isFolder) folderIndex++;
      else fileIndex++;
    }
  }

  /** Applies the display names; with `labelFilter`, drops files that match it neither by real name nor by display name. */
  private finishDisplayNames(items: FSItem[], element: FSItem, labelFilter?: QuickFilter) {
    const unmatched = labelFilter ? new Set(items.filter((item) => item.type === 'file' && !labelFilter.matches(item.basePath))) : undefined;
    this.applyDisplayNames(items, this.rootBaseOf(element), element.folderIndex);
    if (!labelFilter || !unmatched?.size) return items;
    return items.filter((item) => !unmatched.has(item) || labelFilter.matchesLabel(String(item.label)));
  }

  private applyFileNesting(items: FSItem[]): FSItem[] {
    if (!Settings.fileNestingEnabled) return items;
    const patterns = Settings.fileNestingPatterns;
    if (!patterns || Object.keys(patterns).length === 0) return items;

    const files = items.filter((item) => item.type === 'file');
    const folders = items.filter((item) => item.type === 'folder');

    // Map from parent file basePath -> nested child FSItems
    const nestingMap = new Map<string, FSItem[]>();
    // Set of child paths that are nested under a parent
    const nestedPaths = new Set<string>();

    for (const [parentGlob, childGlobsStr] of Object.entries(patterns)) {
      const childGlobs = childGlobsStr
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

      for (const parentFile of files) {
        // A file that is already nested cannot also act as a parent
        if (nestedPaths.has(parentFile.basePath)) continue;

        const parentName = path.basename(parentFile.basePath);
        if (!micromatch.isMatch(parentName, parentGlob, { dot: true, nocase: true })) continue;

        // Extract what the first '*' captured in the parent glob
        const captures = micromatch.capture(parentGlob, parentName, { dot: true, nocase: true });
        const capture = captures ? (captures[0] ?? parentName) : parentName;

        // Resolve $(capture) placeholders in each child glob
        const resolvedChildPatterns = childGlobs.map((g) => g.replace(/\$\(capture\)/g, capture));

        for (const childFile of files) {
          if (childFile.basePath === parentFile.basePath) continue;
          if (nestedPaths.has(childFile.basePath)) continue;

          const childName = path.basename(childFile.basePath);
          if (resolvedChildPatterns.some((p) => micromatch.isMatch(childName, p, { dot: true, nocase: true }))) {
            if (!nestingMap.has(parentFile.basePath)) nestingMap.set(parentFile.basePath, []);
            nestingMap.get(parentFile.basePath)!.push(childFile);
            nestedPaths.add(childFile.basePath);
          }
        }
      }
    }

    const result: FSItem[] = [...folders];
    for (const file of files) {
      if (nestedPaths.has(file.basePath)) continue; // hidden — rendered as child of its parent
      const children = nestingMap.get(file.basePath);
      if (children?.length) {
        file.nestedChildren = children;
        file.collapsibleState = vscode.TreeItemCollapsibleState.Collapsed;
        // ThemeIcon.File + resourceUri tells VS Code to resolve the icon via the
        // file icon theme as a *file* (isDirectory=false), avoiding the folder icon
        // that collapsible state would otherwise trigger.
        file.iconPath = new vscode.ThemeIcon('file');
      }
      result.push(file);
    }

    return result;
  }

  private async getSmartChildren(element: FSItem): Promise<FSItem[]> {
    const message = (text: string, level: 'info' | 'warning' | 'error', tooltip?: string) => FSItem.createMessage(text, level, element, tooltip);
    const root = this.allPaths.find((p) => p.smartKey === element.smartKey);
    if (!root?.smart) return [message(element.smartError ?? 'This smart folder has an invalid configuration.', 'error', 'See the Secondary Explorer output channel.')];

    const outcome = await this.smart.get(root);
    if (outcome.status === 'aborted') return [];
    if (outcome.status === 'unavailable') return [message(outcome.reason, 'warning')];

    if (outcome.contributors) return this.buildContributorRows(element, root, outcome, message);
    if (outcome.clipboard) return this.buildClipboardRows(element, root, outcome, message);

    const filter = this.#sessionFilter;
    // Files that only match the filter by their display name are dropped after the display names are applied
    const labelFilter = filter && hasDisplayName(root.fileDisplayName) ? filter : undefined;
    const results = filter && !labelFilter ? outcome.results.filter((result) => filter.matches(result.filePath)) : outcome.results;

    const asList = root.viewAsList ?? Settings.viewAsList;
    const items = asList ? this.buildSmartList(results, element, root, labelFilter) : this.buildSmartTree(results, element, root, labelFilter);
    const shown = labelFilter ? countFiles(items) : results.length;

    const configured = typeof root.description === 'string';
    const base = configured ? (root.description as string) : describeSmart(root.smart);
    const description = configured ? base : `${base} · ${shown}${outcome.truncated ? '+' : ''}`;
    if (element.description !== description) {
      element.description = description;
      this.refresh(element);
    }

    if (!shown) items.push(message(filter ? `No files match "${filter.glob}"` : 'No matching files', 'info'));
    outcome.notes.forEach((note) => items.push(message(note, 'warning')));
    if (outcome.truncated) items.push(message(`Showing the first ${outcome.results.length} results`, 'info'));
    return items;
  }

  private buildClipboardRows(
    element: FSItem,
    root: NormalizedPaths,
    outcome: Extract<QueryOutcome, { status: 'ok' }>,
    message: (text: string, level: 'info' | 'warning' | 'error', tooltip?: string) => FSItem,
  ): FSItem[] {
    const entries = outcome.clipboard ?? [];
    const configured = typeof root.description === 'string';
    const paused = ClipboardHistory.paused;
    const description = configured
      ? (root.description as string)
      : `${describeSmart(root.smart!)} · ${entries.length}${outcome.truncated ? '+' : ''}${paused ? ' · paused' : ''}`;
    if (element.description !== description) {
      element.description = description;
      this.refresh(element);
    }

    const items = entries.map((entry) => FSItem.createClipboardEntry(entry, element));
    if (!items.length) items.push(message(paused ? 'Capture is paused' : 'Nothing copied yet', 'info'));
    return items;
  }

  private buildContributorRows(
    element: FSItem,
    root: NormalizedPaths,
    outcome: Extract<QueryOutcome, { status: 'ok' }>,
    message: (text: string, level: 'info' | 'warning' | 'error', tooltip?: string) => FSItem,
  ): FSItem[] {
    const { repoRoot, summary, rangeLabel } = outcome.contributors!;
    const configured = typeof root.description === 'string';
    const description = configured
      ? (root.description as string)
      : `${describeSmart(root.smart!)} · ${summary.totalCommits} commit${summary.totalCommits === 1 ? '' : 's'}${outcome.truncated ? '+' : ''}`;
    if (element.description !== description) {
      element.description = description;
      this.refresh(element);
    }

    const items = summary.contributors.map((contributor) => FSItem.createContributor(contributor, repoRoot, rangeLabel, element));
    if (!items.length) items.push(message(`No commits found ${rangeLabel}`, 'info'));
    else if (summary.totalContributors > items.length) {
      items.push(message(`Showing ${items.length} of ${summary.totalContributors} contributors`, 'info'));
    }
    outcome.notes.forEach((note) => items.push(message(note, 'warning')));
    if (outcome.truncated) items.push(message('Only the most recent commits were scanned', 'info'));
    return items;
  }

  private getCommitPageSize(element: FSItem): number {
    for (let current: FSItem | undefined = element; current; current = current.parent) {
      if (!current.smartKey) continue;
      const smart = this.allPaths.find((p) => p.smartKey === current!.smartKey)?.smart;
      return smart?.kind === 'topContributors' ? smart.commitPageSize : DEFAULT_COMMIT_PAGE_SIZE;
    }
    return DEFAULT_COMMIT_PAGE_SIZE;
  }

  /** Reveals the next page of commits under a contributor. */
  showMoreCommits(item: FSItem): void {
    const contributor = item.parent;
    if (item.virtual?.kind !== 'showMore' || !contributor?.id) return;
    const pageSize = this.getCommitPageSize(contributor);
    this.#commitPages.set(contributor.id, (this.#commitPages.get(contributor.id) ?? pageSize) + pageSize);
    this.refresh(contributor);
  }

  private async getVirtualChildren(element: FSItem): Promise<FSItem[]> {
    const row = element.virtual;
    if (row?.kind === 'contributor') {
      const { commits } = row.contributor;
      const pageSize = this.getCommitPageSize(element);
      const shown = Math.min(this.#commitPages.get(element.id!) ?? pageSize, commits.length);
      const items = commits.slice(0, shown).map((commit) => FSItem.createCommit(commit, row.repoRoot, element));
      if (shown < commits.length) items.push(FSItem.createShowMore(row.contributor, row.repoRoot, commits.length - shown, element));
      return items;
    }

    if (row?.kind === 'commit') {
      const key = `${row.repoRoot}|${row.commit.sha}`;
      let files = this.#commitFiles.get(key);
      if (!files) {
        const result = await listCommitFiles(row.repoRoot, row.commit.sha);
        if (!result.ok) return [FSItem.createMessage(`Could not list the files of this commit: ${result.error}`, 'error', element)];
        files = result.value;
        if (this.#commitFiles.size >= MAX_CACHED_COMMITS) this.#commitFiles.clear();
        this.#commitFiles.set(key, files);
      }
      if (!files.length) return [FSItem.createMessage('This commit changed no files', 'info', element)];
      return this.buildCommitTree(files, '', row.commit, row.repoRoot, element);
    }

    if (row?.kind === 'commitFolder') return this.buildCommitTree(row.files, row.dir, row.commit, row.repoRoot, element);

    return [];
  }

  /** One level of a commit's file tree: the folders first, then the files, each sorted by name. Folders that only hold one folder are merged into one row. */
  private buildCommitTree(files: ChangedFile[], dir: string, commit: CommitInfo, repoRoot: string, parent: FSItem): FSItem[] {
    const level = (at: string) => {
      const folders = new Set<string>();
      const direct: ChangedFile[] = [];
      for (const file of files) {
        if (!file.path.startsWith(at)) continue;
        const rest = file.path.slice(at.length);
        const slash = rest.indexOf('/');
        if (slash === -1) direct.push(file);
        else folders.add(`${at}${rest.slice(0, slash + 1)}`);
      }
      return { folders, direct };
    };
    const compact = (folder: string) => {
      for (;;) {
        const inner = level(folder);
        if (inner.direct.length || inner.folders.size !== 1) return folder;
        folder = [...inner.folders][0];
      }
    };

    const { folders, direct } = level(dir);
    const byName = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base' });
    return [
      ...[...folders]
        .map(compact)
        .sort(byName)
        .map((folder) => FSItem.createCommitFolder(folder, dir, files, commit, repoRoot, parent)),
      ...direct.sort((a, b) => byName(a.path, b.path)).map((file) => FSItem.createCommitFile(file, commit, repoRoot, parent)),
    ];
  }

  private buildSmartList(results: { filePath: string; detail?: string }[], rootItem: FSItem, root: NormalizedPaths, labelFilter?: QuickFilter) {
    const items = results.map((result) => FSItem.createSmartChild(result, rootItem));
    this.applyDetails(items, Date.now(), root.itemDetails);
    return this.finishDisplayNames(items, rootItem, labelFilter);
  }

  /**
   * Groups matched files into folders relative to the root's base path. Folder rows carry only their matched
   * descendants (`nestedChildren`), so the tree never lists files that did not match the query.
   * Files outside the base path (e.g. recently opened or Git results) stay at the top level.
   */
  private buildSmartTree(
    results: { filePath: string; detail?: string }[],
    rootItem: FSItem,
    root: NormalizedPaths,
    labelFilter?: QuickFilter,
  ): FSItem[] {
    const top: FSItem[] = [];
    const folders = new Map<string, FSItem>();

    const getFolder = (relDirParts: string[]): FSItem => {
      const key = relDirParts.join('/');
      const existing = folders.get(key);
      if (existing) return existing;

      const parent = relDirParts.length > 1 ? getFolder(relDirParts.slice(0, -1)) : rootItem;
      const folder = new FSItem(
        {
          basePath: path.join(root.basePath, ...relDirParts),
          name: relDirParts[relDirParts.length - 1],
          include: root.include,
          exclude: root.exclude,
          fileDisplayName: root.fileDisplayName,
          folderDisplayName: root.folderDisplayName,
        },
        parent,
      );
      folder.nestedChildren = [];
      folders.set(key, folder);
      (parent === rootItem ? top : parent.nestedChildren!).push(folder);
      return folder;
    };

    for (const result of results) {
      const file = FSItem.createSmartChild(result, rootItem);
      const rel = relativeTo(root.basePath, result.filePath);
      if (!isInside(root.basePath, result.filePath)) {
        top.push(file);
        continue;
      }
      const dirParts = rel.split('/').slice(0, -1);
      file.description = undefined;
      if (!dirParts.length) {
        top.push(file);
        continue;
      }
      const folder = getFolder(dirParts);
      file.parent = folder;
      folder.nestedChildren!.push(file);
    }

    const sortBy = root.itemsSortBy ?? Settings.itemsSortBy;
    const now = Date.now();
    const unmatched = new Set<FSItem>();
    const sort = (items: FSItem[], parentFolderIndex: number) => {
      this.getSortedItemsByPattern(items, root.sortOrderPattern, sortBy);
      this.applyDetails(items, now, root.itemDetails);
      if (labelFilter) items.forEach((item) => !item.nestedChildren && !labelFilter.matches(item.basePath) && unmatched.add(item));
      this.applyDisplayNames(items, root.basePath, parentFolderIndex);
      items.forEach((item) => item.nestedChildren && sort(item.nestedChildren, item.folderIndex));
    };
    sort(top, rootItem.folderIndex);
    if (!labelFilter || !unmatched.size) return top;

    const prune = (items: FSItem[]): FSItem[] =>
      items.filter((item) => {
        if (item.nestedChildren) {
          item.nestedChildren = prune(item.nestedChildren);
          return item.nestedChildren.length > 0;
        }
        return !unmatched.has(item) || labelFilter.matchesLabel(String(item.label));
      });
    return prune(top);
  }

  private createSmartRoot(root: NormalizedPaths, parent?: FSItem) {
    const item = FSItem.createSmartRoot(root, parent, parent?.tag ?? '');
    if (item.id) this.#smartItems.set(item.id, item);
    return item;
  }

  private async renderSingleRoot() {
    const pathObj = this.explorerPaths[0];
    const stat = await fs.stat(pathObj.basePath);

    if (stat.isFile()) return this.applyDetails([new FSItem({ ...pathObj, isRoot: true })]);
    // No root row is shown, so the root's actions go to the view title
    this.#singleFolderRoot = { worktree: !!pathObj.worktree, gitRepos: !!pathObj.gitRepos };
    // The synthetic parent is not a tree row, so it must not add its path to its children's ids
    const parent = new FSItem(pathObj);
    parent.id = '';
    return await this.getChildrenItems(parent);
  }

  private async renderMultipleRoot(explorerPaths = this.allPaths, parent?: FSItem, invalidRoots: InvalidRoot[] = []) {
    const items: FSItem[] = [];
    for (const pathObj of explorerPaths) {
      if (pathObj.smartKey) {
        items.push(this.createSmartRoot(pathObj, parent));
        continue;
      }
      const [_, error] = await safePromise(fs.stat(pathObj.basePath));
      if (error) continue;
      items.push(new FSItem({ ...pathObj, isRoot: true }, parent));
    }
    this.applyDetails(items);
    const invalidItems = this.createInvalidRoots(invalidRoots, parent);
    if (Settings.rootPathSortOrder !== 'default') return this.getRootSortedItems([...items, ...invalidItems]);
    // Keep invalid roots where they sit in the settings list so the user can find the entry to fix
    return invalidItems.length ? [...items, ...invalidItems].sort((a, b) => a.rootIndex - b.rootIndex) : items;
  }

  private createInvalidRoots(roots: InvalidRoot[], parent?: FSItem) {
    return roots.map((root) => FSItem.createInvalidRoot(root, parent, parent?.tag ?? ''));
  }

  async renderRootItems() {
    const populatedTags = Settings.groupByTags ? Tags.getPopulatedTags() : [];
    if (populatedTags.length) {
      const tagItems = populatedTags.map((tag) => new FSItem({ tag }));
      const untagged = this.getUntaggedRoots();
      const invalid = Settings.invalidRoots;
      if (Settings.showUntaggedAtRoot) return [...(await this.renderMultipleRoot(untagged, undefined, invalid)), ...tagItems];
      return untagged.length || invalid.length ? [...tagItems, new FSItem({ tag: NO_TAGS })] : tagItems;
    }

    if (!this.allPaths.length && !Settings.invalidRoots.length) return [];
    if (this.hasSingleRoot) return await this.renderSingleRoot();
    return await this.renderMultipleRoot(this.allPaths, undefined, Settings.invalidRoots);
  }

  private getUntaggedRoots() {
    return this.allPaths.filter((p) => !Tags.isTagged(p.smartKey ?? p.basePath));
  }

  private async renderTaggedItems(tag: string, parent: FSItem) {
    const items: FSItem[] = [];
    for (const fsPath of Tags.getPathsForTag(tag)) {
      if (isSmartKey(fsPath)) {
        const smartRoot = this.allPaths.find((p) => p.smartKey === fsPath);
        if (smartRoot) items.push(this.createSmartRoot(smartRoot, parent));
        continue;
      }
      const root = this.explorerPaths.find((p) => pathKey(p.basePath) === pathKey(fsPath));
      const [, error] = await safePromise(fs.stat(fsPath));
      if (error) continue;
      items.push(root ? new FSItem({ ...root, isRoot: true }, parent) : FSItem.createForPath(fsPath, parent));
    }
    this.applyDetails(items);
    return Settings.rootPathSortOrder === 'default' ? items : this.getRootSortedItems(items);
  }

  async getChildren(element?: FSItem): Promise<FSItem[]> {
    try {
      const generation = this.#refreshGeneration;
      const items = await this.resolveChildren(element);
      await this.#gitIgnored.decorate(items);
      if (generation !== this.#refreshGeneration) return items;
      for (const item of items) {
        if (!item.id || !item.basePath || item.isSmartRoot || item.isMessage || item.isTag) continue;
        let ancestor = item.parent;
        while (ancestor && !ancestor.isSmartRoot) ancestor = ancestor.parent;
        if (ancestor) continue;
        const key = pathKey(item.basePath);
        let rows = this.#physicalItems.get(key);
        if (!rows) {
          rows = new Map();
          this.#physicalItems.set(key, rows);
        }
        rows.set(item.id, item);
      }
      return items;
    } catch (err) {
      log(`Something went wrong!: ${String(err)}`);
      return [];
    }
  }

  private async resolveChildren(element?: FSItem): Promise<FSItem[]> {
    if (!element) {
      this.#singleFolderRoot = undefined;
      const items = await this.renderRootItems();
      setContext('secondaryExplorer.hasValidPaths', items.length > 0);
      const singleRoot = this.#singleFolderRoot as { worktree: boolean; gitRepos: boolean } | undefined;
      setContext('secondaryExplorer.hasSingleFolderRoot', !!singleRoot);
      setContext('secondaryExplorer.hasSingleWorktreeRoot', !!singleRoot?.worktree);
      setContext('secondaryExplorer.hasSingleGitReposRoot', !!singleRoot?.gitRepos);
      setContext('secondaryExplorer.hasSingleSmartRoot', items.length === 1 && items[0].isSmartRoot);
      return items;
    }
    if (element.virtual) return await this.getVirtualChildren(element);
    if (element.isMessage) return [];
    if (element.isTag) {
      const parentItem = new FSItem({ tag: element.tag });
      if (element.tag === NO_TAGS) return await this.renderMultipleRoot(this.getUntaggedRoots(), parentItem, Settings.invalidRoots);
      return await this.renderTaggedItems(element.tag!, parentItem);
    }
    if (element.isSmartRoot) return await this.getSmartChildren(element);
    // File nesting: return pre-computed nested children for a parent file
    if (element.nestedChildren?.length) return element.nestedChildren;
    return await this.getChildrenItems(element);
  }
}
