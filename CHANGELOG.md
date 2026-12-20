# Change Log

All notable changes to the "secondary-explorer" extension will be documented in this file.

Check [Keep a Changelog](http://keepachangelog.com/) for recommendations on how to structure this file.

## [24.0.0] - 2026-12-20

### Added

- `actionItem` path option. Adds a play icon to matching files and folders that runs a command such as `node ${fileName}` in the terminal. Supports path variables, `cwd`, `args`, `env`, `envFile`, `include` and `exclude`, a new or reused terminal, and several actions per path.
  - Example that shows the icon only on Jest test files:

    ```json
    {
      "name": "Run Jest test",
      "command": "npx jest",
      "args": ["--config", "libs/core/jest.config.ts", "--runTestsByPath", "${filePath}"],
      "target": "file",
      "include": ["*.test.ts", "*.test.tsx"],
      "cwd": "${rootPath}",
      "terminal": "reuse",
      "terminalName": "Jest"
    }
    ```

  - The settings schema and the saved workspaces schema now offer this example.
  - **Configure Action Item...** in the context menu of a root asks for the name, command, arguments, target, include, exclude and working directory, and saves the result. A new action starts with the Jest example as its values.
- **Clipboard History** smart folder. Lists the text you copied, newest first.
  - Click an item to paste it at the cursor. The copy icon copies it again and the trash icon deletes it. The icon on the folder clears the history, and another one pauses or resumes capturing.
  - When the whole text of a file is copied, the item shows the file name with its extension.
  - Needs no `basePath`. `limit` sets how many items are kept (50 by default). The history is stored unencrypted in the extension's global storage.

### Changed

- The Switch Worktree icon is always on for the root of a Git repository. The `worktree` property is no longer written to `secondaryExplorer.paths` or read from it, so `"worktree": false` no longer turns the icon off. Existing `worktree` entries are ignored and marked as deprecated in the settings schema.
- A workspace with a single folder shows the folder name as the view title, even when a saved workspace is active.
- The view title shows an Edit Smart Folder Options button when the only root is a smart folder, including a Git Repos folder. For a Git Repos folder it edits the searched folder and the search depth.
- Saved workspaces in the Workspaces view use the Secondary Explorer icon. The active workspace shows `active` after its path count.

## [23.0.0] - 2026-12-20

### Added

- **Open Folder...** is the first item in the view title's `...` menu. It browses for a folder and opens it like **Open in Secondary Explorer**, without opening a new window.
- **Top Contributors** smart folder. Shows the contributors with the most commits in a Git repository, grouped by email.
  - Pick the repository (workspace folder or **Browse...**), how many contributors to show, a timeline, a commit message pattern, merge commits and the branch.
  - Expand a contributor to see their commits, expand a commit to see its changed files as a folder tree, and click a file to open it at that commit.
  - Filter people with `includeContributors` and `excludeContributors`, or use **Exclude Contributor** in the context menu.
  - Copy icons on contributors and commits copy the email and the commit hash.
  - Example:

    ```json
    {
      "basePath": "${workspaceFolder}",
      "name": "Top Contributors",
      "smart": {
        "kind": "topContributors",
        "level": 5,
        "timeline": "thisYear",
        "messagePattern": "*",
        "excludeContributors": ["*[bot]*"]
      }
    }
    ```
- **Git Repos** smart folder. Choose **Git Repos** in **Add Smart Folder...**, browse to a folder that holds many Git repositories, and the first repository found (up to 5 levels deep, linked worktrees skipped) is shown as a normal folder. The **Switch Git Repository** icon lists every repository with its folder and branch; choosing one updates `basePath`. Example `secondaryExplorer.paths` entry (`maxDepth` is optional, default 5, max 20):

  ```json
  {
    "basePath": "${userHome}/workspaces/repo1",
    "smart": {
      "kind": "gitRepos",
      "gitBaseFolders": "${userHome}/workspaces",
      "maxDepth": 5
    },
    "worktree": true
  }
  ```

### Changed

- **Add File/Folder to Secondary Explorer...** is now **Add Folder to Secondary Explorer...**.

### Fixed

- `include` and `exclude` on a `paths` entry now work in two steps. `include` first keeps only the matching files and
  folders (everything when it is empty or not set), then `exclude` removes what it matches from that list.
  - A folder that does not match `include` and holds no matching file is hidden, even with `showEmptyDirectories` on.
  - A folder that matches `include` brings its contents.
  - Patterns are matched against the path inside the root folder, not the full path on disk, so a parent folder outside the root can no longer make a pattern hit or miss.
  - Patterns such as `src/*.ts` now also work inside nested folders and in list mode, hover summaries, **Search Files** and smart folders.
- **Exclude From Explorer** now saves a simple relative path such as `"installed-plugins"` in `exclude` instead of
  `"**/installed-plugins"` plus `"**/installed-plugins/**"`. An excluded folder hides everything inside it. Patterns
  already in your settings are kept as written.

## [22.0.0] - 2026-12-18

### Added

- **Open in Secondary Explorer** in the file explorer context menu, next to **Add to Secondary Explorer**. It replaces the
  current paths, tags and view settings with only the selected file or folder as a new unsaved (untitled) workspace.
  Nothing is written to `workspaces.json` until you save it, and **Add to Secondary Explorer** then adds to it. You are
  asked first if the current paths are unsaved.
- **Open in Current Window** for `.code-workspace` files, which also get an inline icon to open them in a new window. Folders get it too, between **Reveal in Explorer View** and **Add Folder to Workspace...**.
- **Worktree folders**. A Git repository root added to the explorer shows its branch and always gets the **Switch
  Worktree** icon, even before the repository has any other worktree (set `"worktree": false` to turn it off). With no
  other worktree yet, the icon asks whether to add one. Use it to pick another worktree, add one, prune stale ones, or delete
  one (with confirmation). Tags do not follow the folder to another worktree. When the view has a single folder (so no
  root row is shown), the **Switch Worktree** and **Open in New Window** icons appear in the view title instead.

  ```json
  "secondaryExplorer.paths": [
    { "basePath": "C:/projects/my-repo", "name": "my-repo", "worktree": true }
  ]
  ```

- **Git ignored files are greyed out.** Inside a root that is in a Git repository, files and folders ignored by the
  repository's `.gitignore` are shown dimmed, and so is the repository's `.git` folder even though `.gitignore` never lists
  it. Nothing is hidden. A folder added directly (for example `node_modules`) is never greyed out, nor are its children.
- **Saved Workspaces is a tree.** Expand a workspace to list its paths. Click a path to open only that path in the
  Secondary Explorer. Paths have inline **Open in New Window** and **Remove** buttons, and
  a context menu with **Open in Secondary Explorer**, **Add to Secondary Explorer**, **Reveal in File Explorer**, **Open in Current Window**, **Add Folder to Workspace...** and **Open in Integrated Terminal**.
  Paths that are missing or cannot be resolved get an **Edit Path** button, and every path has **Rename**
  in its context menu to set the folder's `name` in the saved workspace.

### Removed

- **Watch Workspace Files or Folders…** and the settings `secondaryExplorer.workspaceFolderPaths` and
  `secondaryExplorer.workspaceFolderPath`. Workspaces that were already added stay in the list and can now be deleted.
  Use **Import Workspace Files…** to import `.code-workspace` files.

### Changed

- Clicking a saved workspace now expands it. Load it with the new folder-opened icon or **Load Saved Workspace…** in the
  context menu.

- Nothing is excluded by default any more. `node_modules`, `dist`, `build` and `out` now show up unless you set `exclude`
  on the path. Paths that already list `exclude` keep hiding those entries, and any `exclude` pattern now gives the folder
  the filter icon.

- **Search Files** and **Quick Filter…** moved from the view title icons into the `...` menu. **Clear Quick Filter** stays
  in the title while a filter is active.

## [21.0.0] - 2026-12-17

### Saved workspaces schema

- Added a JSON schema for `SecondaryExplorer/workspaces.json`, so editing the saved workspaces file gives completions,
  descriptions and validation for `paths`, `tags` and the view settings stored with each workspace.

### Filtered folders

- Every root folder has an **Edit Filters** filter icon. It opens a quick pick for include globs, then one for exclude
  globs, and saves them as `include` and `exclude` on the `paths` entry so only the matching files are shown.
- Folders with filters get a filter icon of their own (the tooltip lists the patterns).
- The view title `...` menu is grouped into Add, View and More sections separated by lines.
- Added **Edit Name** to the context menu of root folders and files. It asks for a name and saves it as `name` on the
  `paths` entry; an empty name goes back to the folder or file name.

### Display names

- Added `fileDisplayName` and `folderDisplayName` to `secondaryExplorer.paths` entries. They change only how
  nested files and folders are labelled (nothing is renamed) and also apply to smart folders. Patterns are
  template strings with the variables `dirname`, `name`, `ext`, `dotExt`, `fileIndex`, `folderIndex` and `depth`.
  Without a pattern the real names are shown as before. The quick filter and Search Files match both the real
  name and the displayed name.

  ```jsonc
  {
    "basePath": "${userHome}/.copilot/skills",
    "name": "Skills",
    "include": ["SKILL.md"],
    // skills/review/SKILL.md is shown as "review_SKILL.md"
    "fileDisplayName": "${dirname}_${name}${dotExt}",
    // folders are shown as "1. review", "2. test", ...
    "folderDisplayName": "${folderIndex + 1}. ${name}"
  }
  ```

### Settings

- Added `secondaryExplorer.saveTarget` to control where changes made in the Secondary Explorer
  (paths, tags, smart folders, icons and options) are saved:
  - `always` asks for User (Global) or Workspace every time.
  - `once` (default) asks once per session and reuses the choice, as before.
  - `global` and `workspace` never ask and always save to that location.
- A setting the workspace already defines is still updated in the workspace. Without an open
  workspace, changes are saved to User settings without asking.
- With `always`, tag changes ask once per edit instead of once per tag and path.
- The save location prompt now says "Where should this change be saved?" and points to the new setting.

## [20.3.0] - 2026-12-17

### Workspaces

- The active saved workspace now stays in sync with the settings: path, tag and view setting changes
  are written to its entry automatically, and the save icon was removed.
- Edits to `workspaces.json` win over the settings. Saving the file applies the active entry's paths,
  tags and view settings, also on startup.
- Watching `.code-workspace` files only adds new entries and no longer overwrites paths of existing ones.
- Added `Save Workspace As…` to the Secondary Explorer view menu.
- The view title shows the name of the chosen saved workspace and keeps it when paths or settings
  change afterwards. Without a chosen workspace, several roots are titled `Untitled (Workspace)`;
  a single folder keeps its folder name.

### Properties

- Added a `Properties` entry to the right-click menu of roots, files and folders. It runs the
  `properties.show` command and is shown only for a single file or folder when the
  `Thinker.properties` extension is installed.

### Tags

- `secondaryExplorer.groupByTags` now defaults to `true`.
- Added `Manage Tags...` to the VS Code Explorer context menu for local files and folders,
  including multiple selections. Tag assignments are saved in `secondaryExplorer.tags`.

### Search and context menus

- Search shows `recently opened` beside the first recent result, like VS Code's file search.
- Moved `New File` and `New Folder` to the top of the Secondary Explorer context menu.
- The VS Code Explorer context menu entries (Reveal, Add, Manage Tags) now live in a
  separate group, set apart by separators.

## [20.2.0] - 2026-12-16

### Invalid root paths

- Added the `secondaryExplorer.showInvalidPaths` setting (default `true`). Configured
  root paths that are missing or cannot be resolved are now listed with a warning icon
  and an "Invalid path" description, instead of silently disappearing, so you can fix
  or remove them. Set it to `false` to ignore invalid paths as before.
- Added `Update Path...` (pencil icon or context menu) on an invalid root to type or
  browse for the correct path. Invalid roots can also be hidden or removed.

## [20.1.0] - 2026-12-16

### Auto-reveal

- Auto-reveal follows the active editor tab, including image, notebook, and diff
  tabs, and moves focus to the Secondary Explorer view.
- Auto-reveal is now a boolean setting. Existing `"focusNoScroll"` values still
  behave as `true`, but should be changed to `true` in settings.

### Explorer refresh

- Reduced unnecessary tree refreshes when files change, preventing frequent
  background writes from repeatedly showing the loading indicator.

## [20.0.0] - 2026-12-16

### Saved Workspaces

- Save and switch between named sets of paths, tags and view settings.
- Rename, delete or open saved workspaces in the current or a new window.
  Removing an entry does not delete its workspace file.
- Import workspace files or add their folders to Secondary Explorer.
- Watch folders or individual workspace files with the new setting below.
  Watched folders are scanned recursively; their entries cannot be removed from
  the list. The old singular setting remains a fallback until this setting is set.

```json
{
  "secondaryExplorer.workspaceFolderPaths": [
    "~/workspaces",
    "~/other/project.code-workspace"
  ]
}
```

## [19.0.0] - 2026-12-15

### Smart Folders

- Added: **Smart folders**. Add `smart` to a `secondaryExplorer.paths` entry to show the files that match a query instead of the contents of a folder. They follow tree or list view mode, and refresh automatically when files, Git or recent files change.
- Added: `Add Smart Folder...` (view `...` menu) to create one, `Edit Smart Folder Options` (pencil icon) to change its options, `Refresh Smart Folder` and `Toggle View Mode` on each smart folder.
- Added: Optional `id` on a path entry so a smart folder keeps its tags when renamed or reordered, and the optional `respectGitignore` and `useGitHistory` (`recentlyCreated`) options.

| `kind`               | Shows                                                    |
| -------------------- | -------------------------------------------------------- |
| `recentlyModified`   | Files modified in the last N hours or days               |
| `recentlyOpened`     | Files recently opened through Secondary Explorer         |
| `gitUnStagedChanges` | Working-tree and untracked files from Git                |
| `gitStagedChanges`   | Files staged in Git                                      |
| `gitConflicts`       | Files with unresolved merge conflicts                    |
| `contains`           | Files whose content matches a text or regex pattern      |
| `largerThan`         | Files above a size                                       |
| `recentlyCreated`    | Files created in the last N hours or days                |
| `olderThan`          | Files not modified for N days                            |
| `missingCompanion`   | Source files without a companion file (test, stories...) |

```jsonc
{
  "secondaryExplorer.paths": [
    { "basePath": "${workspaceFolder}", "name": "Today's Work", "icon": "history", "smart": { "kind": "recentlyModified", "since": "24h", "limit": 50 } },
    { "basePath": "${workspaceFolder}", "name": "TODOs", "icon": "checklist", "smart": { "kind": "contains", "pattern": "TODO|FIXME" } },
    { "basePath": "${workspaceFolder}", "name": "Large Files", "smart": { "kind": "largerThan", "size": "10MB" } },
    { "basePath": "${workspaceFolder}", "name": "Git Changed", "smart": { "kind": "gitUnStagedChanges" } },
    { "basePath": "${workspaceFolder}", "name": "Git Staged", "smart": { "kind": "gitStagedChanges" } },
    { "basePath": "${workspaceFolder}", "name": "Conflicts", "smart": { "kind": "gitConflicts" } },
    { "basePath": "${workspaceFolder}", "name": "New Files", "smart": { "kind": "recentlyCreated", "since": "7d" } },
    { "basePath": "${workspaceFolder}", "name": "Stale Files", "smart": { "kind": "olderThan", "days": 90 } },
    { "basePath": "${workspaceFolder}/src", "name": "Source Without Tests", "smart": { "kind": "missingCompanion", "source": "**/*.{ts,tsx}", "companion": "{name}.test.{ext}" } },
  ],
}
```

- Changed: Merge-conflict files are listed by `gitConflicts` only, not by `gitUnStagedChanges`.

### Tags

- Changed: Tags are now stored in the new `secondaryExplorer.tags` setting (tag name → paths) instead of `tags` on each `secondaryExplorer.paths` entry. Any file or folder can be tagged with `Manage Tags...`, and an item with several tags appears under each tag group.
- Added: Existing `tags` are migrated automatically into `secondaryExplorer.tags`.
- Added: Tags follow files and folders when they are renamed, moved, or restored with undo, and the tree refreshes when `secondaryExplorer.tags` changes.

```jsonc
{
  "secondaryExplorer.tags": {
    "📚 Reference": ["${userHome}/notes", "${workspaceFolders[0]}/docs"],
    "⭐ Favorite": ["${workspaceFolder}/package.json"],
  },
  "secondaryExplorer.groupByTags": true,
}
```

### Bulk Rename

- Added: Select several files or several folders and choose `Rename...` (or press `F2`) to rename them with one pattern. Placeholders: `${name}`, `${index}`, `${index+N}`, `${index-N}` and `${ext}`. A preview of the first new name shows while typing, and undo reverts the whole batch.
- Added: `secondaryExplorer.bulkRename.requireExtensionInPattern` (default `false`). When `true`, a pattern without `${ext}` removes the extension.
- Changed: `Rename...` with more than one item selected opens bulk rename instead of renaming only the last selected item.

### Undo / Redo

- Added: Undo is now a history stack (default depth 20, `secondaryExplorer.undoHistoryDepth`) instead of a single action, with redo on `Ctrl+Shift+Z` / `Ctrl+Y`.
- Added: **Show Operation History...** lists recent operations and undoes or redoes up to the one you pick.
- Added: Create, rename, bulk rename, move, copy, drag and drop and Copy/Move to Workspace Root are recorded.
- Changed: Undoing a create or copy follows `secondaryExplorer.deleteBehavior` instead of always deleting permanently.

### Rich Hover Previews

- Added: `secondaryExplorer.hoverPreview` (`"off"`, `"images"` or `"all"`, default `"off"`). Hovering an image (png, jpg, gif, webp, svg) shows a thumbnail with its dimensions and size; text and Markdown files show their first 15 lines; folders show the file count, total size and last-modified date. Previews are built only on hover.

### Details Mode

- Added: `itemDetails` is a template that sets the text shown next to each item, for example `${size} · ${modified}` renders `12.4 KB · 2h ago`. Arrange the variables in any order and add your own text around them. Variables: `${size}` (`12.4 KB`), `${bytes}` (`12,698`), `${modified}` (`2h ago`), `${modifiedDate}` (`Jan 15, 2025`), `${modifiedTime}` (`2:30 PM`), `${modifiedDateTime}`, `${created}` (`3d ago`), `${createdDate}`, `${createdTime}`, `${createdDateTime}`, `${type}` (`file` or `folder`) and `${ext}` (`ts`). A variable without a value, such as the size of a folder, is left out. See the README for details. A root always keeps its own `description`. Set it per root in `secondaryExplorer.paths` or globally with `secondaryExplorer.itemDetails` (default empty, which shows nothing). A root's value wins over the global one.
- Added: `itemsSortBy` (`name`, `modified`, `size`, `type`) sorts items, per root or globally with `secondaryExplorer.itemsSortBy`. `modified` lists the newest first and `size` the largest first. A matching `sortOrderPattern` keeps its group in front, and `itemsSortBy` orders the items inside each group.
- Added: **Show Item Details** and **Hide Item Details** commands in the view `...` menu. They set `secondaryExplorer.itemDetails` to `${size} · ${modified}` or to an empty string.
- Improved: Relative times refresh when the view becomes visible or the window regains focus.
- Improved: Items are no longer `stat`-ed twice while the tree is built.
- Fixed: A root's `sortOrderPattern` is now applied when `secondaryExplorer.itemsSortOrderPattern` is empty, and a `null` pattern no longer breaks sorting.

```jsonc
{
  "secondaryExplorer.paths": [
    // Newest downloads first, with size and age
    { "basePath": "${userHome}/Downloads", "name": "Downloads", "itemDetails": "${size} · ${modified}", "itemsSortBy": "modified" },
    // Biggest build outputs first, size only
    { "basePath": "${workspaceFolder}/dist", "name": "Build Output", "itemDetails": "${size}", "itemsSortBy": "size" },
    // Pin *.log first, then newest first inside each group, with custom text
    { "basePath": "${workspaceFolder}/logs", "name": "Logs", "itemDetails": "updated ${modified}", "itemsSortBy": "modified", "sortOrderPattern": ["*.log"] },
    // Age first, then size
    { "basePath": "${userHome}/Pictures", "name": "Pictures", "itemDetails": "${modified} - ${size}" },
    // Absolute dates and the file type
    { "basePath": "${userHome}/Documents", "name": "Documents", "itemDetails": "${ext} · ${size} · created ${createdDate}", "itemsSortBy": "type" },
    // null uses the global settings below
    { "basePath": "${userHome}/notes", "name": "Notes", "itemDetails": null, "itemsSortBy": null },
  ],
  "secondaryExplorer.itemDetails": "",
  "secondaryExplorer.itemsSortBy": "name",
}
```

### Quick Filter

- Added: **Quick Filter…** (view title `$(filter)` button or `Ctrl+Alt+F`) narrows the whole tree, including collapsed folders and smart folder results, to files matching a glob such as `*.md` or `*{test,spec}*`. A glob without `/` matches the file name; one with `/` matches the path.
- Added: The filter lives in memory only, never edits `settings.json`, is combined with each path's `include`, and never overrides `exclude`. The view shows `Filtered by "<glob>"` until you run **Clear Quick Filter** (title button).

### Auto-reveal

- Added: `secondaryExplorer.autoReveal` (`true`, `false` or `"focusNoScroll"`, default `false`) selects the active editor's file in the view while it is visible, without taking focus. Files outside every root and tagged path are ignored.

## [18.0.0] - 2026-12-13

- Added: `Change icon` for visible root files and folders. Choose a product icon, search and select an emoji, browse for a local SVG, or restore the default icon. Icons can also be set with the `icon` property in `secondaryExplorer.paths`.
- Improved: The icon picker highlights the current icon and emoji, and lets you return from emoji selection to the icon picker.
- Added: `Exclude Selected File(s) / Folder(s)` (`secondary-explorer.excludeSelected`) applies exclusions to all selected nested files and folders. Folder exclusions include descendants; root paths and tags are skipped.

## [17.0.0] - 2026-12-13

- Added: `Search Files` command (view title search icon, `Ctrl+P` when the Secondary Explorer is focused). Lists recently opened files first, then ranks matches with exact filename matches on top. Rows include Open to the Side, and recent rows can be removed from the recent list.
- Fixed: Deleting a mixed selection no longer deletes protected root paths or tags.
- Fixed: Create and rename now reject names that resolve outside the selected folder (for example `../x`).
- Fixed: The view refreshes when workspace folders are added or removed, so `${workspaceFolder}` paths stay correct.
- Fixed: Search no longer lowercases paths on case-sensitive file systems and no longer matches sibling folders sharing a name prefix.
- Fixed: Configuration listeners and the tree provider are now disposed with the extension.
- Updated: `engines.vscode` is `^1.109.0` to match the API typings and the secondary sidebar contribution.
- Updated: Corrected the `secondaryExplorer.paths` settings description, a typo in the `tags` description, and an invalid README example.

## [16.1.0] - 2026-03-08

- Added: Per-path `icon` support in `secondaryExplorer.paths`. You can now specify an `icon` for each configured path. The value may be an absolute path to an SVG/PNG file or a VS Code ThemeIcon name (for example, `folder`, `book`, `star`, or other product icons).
- Updated: Documentation updated to show how to add `icon` to path objects in the settings and examples.
- Added: `Add to Secondary Explorer` context menu now appears on Secondary Explorer items as well, making it easy to add nested folders or files directly from the Secondary Explorer view.

## [16.0.0] - 2026-03-08

- Added: **Undo** command (`Ctrl+Z`) to revert the last file operation (cut+paste move, copy+paste, rename, or drag-and-drop move). Only the most recent action is tracked — one level of undo.
- Added: Explorer welcome view now shows a distinct message when paths are configured but all are inaccessible or do not exist on disk, with **Open Settings** and **Add Folder to Explorer** buttons.
- Added: Respects native VS Code explorer settings — `explorer.fileNesting.enabled`, `explorer.fileNesting.patterns`, and `explorer.confirmDelete` are now honoured by the Secondary Explorer.
- Improved: More detailed logs in the `SecondaryExplorer` output channel for easier debugging.

## [15.2.3] - 2026-03-06

- Fixed: Open file on drag and drop no working issue fixed.

## [15.2.2] - 2026-03-06

- Improved the `** no tags **` tooltip. No it shows a link to change the `secondaryExplorer.showUntaggedAtRoot` setting.
- Prevented the root and tag element from cut, rename and delete operations.
- Added new Icon to root folder.

## [15.2.1] - 2026-03-06

- Fixed `normalizePath` function issue when using a regex.

## [15.2.0] - 2026-03-06

- Fixed - extension break on non exist path issue fixed
- Added - `secondaryExplorer.useAbsolutePath` settings. When adding items to the explorer, use the full absolute path instead of workspace-relative variables.

## [15.1.0] - 2026-03-05

- Added `secondaryExplorer.addFoldersOnly` setting. When enabled, adding a file to the Secondary Explorer will add its parent folder instead.
- Improved Tag to Tag drop and Root to Tag drop. Helps to re assign tags just by drag and drop

## [15.0.0] - 2026-03-05

- Added `secondaryExplorer.showUntaggedAtRoot` setting. If enabled, paths without tags will be shown at the root level instead of being grouped under 'no tags
- Build optimized

## [14.0.2] - 2026-03-02

- Fixed broken preview url in readme

## [14.0.1] - 2026-03-02

- Fixed - `Add to Secondary Explorer` not showing up file browser to pick the path.

## [14.0.0] - 2026-03-02

- Renamed `Edit Tags` to `Manage Path Tags...` in the tree view context menu.
- Added a edit icon for the Tags says `Assign Tag to Paths...` which helps us to add or remove tags to paths.
- Code refactored and organized.

## [13.0.0] - 2026-03-02

🎉 **We are excited to introduce Tagging!** 🏷️ You can now organize your workspace by adding custom tags to your `secondaryExplorer.paths` configuration for better visibility and grouping. ✨

Example Configuration:

```json
{
  "secondaryExplorer.groupByTags": true,
  "secondaryExplorer.paths": [
    {
      "basePath": "${workspaceFolders[1]}",
      "name": "Workspace Docs",
      "description": "Documents",
      "tooltip": "Shows only markdown and text files",
      "include": ["*.{md,markdown,txt}"],
      "tags": ["Documents", "Markdowns"]
    }
  ]
}
```

- **Added**: Tagging system for `secondaryExplorer.paths` to categorize and filter your folders.
- **Added**: `secondaryExplorer.groupByTags` setting to group root paths by their assigned tags.
- **Added**: `Toggle View Mode` context action to switch between Tree and List views per path.
- **Added**: `Toggle Empty Directories` context action to show/hide empty folders per path.
- **Added**: `Edit Tags` context action to manage path labels directly from the explorer.
- **Updated**: Root items are now protected from move, cut, and rename operations to preserve settings integrity.
- **Fixed**: Various issues related to context menu visibility and tree refresh synchronization.

## [12.0.0] - 2026-03-01

- Added - `workspaceFolders[index]` variable to target specific workspace folders via index. Example: `workspaceFolders[0]`, `workspaceFolders[1]`
- Removed - `secondary-explorer.pickPath` command (now handled internally by `secondary-explorer.addToSecondaryExplorer`).
- Updated - `Copy Path` and `Copy Relative Path` to respect VS Code path separator settings.
- Fixed - Index mapping issues when using the **Hide From Explorer** and **Remove From Explorer** commands.
- Fixed - Data sync issue to ensure hiding root items no longer creates "junk" data in settings.
- Enhanced - Settings experience now prompts once per session to choose between **User** or **Workspace** level saves.

## [11.0.0] - 2026-03-01

- Added `SecondaryExplorer` output channel to display all logs related to the Secondary Explorer.
- Added `Reveal in Explorer View` to the Secondary Explorer item context menu, allowing items to be revealed in the VS Code native explorer.
- Added `Reveal in Secondary Explorer View` to the editor title context and the VS Code native file explorer, enabling items to be revealed in the Secondary Explorer.
- Updated settings behavior: whenever extension settings are triggered through a context menu or command, the extension will update the setting at the **workspace level** if that setting already exists there. If not, it will update the setting at the **global level**.
- Added `description` and `tooltip` in the folder config. Helps to show detailed information about the configured folder. This description and tooltip will be shown only to the root directory or root file.
- Update - Now every file and folder will show its absolute path as a tooltip on hovering the item in a Secondary explorer.
- Improved watcher and refresh handling

## [10.1.1] - 2026-02-27

- Updated Docs and examples

## [10.1.0] - 2026-02-27

- Update `Open in New Window` command to open the `*.code-workspace` file if the selected folder is a workspace folder. This allows users to open the entire workspace in a new window instead of opening it as a regular folder or editable file. If the selected folder is not a workspace folder, it will continue to open as before. This enhancement provides a more intuitive experience when working with multi-root workspaces in the secondary explorer.

## [10.0.1] - 2026-02-27

- Fixed an issue with drag and drop where paths were not properly normalized, causing errors when moving files. Now all dragged paths are decoded and normalized to ensure correct handling across different platforms and path formats.

## [10.0.0] - 2026-02-27

- Support theme icons in secondary explorer. It will use the same icons as native explorer.
- Added `secondaryExplorer.viewAsList` settings. if true, it shows the explorer in list view mode.
- Added `Hide from Explorer` and `Move to Workspace Root` options in the context menu.
- Enabled drag and drop file moving from native explorer to secondary explorer. We cannot darg and drop files from secondary explorer to native explorer because of the API limitations. Use `Copy to Workspace Root` or `Move to Workspace Root` context menu options to move the file to workspace root and then you can move it to native explorer.
- Added `secondaryExplorer.paths.showEmptyDirectories` setting. Set to true to show empty directories in this group. Can be set to null to use global `#secondaryExplorer.showEmptyDirectories#` setting.
- Added `secondaryExplorer.paths.viewAsList` setting. Set to true to show this group in list view mode. Can be set to null to use global `#secondaryExplorer.viewAsList#` setting.
- Added `secondaryExplorer.paths.sortOrderPattern` setting. Helps to sort folder items by pattern. Can be set to null to use global `#secondaryExplorer.itemsSortOrderPattern#` setting.
- Example Configuration:

  ```jsonc
  "secondaryExplorer.paths": [
    {
      "basePath": "./src",
      "name": "Source Code",
      "include": [ "**/*.ts", "**/*.js" ],
      "exclude": [ "**/node_modules/**", "**/dist/**" ],
      "hidden": false,
      "showEmptyDirectories": true,
      "viewAsList": false,
      "sortOrderPattern": [ "*.ts", "*.js", "*.md" ]
    },
    {
      "basePath": "./docs",
      "name": "Documentation",
      "include": [ "**/*.md", "**/*.txt" ],
      "exclude": [ "**/node_modules/**", "**/dist/**" ],
      "hidden": false,
      "showEmptyDirectories": false,
      "viewAsList": true,
      "sortOrderPattern": [ "*.md", "*.txt" ]
    }
  ],
  "secondaryExplorer.itemsSortOrderPattern": [
    "*.instructions.md",
    "*.prompt.md",
    "*.agent.md",
    "*.chatmode.md",
    "SKILL.md"
  ],
  "secondaryExplorer.rootPathSortOrder": "default",
  "secondaryExplorer.showEmptyDirectories": false,
  "secondaryExplorer.viewAsList": false,
  "secondaryExplorer.deleteBehavior": "recycleBin"
  ```

## [9.0.2] - 2026-02-26

- Fixed drag and drop its own folder or subfolder will not throw error anymore

## [9.0.1] - 2026-02-25

- Fixed Drag and drop to same folder shows progress. Now we wont show progress for drag and drop on same folder
- Fixed cache issue
- Added `hidden` prop to the `secondaryExplorer.paths` configuration. If true it hides the folder from tree.
- Added - `secondaryExplorer.showEmptyDirectories`. If `true` it shows the empty directories. Defaults to `false`

## [9.0.0] - 2026-02-25

- Added drag and drop feature. Now we can move files within folder and also able to move within editor to open the file
- Added cache handling for more performance

## [8.0.0] - 2026-02-23

- Added `secondaryExplorer.rootPathSortOrder`. Helps to sort root tree item by
- `Default` - sorted by `secondaryExplorer.paths` order
- `Files` - Files are shown before folders, all sorted alphabetically
- `filesFirst` - Folders are shown before files, all sorted alphabetically
- `mixed` - Mixed sorting order (folders and files mixed based on name, sorted alphabetically)
- Added `secondaryExplorer.itemsSortOrderPattern`. Helps to sort folder items by pattern
- Defaults to `[ "*.instructions.md", "*.prompt.md", "*.agent.md", "*.chatmode.md" ]`
- Improved view title menus
- Changed Secondary Explorer view icon

## [7.0.0] - 2026-02-22

- Automatically refresh the secondary explorer tree when there is any modification in the path
- Allowed relative paths. The paths will be relative t the first workspace folder
- Added more variables. `${workspaceFolder}`, `${workspaceFolder: Folder Name}/notes`, `${workspaceFolderName}`, `${workspaceFolderBasename}`, `${userHome: Folder Name}/paths`
- persist clipboard path even after paste
- Fixed: Missing basePath defaults to workspace folder

## [6.0.0] - 2026-02-22

- Moved the `Add to Secondary Explorer` and `Add Folder to Workspace...` context menu to last in navigation group

## [6.0.0] - 2026-02-22

- Added `secondaryExplorer.deleteBehavior` command that decides how the delete works.
- `alwaysAsk` - Always ask before deleting (show confirmation dialog).
- `recycleBin` - Move to recycle bin without asking. (Default)
- `permanent` - Permanently delete without asking.
- Added `Copy to Workspace Root` in secondary explorer context that helps us to copy the selected item into workspace root folder
- Removed `New File/Folder` from secondary explorer context
- Added `New File...` and `New Folder...` to secondary explorer context
- Added `Add Folder to Workspace...` command helps to add the selected folder to the current workspace.

## [5.0.3] - 2025-09-02

- Fixed issues with "Open File" as preview.
- Fixed issues with opening multiple files.
- Fixed issues with include and exclude patterns that returns a empty folder.
- Added `secondary-explorer.openToTheSide` command that helps to open the file in side.

## [5.0.2] - 2025-09-01

- Fixed issues with "Copy Relative Path" command
- Fixed bug when opening multiple selected files in the explorer
- Improved accessibility in explorer actions and menus
- Refined context menu logic for better keyboard and screen reader support
- Minor documentation and metadata updates

## [5.0.1] - 2025-08-31

- Improved clipboard logic for cut/copy/paste actions and context key updates
- Fixed error handling for file/folder creation, renaming, and deletion
- Enhanced keyboard navigation and focus management for explorer actions
- Improved progress bar logic for bulk operations (delete/paste)
- Reduced unnecessary refreshes for better performance
- Updated command registration for accessibility and reliability

## [5.0.0] - 2025-08-30

- New: List view mode with quick toggle between Tree and List (commands: View as List / View as Tree)
- New: Path groups support include/exclude glob patterns for filtering files shown in the explorer
- New: Variable interpolation in configuration (${workspaceFolder}, ${userHome}) for flexible path definitions
- Improvement: Robust path normalization and validation; only existing absolute paths are rendered
- Improvement: Dynamic view title when a single root is configured (uses configured name or folder name)
- New: "Add to Secondary Explorer" command in default explorer/editor to quickly add paths
- Internal: Settings refactor, fast-glob based list mode, and refined context keys/menus for view mode

## [4.0.0] - 2025-08-27

- Major refactor and feature update
- Changed configuration property to `secondaryExplorer.paths` (replaces `secondaryExplorer.folders`)
- Added new commands: Cut, Copy, Paste, Reveal in File Explorer, Copy Path, Copy Relative Path, Remove From Explorer, Open in Integrated Terminal, Add to Secondary Explorer
- Improved context key logic for menu and keybinding visibility
- Updated view/item/title context menus for all commands
- Improved keyboard shortcuts and accessibility for explorer actions
- Updated icon and view configuration in package.json
- Updated README.md and documentation for new configuration and features
- Various bug fixes and internal improvements

## [3.0.0] - 2025-08-26

- Added configuration option: `secondaryExplorer.showSingleRootFolder` to control root node display when only one folder is configured
- Refactored codebase: moved explorer item logic to `src/models/FSItem.ts`, provider logic to `src/providers/SecondaryExplorerProvider.ts`, and utility functions to `src/utils/`
- Improved accessibility and keyboard navigation in explorer view and context menus
- Added new command: Remove Folder (removes root folder from configuration)
- Improved context menu and keybinding logic for all commands
- Integrated Prettier and ESLint (Flat Config) for consistent formatting and linting
- Added `.prettierrc`, updated `eslint.config.mjs`, and new scripts for formatting/linting
- Updated build and test scripts for better developer experience

## [2.0.0] - 2025-08-25

- Added cut, copy, paste commands for files and folders (context menu & keyboard shortcuts)
- Added reveal in File Explorer, copy path, and copy relative path commands
- Added open folder in new window command
- Improved rename: open editors update to new folder path after rename
- Improved open file behavior and selection handling
- Updated context menus and keybindings for new commands

## [1.0.0] - 2025-08-24

- Initial release
- Added secondary file explorer with CRUD actions (create, view, rename, delete)

```

```
