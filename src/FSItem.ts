import type { Stats } from 'fs';
import * as fsx from 'fs-extra';
import * as path from 'path';
import * as vscode from 'vscode';
import { Commands, defaultExclude, defaultInclude, NO_TAGS } from './constants';
import { Settings, NormalizedPaths, InvalidRoot } from './Settings';
import { buildCommitFileUri } from './providers/commitUri';
import { contributorLabel } from './smart/contributors';
import type { CommitInfo, Contributor } from './smart/contributors';
import type { ChangedFile } from './smart/gitLog';
import { describeSmart, smartKindIcon } from './smart/parse';
import { relativeTo } from './smart/pathUtil';
import type { ClipboardEntry, ResolvedSmart } from './smart/types';
import { Tags } from './Tags';
import { getFormattedPatternPaths, getSeparators, log, normalizePath, pathKey } from './utils';
import { describeItem, formatSize, ItemDetails, ItemsSortBy, resolveCreatedMs } from './utils/details';
import { isCodeWorkspaceFile } from './utils/codeWorkspace';
import { getEmojiAssetUri } from './utils/emoji';
import { readCurrentBranch } from './utils/worktree';
import { clipboardLabel, countLines, formatCopiedAge } from './utils/clipboardHistory';
import { buildDisplayVars, DisplayPosition, evaluateDisplayName, hasDisplayName } from './utils/displayName';
import { ActionItem, ActionRoot, appliesTo, relativeForMatching } from './utils/actionItem';

const reportedDisplayErrors = new Set<string>();

export type VirtualRow =
  | { kind: 'contributor'; repoRoot: string; contributor: Contributor }
  | { kind: 'commit'; repoRoot: string; commit: CommitInfo }
  | { kind: 'commitFile'; repoRoot: string; commit: CommitInfo; file: ChangedFile }
  /** A folder inside a commit's file tree; `files` are all the files of the commit and `dir` ends with `/`. */
  | { kind: 'commitFolder'; repoRoot: string; commit: CommitInfo; files: ChangedFile[]; dir: string }
  | { kind: 'showMore'; repoRoot: string; contributor: Contributor; remaining: number }
  | { kind: 'clipboardEntry'; id: string; text: string };

const CHANGE_STATUS_LABELS: Record<string, string> = { A: 'Added', M: 'Modified', D: 'Deleted', R: 'Renamed', C: 'Copied', T: 'Type changed' };

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;
const formatCommitDate = (ms: number) => new Date(ms).toLocaleDateString();

export type SmartMessageLevel = 'info' | 'warning' | 'error';

export type ItemStats = Pick<Stats, 'size' | 'mtimeMs' | 'isFile' | 'isDirectory'> & Partial<Pick<Stats, 'birthtimeMs' | 'ctimeMs'>>;

export type FSItemProps = {
  tag?: string;
  /** Builds a non-selectable informational row (used by smart roots for errors and notices). */
  message?: { text: string; level: SmartMessageLevel; tooltip?: string };
  basePath?: string;
  description?: string | boolean | undefined;
  tooltip?: string | vscode.MarkdownString | undefined;
  include?: string[];
  exclude?: string[];
  name?: string;
  isRoot?: boolean;
  showEmptyDirectories?: boolean;
  viewAsList?: boolean;
  rootIndex?: number;
  sortOrderPattern?: string[];
  itemDetails?: ItemDetails;
  itemsSortBy?: ItemsSortBy;
  icon?: string;
  fileDisplayName?: string;
  folderDisplayName?: string;
  /** Action items of the containing root, inherited by every child. */
  actionItems?: ActionItem[];
  /** The root that holds `actionItems`; set by the root row and inherited by its children. */
  actionRoot?: ActionRoot;
  /** Summary of the include/exclude patterns of a filtered root; only used for roots. */
  filterSummary?: string;
  /** True for a root that can be switched between Git worktrees; only used for roots. */
  worktree?: boolean;
  /** Set for a root that can be switched between the Git repositories of a folder; only used for roots. */
  gitRepos?: { baseFolder: string; maxDepth: number };
  /** Stats the caller already has; saves the constructor a file system call. Never inherited by children. */
  stats?: ItemStats;
};

