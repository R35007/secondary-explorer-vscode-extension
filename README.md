## <img src="images/logo.png" alt="Secondary Explorer Logo" width="32" /> Secondary Explorer

A second file explorer for VS Code. Keep notes, reference material, assets, generated output and external repositories close at hand, without cluttering the default Explorer.

[![Buy Me a Coffee](https://r35007.github.io/Siva_Profile/images//buymeacoffee.png)](https://buymeacoffee.com/r35007)

## Preview

<img src="https://raw.githubusercontent.com/R35007/Assets/refs/heads/main/Secondary_Explorer/preview_v14.jpg" width="1000" alt="Secondary Explorer preview">

## Features

- 📁 **Dedicated view**: Browse any folder or file outside your workspace.
- 🏷️ **Tags and grouping**: Organize roots with tags, custom names, descriptions, tooltips and icons.
- 🧲 **Filters**: Show only the files you need with `include` and `exclude` globs.
- ▶️ **Action items**: Configurable play icons that run a terminal command, such as a Jest test, on matching files or folders.
- 🔮 **Smart folders**: Roots defined by a query, such as recent files, Git changes, text matches or top contributors.
- 💾 **Saved workspaces**: Save and switch between named sets of paths, tags and view settings.
- 🌿 **Git aware**: Switch worktrees or repositories, and dim files ignored by Git.
- 🗄️ **File operations**: Create, rename, bulk rename, delete, cut, copy, paste, drag and drop, undo and redo.
- 🔎 **Search and quick filter**: Find files across all roots or filter the tree by a glob.
- 🧩 **Native integration**: Respects file nesting, delete confirmation and path separator preferences.

## Getting Started

1. Install **Secondary Explorer** from the Extensions view.
2. Open the **Secondary Explorer** view from the activity bar.
3. Add a path in any of these ways:
   - Use **Add Folder to Secondary Explorer...** in the view title.
   - Right-click a file or folder in the native Explorer and choose **Add to Secondary Explorer**.
   - Use **Add to Secondary Explorer** from the editor title.

To tag files without adding them as roots, right-click them in the native Explorer and choose **Manage Tags...**. Tags are saved in `secondaryExplorer.tags`.

## Configuration

All settings use the `secondaryExplorer.*` namespace.

### Settings example

```jsonc
{
  "secondaryExplorer.paths": [
    // Simple paths (a string is a folder or file path; variables are supported)
    "${workspaceFolder}",
    "${workspaceFolders[0]:Docs}/docs",
    "${userHome}/notes",
    "C:/path/to/folder",

    // Display: name, description, tooltip and icon (product icon name, emoji ID or absolute SVG/PNG path)
    {
      "basePath": "${workspaceFolder}",
      "name": "Project Docs",
      "description": "Documentation and guides",
      "tooltip": "All project documentation",
      "icon": "book",
      // Filters: include picks what to show, exclude then removes matches
      "include": ["**/*.{md,markdown,txt}"],
      "exclude": ["node_modules", "dist"],
    },

    // View options per root: list or tree, sorting, details and labels
    {
      "basePath": "${userHome}/Downloads",
      "name": "Downloads",
      "viewAsList": true, // flat list instead of a tree
      "showEmptyDirectories": false, // per-root override
      "itemsSortBy": "modified", // name | modified | size | type
      "sortOrderPattern": ["*.pdf", "*.zip"], // these patterns are listed first
      "itemDetails": "${size} · ${modified}", // text shown next to each item
      "fileDisplayName": "${dirname}_${name}${dotExt}", // label only; files are never renamed
      "folderDisplayName": "${folderIndex + 1}. ${name}",
      "hidden": false, // true hides the root without removing it
    },

    // Action items: a play icon that runs a command (one object or an array)
    {
      "basePath": "${userHome}/Workspace/my-app",
      "include": ["libs/core/src/lib/components/**/*.test.{ts,tsx}"],
      "actionItem": {
        "name": "Run Jest test",
        "command": "npx jest",
        "args": ["--config", "libs/core/jest.config.ts", "--runTestsByPath", "${filePath}"],
        "target": "file", // file | folder | both
        "include": ["*.test.ts", "*.test.tsx"], // items that get the icon
        "exclude": ["**/node_modules/**"],
        "cwd": "${rootPath}",
        "env": { "NODE_ENV": "test" },
        "envFile": [".env"],
        "terminal": "reuse", // new | reuse
        "terminalName": "Jest",
        "focus": true,
      },
    },

    // Smart folders: files that match a query instead of folder contents
    {
      "basePath": "${workspaceFolder}",
      "name": "Today's Work",
      "icon": "history",
      // kind: recentlyModified | recentlyCreated | recentlyOpened | olderThan | largerThan | contains |
      //       gitUnStagedChanges | gitStagedChanges | gitConflicts | missingCompanion | topContributors
      "smart": { "kind": "recentlyModified", "since": "24h", "limit": 50 },
    },
    {
      "basePath": "${workspaceFolder}",
      "name": "TODOs",
      "smart": { "kind": "contains", "pattern": "TODO|FIXME", "isRegex": true, "caseSensitive": false },
    },
    { "name": "Clipboard History", "smart": { "kind": "clipboardHistory", "limit": 100 } },
    {
      "basePath": "${userHome}/workspaces/repo1",
      "smart": { "kind": "gitRepos", "gitBaseFolders": "${userHome}/workspaces", "maxDepth": 5 },
    },
  ],

  // Tags: tag name -> paths (files or folders)
  "secondaryExplorer.tags": {
    "📚 Reference": ["${userHome}/notes", "${workspaceFolder}/docs"],
    "⭐ Favorite": ["${workspaceFolder}/package.json"],
  },

  // Tree and grouping
  "secondaryExplorer.groupByTags": true, // group roots into tag folders
  "secondaryExplorer.showUntaggedAtRoot": false, // keep untagged roots at the top level
  "secondaryExplorer.viewAsList": false, // flat list instead of a tree
  "secondaryExplorer.showEmptyDirectories": false,
  "secondaryExplorer.showInvalidPaths": true, // list missing paths as invalid
  "secondaryExplorer.autoReveal": false, // select the active editor's file in the view

  // Adding paths and saving
  "secondaryExplorer.useAbsolutePath": false, // absolute paths instead of workspace variables
  "secondaryExplorer.addFoldersOnly": false, // adding a file adds its parent folder
  "secondaryExplorer.saveTarget": "once", // always | once | global | workspace

  // Sorting
  "secondaryExplorer.rootPathSortOrder": "foldersFirst", // default | filesFirst | foldersFirst | mixed
  "secondaryExplorer.itemsSortOrderPattern": ["*.instructions.md", "*.prompt.md", "*.md"],
  "secondaryExplorer.itemsSortBy": "name", // name | modified | size | type

  // Item details and previews
  "secondaryExplorer.itemDetails": "${size} - ${modified}",
  "secondaryExplorer.itemDetailsVisibility": "hide", // auto | show | hide
  "secondaryExplorer.hoverPreview": "off", // off | images | all

  // File operations
  "secondaryExplorer.deleteBehavior": "recycleBin", // alwaysAsk | recycleBin | permanent
  "secondaryExplorer.undoHistoryDepth": 20, // 1-100
  "secondaryExplorer.bulkRename.requireExtensionInPattern": false,
}
```

### Path variables

| Variable                     | Value                                        |
| ---------------------------- | -------------------------------------------- |
| `${workspaceFolder}`         | First workspace folder                       |
| `${workspaceFolders[1]}`     | Workspace folder by index                    |
| `${workspaceFolder:Docs}`    | Workspace folder with a custom display label |
| `${workspaceFolderName}`     | Workspace folder name                        |
| `${workspaceFolderBasename}` | Workspace folder base name                   |
| `${userHome}`                | User home directory                          |

On macOS, use `${userHome}` instead of `~`.

### Main settings

| Setting                                                  | Description                                                                             |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `secondaryExplorer.paths`                                | Roots shown in the view. Each item is a string path or an object.                       |
| `secondaryExplorer.tags`                                 | Maps each tag name to its paths (files or folders).                                     |
| `secondaryExplorer.groupByTags`                          | Groups items into tag folders.                                                          |
| `secondaryExplorer.showUntaggedAtRoot`                   | Keeps untagged paths at the root instead of a no-tags group.                            |
| `secondaryExplorer.viewAsList`                           | Shows a flat list instead of a tree.                                                    |
| `secondaryExplorer.showEmptyDirectories`                 | Shows or hides empty directories.                                                       |
| `secondaryExplorer.showInvalidPaths`                     | Lists missing paths as invalid (default `true`). `false` ignores them.                  |
| `secondaryExplorer.useAbsolutePath`                      | Adds absolute paths instead of workspace-relative variables.                            |
| `secondaryExplorer.addFoldersOnly`                       | Adding a file stores its parent folder instead.                                         |
| `secondaryExplorer.autoReveal`                           | Selects the active editor's file in the view (default `false`).                         |
| `secondaryExplorer.saveTarget`                           | Where changes are saved: `always` ask, ask `once` per session, `global` or `workspace`. |
| `secondaryExplorer.deleteBehavior`                       | `alwaysAsk`, `recycleBin` or `permanent`.                                               |
| `secondaryExplorer.rootPathSortOrder`                    | Root order: `default`, `filesFirst`, `foldersFirst` or `mixed`.                         |
| `secondaryExplorer.itemsSortOrderPattern`                | Global pattern-based item order.                                                        |
| `secondaryExplorer.itemsSortBy`                          | `name`, `modified` (newest first), `size` (largest first) or `type`.                    |
| `secondaryExplorer.itemDetails`                          | Details template. Default `${size} - ${modified}`.                                      |
| `secondaryExplorer.itemDetailsVisibility`                | `auto`, `show` or `hide` (default).                                                     |
| `secondaryExplorer.hoverPreview`                         | Rich tooltips: `off` (default), `images` or `all`.                                      |
| `secondaryExplorer.undoHistoryDepth`                     | Operations undo remembers (1-100, default 20).                                          |
| `secondaryExplorer.bulkRename.requireExtensionInPattern` | `true` lets the pattern decide the extension. Default `false`.                          |

### Path object properties

| Property               | Description                                                    |
| ---------------------- | -------------------------------------------------------------- |
| `basePath`             | Source path of the root                                        |
| `name`                 | Display name                                                   |
| `description`          | Description shown next to the name                             |
| `tooltip`              | Custom tooltip                                                 |
| `icon`                 | Product icon, emoji ID, or absolute SVG/PNG path               |
| `include` / `exclude`  | Glob filters (see [Include and exclude](#include-and-exclude)) |
| `hidden`               | Hides the root                                                 |
| `showEmptyDirectories` | Per-root override                                              |
| `viewAsList`           | Per-root override                                              |
| `sortOrderPattern`     | Per-root item order                                            |
| `itemDetails`          | Per-root details template                                      |
| `itemsSortBy`          | Per-root sort                                                  |
| `fileDisplayName`      | Label pattern for nested files                                 |
| `folderDisplayName`    | Label pattern for nested folders                               |
| `actionItem`           | Command to run from a play icon on matching items              |
| `smart`                | Query that makes the root a smart folder                       |
| `id`                   | Stable id of a smart folder, used to keep its tags             |

## Filtering

### Include and exclude

- `include` picks what to show. Empty or unset means everything.
- `exclude` then removes matches. It always wins over `include`.
- Patterns are relative to the root.
- A pattern without `/` matches at any depth, so `*.md` and `node_modules` work everywhere.
- A plain name such as `skills` matches only the folder directly under the root. Use `**/skills` for any depth.
- A matching folder keeps its contents, and its parent folders stay visible.
- The same rules apply to tree and list views, search, hover summaries and smart folders.

### Filtered folders

- Click the filter icon (**Edit Filters**) on a root.
- Type a glob and press `Enter` to add it to the include list. Uncheck a glob to drop it.
- Press `Enter` on an empty box to continue to the exclude list.
- Filtered folders show their own filter icon, and the tooltip lists the patterns.

### Quick filter

- Run **Quick Filter…** from the view `...` menu, or press `Ctrl+Alt+F`.
- Enter a glob such as `*.md` or `*{test,spec}*`.
- The tree shows only matching files and their folders.
- The filter is temporary and is not saved. Use **Clear Quick Filter** to remove it.

### Exclude from explorer

Right-click nested files or folders and choose **Exclude From Explorer**. The path is added to that root's `exclude` list. Root items are not eligible.

## Smart Folders

Add a `smart` property to a path to show files that match a query instead of folder contents. Use **Add Smart Folder...** in the view `...` menu to create one through prompts.

- `basePath` is the folder searched. `include` and `exclude` filter the results.
- The match count is shown next to the name.
- Use **Edit Smart Folder Options** to change options, and **Refresh Smart Folder** to re-run a query.
- They refresh automatically when files, Git state or recently opened files change.
- They can be tagged, hidden, removed and given another icon like any root.

| `kind`               | Shows                                   | Main options                                              |
| -------------------- | --------------------------------------- | --------------------------------------------------------- |
| `recentlyModified`   | Files modified in a time window         | `since` (`24h`, `7d`), `limit` (50)                       |
| `recentlyCreated`    | Files created in a time window          | `since`, `limit`, `useGitHistory`                         |
| `recentlyOpened`     | Files opened through Secondary Explorer | `limit` (50)                                              |
| `olderThan`          | Files not modified for a number of days | `days`, `limit` (200)                                     |
| `largerThan`         | Largest files above a size              | `size` (`500KB`, `10MB`), `limit` (200)                   |
| `contains`           | Text files whose content matches        | `pattern`, `isRegex`, `caseSensitive`, `limit`            |
| `gitUnStagedChanges` | Working-tree and untracked files        | none                                                      |
| `gitStagedChanges`   | Files staged in the Git index           | none                                                      |
| `gitConflicts`       | Files with unresolved merge conflicts   | none                                                      |
| `missingCompanion`   | Source files without a companion file   | `source`, `companion`, `limit`                            |
| `topContributors`    | Contributors with the most commits      | `level`, `timeline`, `messagePattern`, `merges`, `branch` |
| `clipboardHistory`   | Text you copied (see below)             | `limit` (50)                                              |
| `gitRepos`           | Switchable Git repositories (see below) | `gitBaseFolders`, `maxDepth`                              |

```jsonc
{ "basePath": "${workspaceFolder}", "name": "TODOs", "icon": "checklist", "smart": { "kind": "contains", "pattern": "TODO|FIXME" } }
{
  "basePath": "${workspaceFolder}/src",
  "name": "Source Without Tests",
  "smart": { "kind": "missingCompanion", "source": "**/*.{ts,tsx}", "companion": "{name}.test.{ext}" },
  "exclude": ["node_modules", "**/*.d.ts"]
}
```

### Good to know

- Invalid option values are reported in the output channel and shown as the folder's only child.
- Git kinds need the built-in Git extension and an open repository.
- `recentlyModified`, `recentlyCreated` and `olderThan` depend on the current time. Refresh to re-evaluate them.
- `recentlyCreated` falls back to an approximate time when the platform has no creation time.
- `respectGitignore` (on `recentlyCreated`, `olderThan` and `missingCompanion`) skips files ignored by `.gitignore`.
- `missingCompanion` checks the same folder. `{name}` is the file name without its last extension and `{ext}` is that extension.

### Clipboard history

A `clipboardHistory` smart folder lists the text you copied, newest first. It needs no `basePath`.

- Click an item to paste it at the cursor of the editor. Every selection is replaced. With no editable editor, the text is copied to the clipboard instead.
- Use the copy icon to copy an item again and the trash icon to delete it. The icon in the folder row clears the whole history. The pause icon stops and resumes capturing.
- Text is read from the clipboard about once a second while the window is focused, so very quick copies in a row can be missed. Empty text and text over 100,000 characters are skipped.
- Capture only runs while a clipboard history folder is configured. The history is shared by all windows and workspaces, and `limit` (the largest one when there are several folders) is how many items are kept.
- **Privacy:** copied text, including anything sensitive such as passwords or tokens, is stored unencrypted in the extension's storage. Pause capturing before copying secrets, or delete the item afterwards.

```jsonc
{ "name": "Clipboard History", "smart": { "kind": "clipboardHistory", "limit": 100 } }
```

### Top contributors

- `basePath` must be inside a Git repository. It refreshes only manually or when options change.
- Expand a contributor to see commits, and a commit to see changed files. Click a file to open it as it was in that commit.
- Right-click for **Copy Email**, **Copy Commit Hash** and **Exclude Contributor**.
- `timeline`: `allTime` (default), `thisWeek`, `lastWeek`, `thisMonth`, `lastMonth`, `thisQuarter`, `lastQuarter`, `thisYear`, `lastYear`, plus quarter forms like `thisYearQ1`.
- `messagePattern`: case-insensitive glob on the commit subject, such as `fix*` or `*login*`.
- `merges`: `exclude` (default), `include` or `only`. `branch`: `HEAD` (default), `--all` or a branch name.
- `includeContributors` / `excludeContributors`: emails or names, with `*` and `?` wildcards. Exclude wins.
- Names and emails follow `.mailmap`. At most the latest 200,000 commits are scanned.

## Git Folders

### Worktrees

- A Git repository root shows the **Switch Worktree** icon and its current branch.
- Choosing a worktree rewrites the root's `basePath`.
- The list also lets you add a worktree, prune stale ones, or delete one (the branch is kept).
- Tags are stored per path, so they do not follow the folder to another worktree.

### Git repos

Choose **Git Repos** in **Add Smart Folder...** and browse to a folder that holds many repositories. It is scanned 5 levels deep by default.

```jsonc
{
  "basePath": "${userHome}/workspaces/repo1",
  "smart": { "kind": "gitRepos", "gitBaseFolders": "${userHome}/workspaces", "maxDepth": 5 }
}
```

- Use the **Switch Git Repository** icon to pick a repository. The list has a refresh button to rescan.
- Linked worktrees are skipped, but their main repository is listed.

### Git ignored files

Inside a Git repository root, ignored files and folders are dimmed but stay visible. Roots you add directly are never dimmed. Git must be on the system path.

## File and Folder Operations

- Create files and folders, and open them normally or to the side.
- Rename, delete, cut, copy, paste, drag and drop, and undo.
- Open the integrated terminal at a location, or a folder in a new window.
- Open a `.code-workspace` file or folder in a new or the current window.
- Reveal items in the OS file explorer, the native Explorer or Secondary Explorer.
- Copy absolute or relative paths.
- Add folders to the workspace, or copy or move items to the workspace root.
- Show **Properties** when the [Properties](https://marketplace.visualstudio.com/items?itemName=Thinker.properties) extension is installed.

### Bulk rename

Select several files, or several folders, then press `F2` or choose **Rename...**. The box previews the first new name. Press `Enter` to apply. Undo reverts the whole batch.

| Placeholder                 | Meaning                                       |
| --------------------------- | --------------------------------------------- |
| `${name}`                   | Original name without extension               |
| `${index}`                  | Position in the selection, from `0`           |
| `${index+N}` / `${index-N}` | Position shifted by a whole number `N`        |
| `${ext}`                    | Extension without the dot (empty for folders) |

Default pattern: `${name}_${index}.${ext}`. Examples for `car.jpg`, `bike.png`, `truck.jpg`:

| Pattern               | Result                                      |
| --------------------- | ------------------------------------------- |
| `img`                 | `img_0.jpg`, `img_1.png`, `img_2.jpg`       |
| `${name}-${index+10}` | `car-10.jpg`, `bike-11.png`, `truck-12.jpg` |
| `${index}.${ext}`     | `0.jpg`, `1.png`, `2.jpg`                   |

- Select only files or only folders. Roots, tags and nested selections are not supported.
- A pattern without `${index}` or `${name}` gets `_${index}` added to keep names unique.
- The original extension is kept unless `bulkRename.requireExtensionInPattern` is `true`.
- Invalid, repeated or existing names are reported before anything is renamed.

### Undo, redo and history

- `Ctrl+Z` undoes and `Ctrl+Shift+Z` / `Ctrl+Y` redoes create, rename, bulk rename, move, copy, drag and drop, and copy/move to workspace root.
- **Show Operation History...** lists recent operations. Pick one to undo or redo up to that point.
- Deletes go to the trash and are not part of the history.
- Undoing a create or copy follows `deleteBehavior`.
- Operations that can no longer be reversed are reported and kept on the stack.

### Search files

- Run **Search Files** from the view `...` menu or press `Ctrl+P` in the view.
- With no input, it lists recently opened files, most recent first.
- Typing searches all configured paths, and respects `include` and `exclude`.
- Rows have **Open to the Side**. Recent rows also have **Remove**.

## Keyboard Shortcuts

These work when the Secondary Explorer view is focused.

| Shortcut                  | Action                         |
| ------------------------- | ------------------------------ |
| `Ctrl+N`                  | New file                       |
| `Ctrl+X` / `Ctrl+C`       | Cut / copy                     |
| `Ctrl+V`                  | Paste into the selected target |
| `Ctrl+Alt+C`              | Copy absolute path             |
| `F2`                      | Rename                         |
| `Delete`                  | Delete                         |
| `Ctrl+Z`                  | Undo                           |
| `Ctrl+Shift+Z` / `Ctrl+Y` | Redo                           |
| `Ctrl+P`                  | Search files                   |
| `Ctrl+Alt+F`              | Quick filter                   |

## Display Options

### Root icons

- Right-click a root and choose **Change icon**.
- Pick a product icon, an emoji, a local SVG, or restore the default.
- The choice is saved in the root's `icon` property.

### Item details

`itemDetails` is a template for the text shown after each name. A root's value wins over the global setting. For a root, `null` inherits the global value and `""` shows nothing.

| Variable                                     | Example                 |
| -------------------------------------------- | ----------------------- |
| `${size}` / `${bytes}`                       | `12.4 KB` / `12,698`    |
| `${modified}` / `${created}`                 | `2h ago` / `3d ago`     |
| `${modifiedDate}` / `${createdDate}`         | `Jan 15, 2025`          |
| `${modifiedTime}` / `${createdTime}`         | `2:30 PM`               |
| `${modifiedDateTime}` / `${createdDateTime}` | `Jan 15, 2025, 2:30 PM` |
| `${type}`                                    | `file` or `folder`      |
| `${ext}`                                     | `ts`                    |

- Mix variables with any text, such as `Updated ${modified}`.
- Variables with no value (like `${size}` on a folder) are left out.
- The view title menu shows or hides global details without changing the template.
- Set `itemDetailsVisibility` to `auto` to show details only when the template is not empty.

### Sorting

- `name` (default) lists folders first. `modified`, `size` and `type` group by `rootPathSortOrder`.
- A matching `sortOrderPattern` keeps its group first. `itemsSortBy` orders items inside each group.
- Ties fall back to the name.

### Display names

`fileDisplayName` and `folderDisplayName` change only the labels inside a root. Nothing is renamed on disk.

```jsonc
{
  "basePath": "${userHome}/.copilot/skills",
  "name": "Skills",
  "include": ["SKILL.md"],
  "fileDisplayName": "${dirname}_${name}${dotExt}" // skills/review/SKILL.md → "review_SKILL.md"
}
```

| Variable         | Meaning                                       |
| ---------------- | --------------------------------------------- |
| `${dirname}`     | Parent folder name                            |
| `${name}`        | Name without extension                        |
| `${ext}`         | Extension without the dot                     |
| `${dotExt}`      | Extension with the dot                        |
| `${fileIndex}`   | Position among sibling files, from 0          |
| `${folderIndex}` | Position among sibling folders, from 0        |
| `${depth}`       | Folders between the root and the item, from 0 |

- Each `${...}` can hold a JavaScript expression, such as `${dirname.toUpperCase()}`.
- A failing or empty pattern logs a warning and the real name is shown.
- Sorting and renaming use the real name. Search and quick filter match both names.

### Run actions

`actionItem` adds a play icon to matching items. Clicking it runs a command in the integrated terminal. Give one object or an array. With several actions, the icon asks which one to run. Smart folders and tag rows do not get the icon.

```jsonc
"actionItem": {
  "name": "Run with Node",
  "command": "node ${fileName}",
  "target": "file",              // file (default), folder or both
  "include": ["**/*.js"],
  "exclude": ["**/node_modules/**"],
  "cwd": "${workspaceFolder}",    // default: ${folderPath}
  "args": ["--inspect"],
  "env": { "NODE_ENV": "dev" },
  "envFile": [".env"],
  "terminal": "new",             // new (default) or reuse
  "terminalName": "Node",
  "focus": true
}
```

Example: a play icon on Jest test files only, running the clicked file.

```jsonc
"actionItem": {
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

- Right-click a root and choose **Configure Action Item...** to set an action without editing JSON. It asks for the name, command, arguments, target, include, exclude and working directory in turn. A new action starts with the Jest example above as its values, so edit them as you go. On a root that already has actions you can edit one or add another.
- Variables: `${filePath}`, `${fileName}`, `${fileBaseName}`, `${fileExt}`, `${fileRelativePath}`, `${fileWorkspaceRelativePath}`, `${folderPath}`, `${folderName}`, `${folderRelativePath}`, `${folderWorkspaceRelativePath}`, `${rootPath}`, `${rootName}`, `${workspaceFolder}`, `${workspaceFolderName}`, `${workspaceFolderBasename}`, `${userHome}`, `${pathSeparator}` and `${env:NAME}`.
- `file...` variables are empty for folders, and the action then shows an error.
- Values are quoted for the terminal shell automatically, so do not add quotes around a variable.
- `include` and `exclude` are relative to the path. The root folder itself is decided by `target`.
- A relative `cwd` or `envFile` resolves against `${workspaceFolder}`.
- Actions run with the permissions of your terminal. Only add commands you trust, especially in workspace settings.

### Quick view actions

The view title gives quick access to:

- Create file or folder, refresh, and add a file or folder
- Group by tags and switch between list and tree
- Show or hide empty directories, item details and hover previews
- Open settings

## Saved Workspaces

The **Saved Workspaces** view stores named snapshots of your paths, tags and view settings.

- Click `+` (or **Save Workspace As…**) to save the current setup under a unique name.
- Use the folder-opened icon or **Load Saved Workspace…** to load one. A check icon marks the active one.
- The active workspace stays in sync as you change paths, tags and view settings.
- Loading asks whether to save or discard unsaved changes. It replaces current tags.
- Right-click a workspace to rename or delete it. Delete asks for no confirmation and never touches files on disk.
- Click a path to open only that path in Secondary Explorer. Paths also offer **Open in New Window**, **Rename**, **Edit Path** and **Remove**.
- **Remove** edits only the saved entry, never the folder.
- Use **Open in Current Window** or the inline icon to open a workspace in VS Code.
  - Imported entries open their original `.code-workspace` file.
  - Custom entries open their local folders. Files, missing paths, smart folders and `${workspaceFolder}` paths are skipped and logged.

### Workspaces file

- Use the pencil icon (**Edit Workspace File**) to edit `workspaces.json` directly.
- It lives in the extension's global storage (`SecondaryExplorer/workspaces.json`) and is local to the machine.
- When you save the file, the active entry is applied to your settings. Invalid JSON shows an error and leaves settings alone.

### Importing

- **Import Workspace Files…** picks `.code-workspace` files. Importing again updates paths but keeps your name, tags and settings.
- **Import Workspace Files & Folders** (view `...` menu) adds a saved workspace's folders to `secondaryExplorer.paths`. Existing and missing folders are skipped.

## Invalid Paths

- With `showInvalidPaths` on (default), a missing root stays visible with a warning icon.
- Use **Update Path...** to fix it, or remove or hide the entry.
- Hidden roots (`"hidden": true`) are never listed.

## Notes and Limitations

- Moving items from the native Explorer into Secondary Explorer is supported.
- Moving items back to the native Explorer is not supported, due to VS Code API limits.
- Cut, copy and paste between the two explorers are not supported.
- Use **Copy to Workspace Root** or **Move to Workspace Root** to bring content into the workspace.

## Troubleshooting

Operations are logged to the `SecondaryExplorer` output channel. If a path is missing, a command misbehaves or a setting resolves incorrectly, check that channel first.

---

<div align="center">

**Happy Coding! 🚀**

Made with ❤️ by [Sivaraman](https://github.com/R35007)

</div>