function safeStatSync(fsPath: string): Stats | undefined {
  try {
    return fsx.statSync(fsPath);
  } catch {
    return undefined;
  }
}

export class FSItem extends vscode.TreeItem {
  basePath: string;
  isRoot: boolean;
  isTag: boolean;
  rootIndex: number;
  type: 'file' | 'folder';
  tag?: string;
  include?: string[];
  exclude?: string[];
  sortOrderPattern?: string[];
  itemDetails?: ItemDetails;
  itemsSortBy?: ItemsSortBy;
  fileDisplayName?: string;
  folderDisplayName?: string;
  actionItems?: ActionItem[];
  actionRoot?: ActionRoot;
  /** Position among the sibling folders, set when display names are applied; files use their parent's. */
  folderIndex = 0;
  /** Only these numbers are kept from the file stats to limit memory use. */
  size?: number;
  mtimeMs?: number;
  createdMs?: number;
  showEmptyDirectories?: boolean;
  viewAsList?: boolean;
  parent?: FSItem;
  nestedChildren?: FSItem[];
  /** Set only on smart roots, e.g. `smart:today`. */
  smartKey?: string;
  smart?: ResolvedSmart;
  smartError?: string;
  /** Tooltip held back so VS Code asks `resolveTreeItem` for it on hover; see `TreeDataProvider.getTreeItem`. */
  baseTooltip?: string | vscode.MarkdownString;
  hasPreviewedTooltip = false;
  isMessage = false;
  /** Set on the rows of a Top Contributors smart folder; they are message rows that carry their Git data. */
  virtual?: VirtualRow;
  /** True for a configured root whose path is missing; it is a message row that still knows its `rootIndex`. */
  isInvalidRoot = false;

  /** True for roots defined by a query instead of a folder. */
  get isSmartRoot() {
    return !!this.smartKey;
  }

  /** Key used to tag this item: the smart key for smart roots, otherwise its path. */
  get tagKey() {
    return this.smartKey ?? this.basePath;
  }

  /** The name on disk. `label` may show a custom display name instead, so logic must not rely on it. */
  get realName() {
    return this.basePath ? path.basename(this.basePath) : String(this.label);
  }

  constructor(
    {
      tag,
      message,
      basePath = '',
      name,
      description,
      tooltip,
      rootIndex = -1,
      isRoot = false,
      showEmptyDirectories,
      viewAsList,
      include,
      exclude,
      sortOrderPattern,
      itemDetails,
      itemsSortBy,
      icon,
      fileDisplayName,
      folderDisplayName,
      actionItems,
      actionRoot,
      filterSummary,
      worktree,
      gitRepos,
      stats,
    }: FSItemProps,
    parent?: FSItem,
  ) {
    if (message) {
      super(message.text, vscode.TreeItemCollapsibleState.None);
      this.basePath = '';
      this.rootIndex = -1;
      this.isRoot = false;
      this.isTag = false;
      this.type = 'file';
      this.parent = parent;
      this.isMessage = true;
      this.contextValue = 'smartMessage';
      this.tooltip = message.tooltip ?? message.text;
      this.iconPath = new vscode.ThemeIcon(message.level === 'info' ? 'info' : message.level === 'warning' ? 'warning' : 'error');
      return;
    }

    if (tag) {
      super(tag, vscode.TreeItemCollapsibleState.Collapsed);
      this.basePath = '';
      this.rootIndex = -1;
      this.isRoot = false;
      this.isTag = true;
      this.type = 'folder';
      this.contextValue = 'tag';
      this.tag = tag;
      this.iconPath = new vscode.ThemeIcon('tag');
      this.id = `tag:${tag}`;

      if (tag === NO_TAGS) {
        this.label = '';
        this.description = tag;
        const tooltip = new vscode.MarkdownString();

        // 1. Enable command links and icons
        tooltip.isTrusted = true;
        tooltip.supportThemeIcons = true;

        tooltip.appendMarkdown(`#### **Unorganized Paths**\n\n`);
        tooltip.appendMarkdown(`This group contains all root paths that currently have no tags assigned.\n\n`);

        const showWorkspaceSetting = Settings.usesWorkspaceTarget;

        // 2. Add the link to settings
        // The syntax is [Label](command:commandId?args)
        const settingsArg = encodeURIComponent(JSON.stringify('secondaryExplorer.showUntaggedAtRoot'));
        tooltip.appendMarkdown(
          showWorkspaceSetting
            ? `$(settings-gear) [Show at root level instead of grouping](command:workbench.action.openWorkspaceSettings?${settingsArg})\n\n`
            : `$(settings-gear) [Show at root level instead of grouping](command:workbench.action.openSettings?${settingsArg})\n\n`,
        );

        tooltip.appendMarkdown(`---\n`);
        tooltip.appendMarkdown(`$(info) *Tip: Use the edit button to create or assign tags to these items.*`);

        this.tooltip = tooltip;
        this.iconPath = new vscode.ThemeIcon('tag-remove');
      }

      return;
    }

    const normalizedBasePath = normalizePath(basePath);
    const itemLabel = name || path.basename(normalizedBasePath);
    const itemStats = stats ?? safeStatSync(normalizedBasePath);
    // An unreadable path (e.g. a broken symlink) is shown as a plain file without details
    const isFile = itemStats ? itemStats.isFile() : true;
    const collapsibleState = isFile ? vscode.TreeItemCollapsibleState.None : vscode.TreeItemCollapsibleState.Collapsed;

    super(itemLabel, collapsibleState);

    this.resourceUri = vscode.Uri.file(normalizedBasePath);
    // Chained through the parent so the same path under another root or tag group gets its own id
    this.id = `${parent?.id ?? ''}/${isRoot ? `root:${rootIndex}:` : ''}${pathKey(normalizedBasePath)}`;
    const filters = isRoot && !isFile ? filterSummary : undefined;
    const isWorktreeRoot = !!worktree && isRoot && !isFile;
    const isGitReposRoot = !!gitRepos && isRoot && !isFile;
    const branch = (isWorktreeRoot || isGitReposRoot) && description === undefined ? readCurrentBranch(normalizedBasePath) : undefined;
    this.description = isRoot ? (branch ?? description) : undefined;
    this.tooltip = isRoot
      ? tooltip ||
        [
          `Root: ${itemLabel}`,
          isGitReposRoot ? `Repository: ${normalizedBasePath}` : isWorktreeRoot ? `Worktree: ${normalizedBasePath}` : undefined,
          filters,
        ]
          .filter(Boolean)
          .join('\n')
      : normalizedBasePath;
    const rootIcon = icon || (filters ? 'filter' : isWorktreeRoot || isGitReposRoot ? 'repo' : undefined);
    if (isRoot && (rootIcon || !isFile)) {
      if (rootIcon?.startsWith('emoji:')) {
        const match = /^emoji:([a-f0-9]+(?:-[a-f0-9]+)*)$/.exec(rootIcon);
        const extension = vscode.extensions.getExtension('Thinker.secondary-explorer');
        const uri = match && extension ? getEmojiAssetUri(extension.extensionUri, match[1]) : undefined;
        if (match && uri && fsx.existsSync(uri.fsPath)) {
          this.iconPath = uri;
          const emoji = String.fromCodePoint(...match[1].split('-').map((codepoint) => parseInt(codepoint, 16)));
          this.accessibilityInformation = { label: `${itemLabel}, ${emoji}` };
        } else {
          log(`Unable to load emoji icon: ${rootIcon}`);
          if (!isFile) this.iconPath = new vscode.ThemeIcon('root-folder');
        }
      } else if (rootIcon && path.isAbsolute(rootIcon)) {
        this.iconPath = vscode.Uri.file(rootIcon);
      } else {
        this.iconPath = new vscode.ThemeIcon(rootIcon || 'root-folder');
      }
    }
    // used as a viewItem in the package.json
    this.contextValue = tag
      ? 'tag'
      : isRoot
        ? isFile
          ? 'rootFile'
          : isGitReposRoot
            ? 'gitReposRoot'
            : isWorktreeRoot
              ? 'worktreeRoot'
              : filters
                ? 'filteredRoot'
                : 'root'
        : isFile
          ? 'file'
          : 'folder';
    if (isFile && isCodeWorkspaceFile(normalizedBasePath)) this.contextValue += '.workspace';

    this.actionItems = actionItems;
    this.actionRoot = isRoot ? { basePath: normalizedBasePath, name: itemLabel } : actionRoot;
    const applicableActions = this.getApplicableActions(isFile ? 'file' : 'folder', isRoot, normalizedBasePath);
    if (applicableActions.length) {
      this.contextValue += '.action';
      // The play icon's tooltip is its static command title, so the configured names go in the row tooltip instead
      if (typeof this.tooltip === 'string') {
        this.tooltip += `\nRun: ${applicableActions.map((action) => action.name ?? action.command).join(', ')}`;
      }
    }

    this.parent = parent;
    this.rootIndex = rootIndex;
    this.isTag = false;
    this.tag = tag;
    this.isRoot = isRoot;
    this.type = isFile ? 'file' : 'folder';

    // Users configurations
    this.basePath = normalizedBasePath;
    this.include = include;
    this.exclude = exclude;
    this.showEmptyDirectories = showEmptyDirectories;
    this.viewAsList = viewAsList;
    this.sortOrderPattern = sortOrderPattern;
    this.itemDetails = itemDetails;
    this.itemsSortBy = itemsSortBy;
    this.fileDisplayName = fileDisplayName;
    this.folderDisplayName = folderDisplayName;
    this.mtimeMs = itemStats?.mtimeMs;
    this.createdMs = itemStats ? resolveCreatedMs(itemStats) : undefined;
    if (isFile) {
      this.command = {
        command: Commands.OpenFile,
        title: 'Open File',
        arguments: [this],
      };
      this.resourceUri = vscode.Uri.file(normalizedBasePath);
    }
  }

  /** The action items of the containing root that apply to this item. */
  getApplicableActions(kind: 'file' | 'folder' = this.type, isRoot = this.isRoot, fsPath = this.basePath): ActionItem[] {
    if (!this.actionItems?.length || !this.actionRoot) return [];
    const relPath = relativeForMatching(this.actionRoot, { path: fsPath, kind, isRoot });
    return this.actionItems.filter((action) => appliesTo(action, kind, relPath));
  }

  /**
   * Shows the `itemDetails` template as the description of child rows, which keep any description they already have
   * (e.g. a smart result's relative folder) and append the details to it. Root rows are never changed.
   */
  applyDetails(template: ItemDetails, now: number, locale: string) {
    if (this.isTag || this.isMessage || this.isRoot || !template) return;

    const details = describeItem(
      template,
      { isDirectory: this.type === 'folder', name: this.realName, size: this.size, mtimeMs: this.mtimeMs, createdMs: this.createdMs },
      now,
      locale,
    );
    if (!details) return;
    this.description = typeof this.description === 'string' && this.description ? `${this.description} · ${details}` : details;

    if (typeof this.tooltip === 'string' && this.mtimeMs !== undefined) {
      const lines = [this.tooltip, `Modified: ${new Date(this.mtimeMs).toLocaleString()}`];
      if (this.createdMs !== undefined) lines.push(`Created: ${new Date(this.createdMs).toLocaleString()}`);
      if (this.type === 'file' && this.size !== undefined) lines.push(`Size: ${formatSize(this.size)} (${this.size.toLocaleString()} bytes)`);
      this.tooltip = lines.join('\n');
    }
  }

  /**
   * Replaces the label with the root's `fileDisplayName` / `folderDisplayName` pattern. Only the label changes, never the
   * file. A pattern that fails keeps the real name and is reported once.
   */
  applyDisplayName(position: DisplayPosition) {
    if (this.isRoot || this.isTag || this.isMessage) return;
    const pattern = this.type === 'folder' ? this.folderDisplayName : this.fileDisplayName;
    if (!hasDisplayName(pattern)) return;
    try {
      this.label = evaluateDisplayName(pattern, buildDisplayVars(this.type, this.basePath, position));
    } catch (err) {
      const message = `Cannot apply the ${this.type} display name "${pattern}": ${err instanceof Error ? err.message : String(err)}. Showing the real name.`;
      if (!reportedDisplayErrors.has(message)) {
        reportedDisplayErrors.add(message);
        log(message);
      }
    }
  }

  /** Builds a non-root item for any path, inheriting include/exclude/view options from its containing root. */
  static createForPath(fsPath: string, parent?: FSItem): FSItem {
    const normalized = normalizePath(fsPath);
    const container = Settings.getContainingRoot(normalized);
    const options = container
      ? { ...container, actionRoot: { basePath: container.basePath, name: container.name } }
      : { include: getFormattedPatternPaths(defaultInclude), exclude: getFormattedPatternPaths(defaultExclude) };
    return new FSItem({ ...options, basePath: normalized, name: path.basename(normalized), isRoot: false, rootIndex: -1 }, parent);
  }

  /** Builds a smart root. `idScope` keeps ids unique when the same root is rendered under several tag groups. */
  static createSmartRoot(root: NormalizedPaths, parent?: FSItem, idScope = ''): FSItem {
    const summary = root.smart ? describeSmart(root.smart) : root.smartError;
    const item = new FSItem(
      {
        basePath: root.basePath,
        name: root.name,
        isRoot: true,
        rootIndex: root.rootIndex,
        include: root.include,
        exclude: root.exclude,
        viewAsList: root.viewAsList,
        fileDisplayName: root.fileDisplayName,
        folderDisplayName: root.folderDisplayName,
        icon: root.icon || (root.smart ? smartKindIcon(root.smart.kind) : 'warning'),
        description: typeof root.description === 'string' ? root.description : summary,
      },
      parent,
    );
    item.smartKey = root.smartKey;
    item.smart = root.smart;
    item.smartError = root.smartError;
    item.contextValue = root.smart?.kind === 'clipboardHistory' ? 'smartClipboardRoot' : 'smartRoot';
    // A folder URI would add folder decorations and make the root look like a physical folder
    item.resourceUri = undefined;
    item.tooltip = root.tooltip || `${root.name}${summary ? `\n${summary}` : ''}`;
    item.id = `smartRoot:${idScope}|${root.smartKey}`;
    return item;
  }

  /** Builds a result row of a smart root: a file with its relative folder as the description. */
  static createSmartChild(result: { filePath: string; detail?: string }, root: FSItem): FSItem {
    const child = new FSItem(
      {
        basePath: result.filePath,
        name: path.basename(result.filePath),
        include: root.include,
        exclude: root.exclude,
        fileDisplayName: root.fileDisplayName,
        folderDisplayName: root.folderDisplayName,
      },
      root,
    );
    const relDir = path.dirname(relativeTo(root.basePath, result.filePath));
    child.description = relDir && relDir !== '.' ? relDir.split('/').join(getSeparators().copyRelativePathSeparator) : undefined;
    child.tooltip = result.detail ? `${child.basePath}\n${result.detail}` : child.basePath;
    return child;
  }

  static createMessage(text: string, level: SmartMessageLevel, parent?: FSItem, tooltip?: string): FSItem {
    return new FSItem({ message: { text, level, tooltip } }, parent);
  }

  /**
   * Virtual rows are built as message rows so every feature that skips messages (tags, drag and drop, file operations)
   * skips them too; they then override how they look and behave.
   */
  private static createVirtual(virtual: VirtualRow, label: string, parent: FSItem, idPart: string, collapsible: vscode.TreeItemCollapsibleState): FSItem {
    const item = new FSItem({ message: { text: label, level: 'info' } }, parent);
    item.virtual = virtual;
    item.collapsibleState = collapsible;
    item.id = `${parent.id ?? 'virtual'}>${idPart}`;
    return item;
  }

  static createContributor(contributor: Contributor, repoRoot: string, rangeLabel: string, parent: FSItem): FSItem {
    const item = FSItem.createVirtual(
      { kind: 'contributor', repoRoot, contributor },
      contributorLabel(contributor),
      parent,
      `c:${contributor.key}`,
      vscode.TreeItemCollapsibleState.Collapsed,
    );
    const commits = plural(contributor.count, 'commit');
    item.contextValue = 'contributor';
    item.iconPath = new vscode.ThemeIcon('account');
    item.description = `${contributor.email} · ${commits}`;
    item.tooltip = [
      contributor.names.join(', '),
      contributor.email,
      `${commits} · ${rangeLabel}`,
      `First ${formatCommitDate(contributor.firstMs)} · Last ${formatCommitDate(contributor.lastMs)}`,
    ].join('\n');
    item.accessibilityInformation = { label: `${contributorLabel(contributor)}, ${contributor.email}, ${commits}` };
    return item;
  }

  static createCommit(commit: CommitInfo, repoRoot: string, parent: FSItem): FSItem {
    const item = FSItem.createVirtual(
      { kind: 'commit', repoRoot, commit },
      commit.subject || '(no message)',
      parent,
      `m:${commit.sha}`,
      vscode.TreeItemCollapsibleState.Collapsed,
    );
    const shortSha = commit.sha.slice(0, 7);
    item.contextValue = 'contributorCommit';
    item.iconPath = new vscode.ThemeIcon('git-commit');
    item.description = `${formatCommitDate(commit.timeMs)} · ${shortSha}`;
    item.tooltip = `${commit.subject}\n\n${commit.name} <${commit.email}>\n${new Date(commit.timeMs).toLocaleString()}\n${commit.sha}\n${repoRoot}`;
    item.accessibilityInformation = { label: `Commit ${commit.subject}, ${formatCommitDate(commit.timeMs)}, ${shortSha}` };
    return item;
  }

  static createCommitFile(file: ChangedFile, commit: CommitInfo, repoRoot: string, parent: FSItem): FSItem {
    const item = FSItem.createVirtual(
      { kind: 'commitFile', repoRoot, commit, file },
      path.posix.basename(file.path),
      parent,
      `f:${file.path}`,
      vscode.TreeItemCollapsibleState.None,
    );
    const status = CHANGE_STATUS_LABELS[file.status] ?? file.status;
    const renamed = file.oldPath ? ` (from ${file.oldPath})` : '';
    item.contextValue = 'contributorFile';
    // The file icon comes from the icon theme, through the name and extension of this URI
    item.iconPath = undefined;
    item.resourceUri = buildCommitFileUri({ repoRoot, revision: commit.sha, filePath: file.path });
    item.description = status;
    item.tooltip = `${file.path}${renamed}\n${status} in ${commit.sha.slice(0, 7)}`;
    item.accessibilityInformation = { label: `${file.path}, ${status}` };
    item.command = { command: Commands.OpenCommitFile, title: 'Open File at This Commit', arguments: [item] };
    return item;
  }

  /** `parentDir` is the folder row above (or an empty string); the label is the path below it, so single-child chains read as one row. */
  static createCommitFolder(dir: string, parentDir: string, files: ChangedFile[], commit: CommitInfo, repoRoot: string, parent: FSItem): FSItem {
    const name = dir.slice(parentDir.length).replace(/\/$/, '');
    const item = FSItem.createVirtual(
      { kind: 'commitFolder', repoRoot, commit, files, dir },
      name,
      parent,
      `d:${dir}`,
      vscode.TreeItemCollapsibleState.Collapsed,
    );
    const count = plural(files.filter((file) => file.path.startsWith(dir)).length, 'file');
    item.contextValue = 'contributorFolder';
    item.iconPath = vscode.ThemeIcon.Folder;
    item.description = count;
    item.tooltip = `${dir}\n${count} changed in ${commit.sha.slice(0, 7)}`;
    item.accessibilityInformation = { label: `Folder ${dir}, ${count}` };
    return item;
  }

  static createShowMore(contributor: Contributor, repoRoot: string, remaining: number, parent: FSItem): FSItem {
    const item = FSItem.createVirtual(
      { kind: 'showMore', repoRoot, contributor, remaining },
      `Show more commits (${remaining} remaining)`,
      parent,
      'more',
      vscode.TreeItemCollapsibleState.None,
    );
    item.contextValue = 'contributorMore';
    item.iconPath = new vscode.ThemeIcon('ellipsis');
    item.tooltip = `Show more commits by ${contributorLabel(contributor)}`;
    item.command = { command: Commands.ShowMoreCommits, title: 'Show More Commits', arguments: [item] };
    return item;
  }

  /** Builds a row of a Clipboard History folder; clicking it pastes the text. */
  static createClipboardEntry(entry: ClipboardEntry, parent: FSItem): FSItem {
    const label = entry.source ?? clipboardLabel(entry.text);
    const item = FSItem.createVirtual(
      { kind: 'clipboardEntry', id: entry.id, text: entry.text },
      label,
      parent,
      `cb:${entry.id}`,
      vscode.TreeItemCollapsibleState.None,
    );
    const lines = countLines(entry.text);
    const age = formatCopiedAge(entry.copiedAt, Date.now());
    item.contextValue = 'clipboardEntry';
    item.iconPath = new vscode.ThemeIcon(entry.source ? 'file' : 'note');
    item.description = lines > 1 ? `${age} \u00b7 ${plural(lines, 'line')}` : age;
    const preview = entry.text.length > 1000 ? `${entry.text.slice(0, 1000)}\u2026` : entry.text;
    item.tooltip = entry.source ? `${entry.source}\n\n${preview}` : preview;
    item.accessibilityInformation = {
      label: `${entry.source ? `File ${label}` : label}, copied ${age}${lines > 1 ? `, ${plural(lines, 'line')}` : ''}`,
    };
    item.command = { command: Commands.PasteClipboardEntry, title: 'Paste at Cursor', arguments: [item] };
    return item;
  }

  /** Builds a row for a configured root that cannot be shown, so it can be fixed or removed. `idScope` keeps ids unique across tag groups. */
  static createInvalidRoot(root: InvalidRoot, parent?: FSItem, idScope = ''): FSItem {
    const item = new FSItem({ message: { text: root.name, level: 'warning', tooltip: `${root.reason}\n${root.path}` } }, parent);
    item.rootIndex = root.rootIndex;
    item.isInvalidRoot = true;
    item.contextValue = 'invalidRoot';
    item.description = `Invalid path · ${root.reason}`;
    item.iconPath = new vscode.ThemeIcon('warning', new vscode.ThemeColor('list.warningForeground'));
    item.id = `invalidRoot:${idScope}|${root.rootIndex}`;
    item.accessibilityInformation = { label: `${root.name}, invalid path. ${root.reason}` };
    return item;
  }

  static getItem(fsPath: string): FSItem | undefined {
    const normalizedFsPath = normalizePath(fsPath);
    const roots = Settings.parsedPaths;
    const grouped = Settings.groupByTags && Tags.getPopulatedTags().length > 0;

    const findRoot = (p: string) => {
      const key = pathKey(p);
      return roots.find((r) => pathKey(r.basePath) === key);
    };
    // Items rendered at the top level of a tag group (or the tree): roots and, when grouped, any tagged path
    const isAnchor = (p: string) => !!findRoot(p) || (grouped && Tags.isTagged(p));

    let hasAnchor = false;
    for (let current = normalizedFsPath; ; current = normalizePath(path.dirname(current))) {
      if (isAnchor(current)) {
        hasAnchor = true;
        break;
      }
      if (normalizePath(path.dirname(current)) === current) break;
    }
    if (!hasAnchor) return;

    const getTagParent = (p: string, isRoot: boolean): FSItem | undefined => {
      if (!grouped) return undefined;
      const [firstTag] = Tags.getTagsForPath(p);
      if (firstTag) return new FSItem({ tag: firstTag });
      // Untagged roots sit in the "no tags" group unless they are shown at the root level
      return isRoot && !Settings.showUntaggedAtRoot ? new FSItem({ tag: NO_TAGS }) : undefined;
    };

    // Smart roots are also top-level rows, so a lone physical root is not the whole tree when smart roots exist
    const hasSingleRoot = Settings.allParsedPaths.length === 1 && !Settings.invalidRoots.length;

    const build = (p: string): FSItem | undefined => {
      const root = findRoot(p);
      if (root) {
        // With a single root and no tag groups, the root's children are the top level
        if (!grouped && hasSingleRoot) return undefined;
        return new FSItem({ ...root, isRoot: true }, getTagParent(p, true));
      }
      if (isAnchor(p)) return FSItem.createForPath(p, getTagParent(p, false));
      return FSItem.createForPath(p, build(normalizePath(path.dirname(p))));
    };

    return build(normalizedFsPath);
  }
}
