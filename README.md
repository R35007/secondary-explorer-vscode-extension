## <img src="images/logo.png" alt="Secondary Explorer Logo" width="32" /> Secondary Explorer

Secondary Explorer adds a dedicated file browser to VS Code for folders and files that sit outside your main workspace flow. It gives you a clean second explorer for reference material, notes, assets, generated output, external repositories, and other paths you want nearby without cluttering the default Explorer.

[![Buy Me a Coffee](https://r35007.github.io/Siva_Profile/images//buymeacoffee.png)](https://buymeacoffee.com/r35007)

## Preview

<img src="https://raw.githubusercontent.com/R35007/Assets/refs/heads/main/Secondary_Explorer/preview_v14.jpg" width="1000" alt="Secondary Explorer preview">

## Features

- 📁 **Secondary Explorer View**: Manage folders and files in a dedicated sidebar outside the default Explorer.
- 🏷️ **Tagging, Grouping, and Custom Display**: Organize roots with tags, custom names, descriptions, tooltips, and icons.
- 🔮 **Smart Folders**: Roots defined by a query: recently modified or opened files, Git changes, files containing text, large files, or the top contributors of a Git repository.
- 🧲 **Filtered Folders**: Click the filter icon on any folder and pick include patterns (such as `*.md` and `*.test.tsx`) and exclude patterns to show only the matching files.
- 💾 **Saved Workspaces**: Save paths, tags and view settings under a name and switch between them from a view below the explorer.
- 🔀 **Flexible Views and Filtering**: Switch between tree and list modes, apply include and exclude patterns, and control empty-directory visibility.
- 🗄️ **File and Folder Operations**: Create, open, rename, delete, cut, copy, paste, drag and drop, and undo supported actions.
- 🗂️ **Workspace and Path Utilities**: Copy absolute or relative paths, reveal items, add folders to the workspace, and move or copy content to the workspace root.
- 🧩 **Native VS Code Integration**: Respects file nesting, delete confirmation, path separator preferences, and logs actions to the `SecondaryExplorer` output channel.
- **Git ignored files**: Inside a root that is in a Git repository, files and folders ignored by Git are dimmed (they stay visible). Roots you add directly are never dimmed, and neither is anything inside an ignored root. Git must be available on the system path.

## What You Can Do

| Area            | Capabilities                                                                 |
| --------------- | ---------------------------------------------------------------------------- |
| Browsing        | Manage files and folders in a separate explorer view                         |
| Grouping        | Organize roots with tags and optional untagged behavior                      |
| Filtering       | Include only target file patterns and exclude noisy folders                  |
| Display         | Switch between list and tree views, apply custom labels and icons            |
| File operations | Create, rename, bulk rename, delete, cut, copy, paste, drag and drop, undo   |
| Navigation      | Open files, open to the side, reveal in Explorer views, open in terminal     |
| Workspace flow  | Add folders to the workspace, copy to workspace root, move to workspace root |
| Utilities       | Copy absolute path, copy relative path, inspect actions through output logs  |

## File and Folder Operations

Secondary Explorer supports the file tasks you need most without leaving the editor.

- Create files and folders, then open them normally or to the side.
- Rename, delete, cut, copy, paste, drag and drop, and undo supported changes.
- Open the integrated terminal at the selected location or open a folder in a new window.
- Open a `.code-workspace` file in a new window using its inline icon, or right-click it and choose **Open in Current Window**. Folders also have **Open in Current Window** in their context menu.
- Reveal items in the OS file explorer, the native Explorer, or Secondary Explorer itself.
- Show `Properties` for a single file or folder from the context menu when the [Properties](https://marketplace.visualstudio.com/items?itemName=Thinker.properties) extension is installed.
- Copy absolute or relative paths, add folders to the workspace, and copy or move content to the workspace root.
- Right-click one or more nested files or folders and choose **Exclude From Explorer** to save
  them in that root's `exclude` patterns as a single path such as `"installed-plugins"` (relative to the root). A folder
  exclusion hides all its descendants; root items are not eligible.

### Bulk rename

Select several files, or several folders, then press `F2` or right-click and choose **Rename...**. Enter one pattern
(the box shows the new name of the first item as you type) and press `Enter` to apply. Undo reverts the whole batch.

- Selections must contain only files or only folders. Roots, tags, and a folder together with one of its own
  subfolders are not supported.
- Items are numbered in selection order, starting at `0`.

| Placeholder                 | Meaning                                                 |
| --------------------------- | ------------------------------------------------------- |
| `${name}`                   | Original name without the extension.                    |
| `${index}`                  | Position in the selection, starting at `0`.             |
| `${index+N}` / `${index-N}` | The position shifted by a whole number `N`.             |
| `${ext}`                    | Original extension without the dot (empty for folders). |

The default pattern is `${name}_${index}.${ext}`. If a pattern has neither `${index}` nor `${name}`, `_${index}` is added
so names stay unique. Examples for `car.jpg`, `bike.png`, `truck.jpg`:

| Pattern               | Result                                      |
| --------------------- | ------------------------------------------- |
| `img`                 | `img_0.jpg`, `img_1.png`, `img_2.jpg`       |
| `${name}_${index}`    | `car_0.jpg`, `bike_1.png`, `truck_2.jpg`    |
| `${index}.${ext}`     | `0.jpg`, `1.png`, `2.jpg`                   |
| `${name}-${index+10}` | `car-10.jpg`, `bike-11.png`, `truck-12.jpg` |
| `${name}`             | No change                                   |

By default the original extension is kept even when the pattern has no `${ext}`. Set
`secondaryExplorer.bulkRename.requireExtensionInPattern` to `true` to control extensions yourself: a pattern without
`${ext}` then removes them (`${name}` gives `car`, `bike`, `truck`). Names that are invalid, repeated, or already exist
are reported before anything is renamed.

## Getting Started

### Install

1. Open the Extensions view in VS Code.
2. Search for `Secondary Explorer`.
3. Install the extension.
4. Open the `Secondary Explorer` view from the activity bar.

### Add your first path

You can start in any of these ways:

1. Use `Add Folder to Secondary Explorer...` from the view title.
2. Right-click a file or folder in the native Explorer and choose `Add to Secondary Explorer`.
3. Use the same `Add to Secondary Explorer` action from the editor title.

If no paths are configured yet, the view shows a welcome action so you can add one immediately.

To tag local files or folders without adding them as roots, right-click them in the VS Code Explorer and choose
`Manage Tags...`. Select or create tags in the picker; the assignments are saved in `secondaryExplorer.tags`.
Tagged paths appear under their tags when grouping is enabled.

## Keyboard Shortcuts

These shortcuts apply when the Secondary Explorer view is focused.

| Shortcut     | Action                                 |
| ------------ | -------------------------------------- |
| `Ctrl+N`     | Create a new file                      |
| `Ctrl+X`     | Cut selected item(s)                   |
| `Ctrl+C`     | Copy selected item(s)                  |
| `Ctrl+Alt+C` | Copy the absolute path                 |
| `Ctrl+V`     | Paste into the selected target         |
| `F2`         | Rename the selected item               |
| `Delete`     | Delete the selected item               |
| `Ctrl+Z`     | Undo the last supported operation      |
| `Ctrl+Shift+Z` / `Ctrl+Y` | Redo the last undone operation |
| `Ctrl+P`     | Search files in the Secondary Explorer |
| `Ctrl+Alt+F` | Quick Filter the tree by a glob        |

### Quick filter

Run **Secondary Explorer: Quick Filter…** (view title `...` menu or `Ctrl+Alt+F`) and type a glob such as `*.md` or `*{test,spec}*`. The whole tree, including collapsed folders and smart folder results, shows only matching files and the folders that contain them. A glob without `/` matches the file name; a glob with `/` matches the path. The filter is temporary: it is not saved to settings, it is combined with each path's `include`, and `exclude` still wins. The view shows `Filtered by "<glob>"` while it is active; use the title bar **Clear Quick Filter** button (or submit an empty filter) to remove it.

### Undo, redo and history

Create, rename, bulk rename, move, copy, drag and drop and Copy/Move to Workspace Root can be undone with `Ctrl+Z` and redone with `Ctrl+Shift+Z` or `Ctrl+Y`. Run **Show Operation History...** (view title overflow menu) to see recent operations such as "Moved 3 items to docs · 2 min ago"; picking one undoes (or redoes) up to that point. Undoing a create or copy follows `secondaryExplorer.deleteBehavior` (recycle bin unless set to `permanent`). Deletes go to the trash and are not part of the history. An operation that can no longer be reversed (for example a file was changed or removed meanwhile) is reported and left on the stack.

### Search files

Run **Secondary Explorer: Search Files** (view title `...` menu or `Ctrl+P` while the view is focused). With no input it lists your recently opened files (opened from the Secondary Explorer, most recent first, kept per workspace). Typing searches every file under the configured paths, respecting each path's `include`/`exclude` (`exclude` wins), with exact filename matches first. For a path whose `basePath` is a file, its custom `name` is searchable too. Each row has an **Open to the Side** button; recent rows also have a **Remove** button to drop them from the recent list.

### Quick view actions

The view title also provides quick access to:

- create file
- create folder
- refresh the view
- add a file or folder
- group by tags
- switch between list and tree mode
- show or hide empty directories
- show or hide item details (size and modified time)
- show or hide hover previews (switches between `all` and `off`; `images` remains available in settings)
- open settings

### Root icons

Right-click a visible root file or folder and choose **Change icon**.
Search the built-in product icon list, choose an emoji, browse for a local SVG,
or restore the default icon. The choice is saved in that root's `icon` property.
Product icons use your active product icon theme; emoji icons use bundled
artwork for Unicode Emoji 15.0. VS Code 1.150 and later show the newer built-in
catalog; earlier versions show the VS Code 1.109 catalog for compatibility.
When only one folder is configured, its root is flattened and has no context
menu. An icon set in `secondaryExplorer.paths` appears when that root is visible.

## Configuration

Secondary Explorer uses the `secondaryExplorer.*` settings namespace.

### Supported variables

- `${workspaceFolder}`: first workspace folder
- `${workspaceFolders[0]}`: workspace folder by index
- `${workspaceFolders[1]:Docs}`: workspace folder by index with a custom display label
- `${workspaceFolder:Docs}`: first workspace folder with a custom display label
- `${workspaceFolderName}`: current workspace folder name
- `${workspaceFolderBasename}`: current workspace folder base name
- `${userHome}`: user home directory

### Main settings

| Setting                                                  | Description                                                                                                        |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `secondaryExplorer.paths`                                | Defines the roots shown in the view. Each item can be a simple string path or a richer object.                     |
| `secondaryExplorer.useAbsolutePath`                      | Adds paths as absolute values instead of workspace-relative variables when possible.                               |
| `secondaryExplorer.saveTarget`                           | Where changes are saved: `always` ask, ask `once` per session, or always use `global` or `workspace` without asking. |
| `secondaryExplorer.deleteBehavior`                       | Controls deletion with `alwaysAsk`, `recycleBin`, or `permanent`.                                                  |
| `secondaryExplorer.groupByTags`                          | Groups items into tag folders based on `secondaryExplorer.tags`.                                                   |
| `secondaryExplorer.tags`                                 | Maps each tag name to the paths (files or folders) it is assigned to.                                              |
| `secondaryExplorer.viewAsList`                           | Shows items as a flat list instead of a tree.                                                                      |
| `secondaryExplorer.showEmptyDirectories`                 | Shows or hides empty directories globally.                                                                         |
| `secondaryExplorer.showUntaggedAtRoot`                   | Keeps untagged paths at the root instead of under a no-tags group.                                                 |
| `secondaryExplorer.showInvalidPaths`                     | Lists missing or unresolvable root paths as invalid (default `true`) so you can update or remove them; `false` ignores them. |
| `secondaryExplorer.addFoldersOnly`                       | When adding a file, stores its parent folder instead.                                                              |
| `secondaryExplorer.rootPathSortOrder`                    | Sorts roots with `default`, `filesFirst`, `foldersFirst`, or `mixed`.                                              |
| `secondaryExplorer.itemsSortOrderPattern`                | Applies global pattern-based ordering to items.                                                                    |
| `secondaryExplorer.itemDetails`                          | Template for item details; defaults to `${size} - ${modified}`.                                                    |
| `secondaryExplorer.itemDetailsVisibility`                | Controls global item details without changing the template: `auto`, `show`, or `hide` (default).                   |
| `secondaryExplorer.itemsSortBy`                          | Default item sort: `name`, `modified` (newest first), `size` (largest first), or `type`.                           |
| `secondaryExplorer.undoHistoryDepth`                     | How many operations undo remembers (1-100, default 20).                                                            |
| `secondaryExplorer.hoverPreview`                         | Rich tooltips: `off`, `images` (thumbnail, size, dimensions) or `all` (adds text snippets and folder summaries). Default `off`. |
| `secondaryExplorer.bulkRename.requireExtensionInPattern` | `false` (default) keeps each file's extension when the pattern has no `${ext}`; `true` lets the pattern decide it. |

### Path object properties

Use an object entry inside `secondaryExplorer.paths` when you want full control.

| Property               | Description                                      |
| ---------------------- | ------------------------------------------------ |
| `basePath`             | Source path for the root                         |
| `name`                 | Display name shown in the view                   |
| `description`          | Optional description for the root                |
| `tooltip`              | Custom tooltip text                              |
| `icon`                 | ThemeIcon, emoji ID, or absolute SVG/PNG path    |
| `include`              | Files and folders to show (default: everything) |
| `exclude`              | Files and folders to remove from the included ones |
| `hidden`               | Hides the root from the view                     |
| `showEmptyDirectories` | Per-root override for empty-directory visibility |
| `viewAsList`           | Per-root override for list mode                  |
| `sortOrderPattern`     | Per-root custom item order                       |
| `itemDetails`          | Per-root override for item details               |
| `itemsSortBy`          | Per-root override for how items are sorted       |
| `fileDisplayName`      | Pattern for how nested files are labelled        |
| `folderDisplayName`    | Pattern for how nested folders are labelled      |
| `smart`                | Query that makes the root a smart folder         |
| `id`                   | Stable id of a smart folder (used for its tags)  |
| `worktree`             | On by default for a Git repository root; `false` turns the Switch Worktree icon off |

### Example configuration

```jsonc
{
  "secondaryExplorer.paths": [
    // Simple paths

    "${workspaceFolder}",
    "${workspaceFolders[0]}/guides",
    "${workspaceFolders[0]:Docs}/docs",
    "${userHome}/workspace",
    "${userHome: Notes}/notes",
    "C:/path/to/folder",
    "C:/path/to/folder/file.txt",

    // Rich objects
    {
      "basePath": "${workspaceFolder}",
      "name": "All Workspace Files",
    },
    {
      "basePath": "${workspaceFolder}",
      "name": "Tests",
      "showEmptyDirectories": false,
      "include": ["*.test.{js,jsx,ts,tsx}", "*.spec.{js,jsx,ts,tsx}"],
    },
    {
      "basePath": "${workspaceFolders[0]}",
      "name": "Project Docs",
      "description": "Documentation and guides",
      "icon": "book",
      "include": ["**/*.{md,markdown,txt}"],
      "exclude": ["node_modules", "dist", "build", "out"],
    },
    {
      "basePath": "${workspaceFolders[1]}/images",
      "name": "Assets",
      "icon": "file-media",
      "viewAsList": true,
      "include": ["**/*.{png,jpg,jpeg,svg,webp,avif}"],
      "sortOrderPattern": ["*.svg", "*.png", "*.jpg"],
    },
    {
      "basePath": "${userHome}/Downloads",
      "name": "Downloads",
      "itemDetails": "${size} · ${modified}",
      "itemsSortBy": "modified",
    },
    {
      "basePath": "${userHome}/notes",
      "name": "Personal Notes",
      "tooltip": "Quick access outside the workspace",
      "showEmptyDirectories": false,
    },
  ],
  "secondaryExplorer.tags": {
    "📚 Reference": ["${userHome}/notes", "${workspaceFolders[0]}/docs"],
    "⭐ Favorite": ["${workspaceFolder}/package.json"],
    "🟡 In Progress": [],
  },
  "secondaryExplorer.groupByTags": true,
  "secondaryExplorer.viewAsList": false,
  "secondaryExplorer.showEmptyDirectories": false,
  "secondaryExplorer.deleteBehavior": "recycleBin",
  "secondaryExplorer.rootPathSortOrder": "foldersFirst",
  "secondaryExplorer.itemsSortOrderPattern": ["*.instructions.md", "*.prompt.md", "*.agent.md", "*.chatmode.md", "*.md"],
}
```

### Configuration notes

- Filters are applied in two steps, always relative to the root folder:
  1. `include` picks what to show. By default (or when empty) everything is included, like `*`. When you set patterns, only matching files and folders are kept; a matching folder brings its contents, and its ancestor folders remain visible.
  2. `exclude` then removes whatever it matches from that list. An excluded folder hides everything inside it. Nothing is excluded by default.
- A file that matches both `include` and `exclude` stays excluded, and `exclude` never brings back something `include` left out.
- A plain include name that identifies a folder directly under the root, such as `skills`, includes that folder and its descendants only. Use `**/skills` to match folders with that name at any depth.
- Other patterns without a `/` match anywhere under the root, so `*.md` and an exclude of `node_modules` work at any depth.
- The same rules apply in tree and list mode, Search Files, hover summaries and smart folders.

### Invalid paths

With `secondaryExplorer.showInvalidPaths` enabled (the default), a root whose path is missing or cannot be resolved stays in the view with a warning icon and an "Invalid path" description instead of disappearing. Use `Update Path...` (pencil icon or context menu) to type or browse for the correct path, or remove or hide the entry. Hidden roots (`"hidden": true`) are never listed. Set the setting to `false` to ignore invalid paths.

### Item details and sorting

`itemDetails` is a template for the details shown after each file and folder name. A root's own value wins over the
`secondaryExplorer.itemDetails` setting, which defaults to `${size} - ${modified}`. Global item details are hidden
by default. For a root, `null` inherits from the global setting and `""` shows nothing.

| Variable              | Example                 | Result                                                                                  |
| --------------------- | ----------------------- | --------------------------------------------------------------------------------------- |
| `${size}`             | `12.4 KB`               | File size. Empty for folders.                                                           |
| `${bytes}`            | `12,698`                | Exact file size in bytes. Empty for folders.                                            |
| `${modified}`         | `2h ago`                | Relative modified time.                                                                 |
| `${modifiedDate}`     | `Jan 15, 2025`          | Modified date.                                                                          |
| `${modifiedTime}`     | `2:30 PM`               | Modified time of day.                                                                   |
| `${modifiedDateTime}` | `Jan 15, 2025, 2:30 PM` | Modified date and time.                                                                 |
| `${created}`          | `3d ago`                | Relative creation time.                                                                 |
| `${createdDate}`      | `Jan 12, 2025`          | Creation date.                                                                          |
| `${createdTime}`      | `9:05 AM`               | Creation time of day.                                                                   |
| `${createdDateTime}`  | `Jan 12, 2025, 9:05 AM` | Creation date and time.                                                                 |
| `${type}`             | `file`                  | `file` or `folder`.                                                                     |
| `${ext}`              | `ts`                    | File extension without the dot, in lower case. Empty for folders and files without one. |

Dates and times use your VS Code display language and your local time zone. On file systems that do not record a
creation time, `${created}` falls back to the oldest known timestamp of the item.

| Template                                   | Result for a file                 |
| ------------------------------------------ | --------------------------------- |
| `${size} · ${modified}`                    | `12.4 KB · 2h ago`                |
| `${modified} - ${size}`                    | `2h ago - 12.4 KB`                |
| `${size}`                                  | `12.4 KB`                         |
| `Updated ${modified}`                      | `Updated 2h ago`                  |
| `${ext} · ${size} · ${modifiedDate}`       | `ts · 12.4 KB · Jan 15, 2025`     |
| `created ${created}, modified ${modified}` | `created 3d ago, modified 2h ago` |

- Arrange the variables in any order and add any text around them. Unknown variables are kept as typed.
- When a variable has no value (for example `${size}` on a folder), it is left out and separators left at the start or end are trimmed, so `${size} - ${modified}` shows only `2h ago` for a folder. If every variable is empty, nothing is shown.
- A root always shows its configured `description`; `itemDetails` only affects the items inside it.
- The tooltip of an item also lists its modified and created dates and its size.
- The view title menu shows or hides global item details without changing the configured template.
  Showing details uses `${size} - ${modified}` if the global template is empty.
  A root with its own `itemDetails` is not affected. Set `secondaryExplorer.itemDetailsVisibility`
  to `auto` to show the global template only when it is nonempty.
- Relative times (`${modified}`, `${created}`) are refreshed when the view becomes visible again or the window regains focus.

`itemsSortBy` controls item order: `name` (default), `modified` (newest first), `size` (largest
first), or `type` (by extension, then name). Ties and missing values fall back to the name.

- With `name`, folders are listed first. With the other sorts, folders and files are grouped by
  `secondaryExplorer.rootPathSortOrder`.
- A matching `sortOrderPattern` keeps its group in front, and `itemsSortBy` orders the items inside each group.

### Display names

`fileDisplayName` and `folderDisplayName` change only how the files and folders inside a root are labelled. Nothing is renamed on disk, and the root itself keeps its `name`. Leave them unset to show the real names. They also apply inside smart folders.

```jsonc
{
  "basePath": "${userHome}/.copilot/skills",
  "name": "Skills",
  "include": ["SKILL.md"],
  "fileDisplayName": "${dirname}_${name}${dotExt}" // skills/review/SKILL.md is shown as "review_SKILL.md"
}
```

The pattern is a template string. Each `${...}` can hold any JavaScript expression, such as `${dirname.toUpperCase()}` or `${fileIndex + 1}`.

| Variable        | Meaning                                                                          | Folder pattern |
| --------------- | -------------------------------------------------------------------------------- | -------------- |
| `${dirname}`    | Parent folder name (the root's folder name for direct children)                  | yes            |
| `${name}`       | Name without extension (the whole name for folders)                              | yes            |
| `${ext}`        | Extension without the dot                                                        | empty          |
| `${dotExt}`     | Extension with the dot; empty when there is none                                 | empty          |
| `${fileIndex}`  | Position among the sibling files, from 0                                         | empty          |
| `${folderIndex}`| Position among the sibling folders, from 0 (for a file: that of its parent folder) | yes          |
| `${depth}`      | Folders between the root and the item, from 0                                    | yes            |

- Variable names are case-sensitive. Variables that do not apply are empty, so they never cause an error.
- A pattern that fails or resolves to an empty text logs a warning in the output channel and the real name is shown.
- Sorting and renaming use the real name. The quick filter and **Search Files** match both the real name and the displayed text of files (in Search Files the displayed text shows next to the file). When search or filtering runs without a tree, `${fileIndex}`, `${folderIndex}` follow name order, so they can differ from a custom sort.
- In smart folders, `${dirname}` is the real parent folder and `${depth}` is counted from the folder's `basePath` (0 for files outside it).

### Saved workspaces

The **Saved Workspaces** view below the explorer stores named snapshots of your setup so you can switch between them.

- Click `+` in the view title to save the current `secondaryExplorer.paths`, `secondaryExplorer.tags` and the view settings (grouping, list mode, empty folders, sorting and item details) as a new workspace under a unique name. **Save Workspace As…** does the same from the `...` menu of the Secondary Explorer view.
- The active workspace stays in sync with the settings. Adding or removing paths, tagging, and changing the view settings update its entry automatically. Without an active workspace, only the settings change, as before.
- The saved workspaces file wins. When you edit and save `workspaces.json`, the active entry's paths, tags and view settings are applied to the settings, also when the window starts. If the file is not valid JSON, an error is shown and the settings are left alone.
- Saved workspaces are a tree. Click a workspace to expand it and list its paths. Use the folder-opened icon (or **Load Saved Workspace…** in the context menu) to load it: the explorer reloads its paths, tags and view settings immediately. A check icon marks the active workspace; its tooltip reports unsaved changes.
- Click a path to open only that path in the Secondary Explorer, replacing the current paths (you are asked first if the current state is not saved). Each path also has inline **Open in New Window** (folders) and **Remove** buttons. Its context menu adds **Open in Secondary Explorer**, **Add to Secondary Explorer** (only when it is not shown yet), **Reveal in File Explorer**, **Open in Current Window**, **Add Folder to Workspace...** and **Open in Integrated Terminal**. Files, smart folders and missing paths only offer the actions that apply to them. Paths that cannot be found or resolved show an **Edit Path** (pencil) button, and every path has **Rename** in its context menu, which sets the `name` of that entry in the saved workspace (and in the `paths` setting when the workspace is active). **Remove** edits the saved entry only, without confirmation, and never touches the folder on disk.
- If the current state is not saved yet, loading asks whether to save it first or discard it. Loading replaces the current tags with the saved ones.
- Use the right-click context menu to rename or delete a workspace. Deleting does not ask for confirmation or delete a workspace file from disk.
  Use the pencil icon (**Edit Workspace File**) in the view title to edit
  `workspaces.json` directly.
  The file lives in the extension's global storage folder
  (`SecondaryExplorer/workspaces.json`), is local to this machine, and is never
  written to `settings.json`.
- **Open in Current Window** is available in every saved entry's
  context menu. Use the inline external-link icon to open the workspace in a
  new window. Imported entries open their original
  `.code-workspace` file. Custom entries open their saved local folders in the
  VS Code Explorer (multiple folders form an untitled workspace; a single folder
  opens directly). File entries are ignored, including their parent folders.
  Smart folders require Secondary Explorer.
- Custom workspaces open available local folders immediately, without confirmation.
  File paths, missing, inaccessible or unresolved paths, smart folders and paths using
  `${workspaceFolder}` (including named, indexed, name and basename variants) are
  skipped and logged to the SecondaryExplorer output channel. `${userHome}` paths
  remain supported. The saved workspace is not changed. If no local folders remain,
  a warning is shown and no window is opened.
- Values are written where other Secondary Explorer settings go: the workspace if it already defines the setting, otherwise the location chosen by `secondaryExplorer.saveTarget`.

#### Importing workspaces

- **Import Workspace Files…** (cloud-download icon in the view title) opens the system file dialog so you can pick one or more `.code-workspace` files. Folder paths are resolved against the file's location, and comments and trailing commas are accepted. Importing a file again updates its paths and keeps the name, tags and settings you changed.
- **Import Workspace Files & Folders** (`...` menu of the Secondary Explorer view) picks a saved workspace and adds its folders to `secondaryExplorer.paths`. Folders already shown and folders that no longer exist are skipped, and tags and view settings stay as they are.
### Filtered folders

A filtered folder is a normal `secondaryExplorer.paths` entry with an `include` list, so only the matching files (and the folders that contain them) are shown:

```jsonc
{ "basePath": "${workspaceFolder}", "include": ["*.md", "*.test.tsx"] }
```

Click the filter icon (**Edit Filters**) on a root folder. Type a glob and press `Enter` to add it to the include list; added patterns stay checked and you can uncheck one to drop it. Press `Enter` on an empty box (or **OK**) to continue to a second list for the exclude patterns, which works the same way and starts empty. A glob without `/` matches the file name anywhere under the folder. A folder with filters gets a filter icon of its own (its tooltip lists the patterns). Run **Edit Filters** again to change the patterns; an empty include list shows everything, and an empty exclude list hides nothing.

### Smart folders
Add a `smart` property to a `secondaryExplorer.paths` entry to show the files that match a query instead of the contents of a folder. `basePath` is the folder that is searched, and `include` and `exclude` filter the results. A smart folder uses its own icon, shows the matches as a tree of folders (or a flat list with the relative folder as the description when list mode is on, globally or via `Toggle View Mode` on the folder), and shows the match count next to its name. `showEmptyDirectories` is ignored. Use `Add Smart Folder...` in the view's `...` menu to pick a kind, answer a few prompts and add it to your settings. Smart folders can be tagged, hidden, removed and given another icon like any root. Use `Edit Smart Folder Options` (the pencil next to the refresh icon, or the context menu) to change the options of a kind through the same prompts; the name, folder and options the prompts do not cover (such as `caseSensitive` or `respectGitignore`) are kept. Use `Refresh Smart Folder` (inline or context menu) or `Refresh` to re-run a query.

| `kind`               | Parameters                                                                                                        | Shows                                                                                                              |
| -------------------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `recentlyModified`   | `since` (`"24h"`, `"7d"`; default `24h`), `limit` (default 50)                                                    | Files modified in the time window, newest first                                                                    |
| `recentlyOpened`     | `limit` (default 50)                                                                                              | Files opened through Secondary Explorer inside `basePath`, most recent first                                       |
| `gitUnStagedChanges` | none                                                                                                              | Working-tree and untracked files from the built-in Git extension (merge conflicts are listed under `gitConflicts`) |
| `gitStagedChanges`   | none                                                                                                              | Files staged in the Git index                                                                                      |
| `gitConflicts`       | none                                                                                                              | Files with unresolved merge conflicts, kept apart from ordinary changes                                            |
| `contains`           | `pattern`, `isRegex` (default `true`), `caseSensitive` (default `false`), `limit` (default 200)                   | Text files whose content matches; binary files and files over 1 MB are skipped                                     |
| `largerThan`         | `size` (`"500KB"`, `"10MB"`, `"1GB"`), `limit` (default 200)                                                      | Files above the size, largest first                                                                                |
| `recentlyCreated`    | `since` (default `24h`), `limit` (default 50), `respectGitignore`, `useGitHistory`                                | Files created in the time window, newest first                                                                     |
| `olderThan`          | `days` (number above 0), `limit` (default 200), `respectGitignore`                                                | Files not modified for `days` days, oldest first                                                                   |
| `missingCompanion`   | `source` (glob), `companion` (name template with `{name}` and `{ext}`), `limit` (default 200), `respectGitignore` | Source files without a companion file in the same folder                                                           |
| `topContributors`    | `level` (default 5), `timeline` (default `allTime`), `messagePattern` (default `*`), `merges`, `branch`, `weekStartsOn`, `commitPageSize` | Contributors with the most commits in the Git repository at `basePath`, grouped by author email                    |

```jsonc
{
  "secondaryExplorer.paths": [
    {
      "basePath": "${workspaceFolder}",
      "name": "Today's Work",
      "icon": "history",
      "smart": { "kind": "recentlyModified", "since": "24h", "limit": 50 },
      "exclude": ["node_modules", "dist"],
    },
    { "basePath": "${workspaceFolder}", "name": "TODOs", "icon": "checklist", "smart": { "kind": "contains", "pattern": "TODO|FIXME" } },
    { "basePath": "${workspaceFolder}", "name": "Large Files", "smart": { "kind": "largerThan", "size": "10MB" } },
    { "basePath": "${workspaceFolder}", "name": "Git Changed", "smart": { "kind": "gitUnStagedChanges" } },
    { "basePath": "${workspaceFolder}", "name": "Git Staged", "smart": { "kind": "gitStagedChanges" } },
    { "basePath": "${workspaceFolder}", "name": "Conflicts", "icon": "git-merge", "smart": { "kind": "gitConflicts" } },
    { "basePath": "${workspaceFolder}", "name": "Stale Exports", "icon": "watch", "smart": { "kind": "olderThan", "days": 90 } },
    { "basePath": "${workspaceFolder}", "name": "Recently Created Files", "icon": "clock", "smart": { "kind": "recentlyCreated", "since": "24h" } },
    {
      "basePath": "${workspaceFolder}/src",
      "name": "Source Without Tests",
      "icon": "beaker",
      "smart": { "kind": "missingCompanion", "source": "**/*.{ts,tsx}", "companion": "{name}.test.{ext}" },
      "exclude": ["node_modules", "dist", "**/*.stories.*", "**/*.d.ts"],
    },
  ],
}
```

- Invalid `since`, `size`, `days`, `source`, `companion` or `pattern` values are reported in the output channel, and the smart folder shows the problem as its only child.
- Git folders need the built-in Git extension and an open repository; otherwise they explain why they are empty. Deleted and ignored files are not listed.
- `missingCompanion` looks for the companion in the same folder as the source file. `{name}` is the file name without its last extension and `{ext}` is that extension (files without one are skipped when the template uses `{ext}`). Files that match the template, and `.d.ts` files, are not reported. Other companion types, such as `*.stories.tsx` for a `{name}.test.{ext}` template, are still reported as sources, so use `exclude` to hide them.
- `recentlyCreated` uses the file creation time, falling back to the earlier of the change and modification times when the platform does not provide one (marked "approximate"). Set `useGitHistory` to verify the 300 newest candidates against the date each file was first committed to Git, which is useful after a clone or checkout.
- `respectGitignore` skips files ignored by `.gitignore` files in `basePath`, its parent folders up to the repository root, and nested folders. Global ignore files and `.git/info/exclude` are not read, and ignored folders are still walked unless they are in `exclude`.
- `recentlyModified`, `recentlyCreated` and `olderThan` depend on the current time, so use `Refresh Smart Folder` to re-evaluate them when no file has changed.
- Smart folders refresh automatically (debounced) when files, Git state, or the recently opened list change.
- `topContributors` lists contributors instead of files and refreshes only with `Refresh Smart Folder`, `Refresh` or an options change, so it does not re-read the Git history on every save. `basePath` must be inside a Git repository. Expand a contributor for their commits (message, date, short hash; the copy icon on a commit copies its hash), expand a commit for the files it changed as a folder tree (folders that only contain one folder are shown as one row, like `apps/devspace/src`), and click a file to open it read-only as it was in that commit (a deleted file opens from the parent commit). Right-click for **Copy Email** and **Copy Commit Hash**; the copy icons on a contributor and on a commit do the same.
  - `timeline`: `thisWeek`, `lastWeek`, `thisMonth`, `lastMonth`, `thisYear`, `lastYear`, `thisQuarter`, `lastQuarter`, `thisYearQ1`..`thisYearQ4`, `lastYearQ1`..`lastYearQ4`, `allTime`. Quarters are calendar quarters (Q1 is January to March) and dates use the commit author date in local time. `weekStartsOn` is `monday` (default) or `sunday`.
  - `messagePattern` is a case-insensitive glob matched against the whole commit subject: `*` matches anything, `fix*` commits starting with "fix", `*login*` commits that mention "login".
  - `merges` is `exclude` (default), `include` or `only`. `branch` is `HEAD` (default), `--all` or a branch name. `commitPageSize` (default 50) sets how many commits show before **Show more commits**. Names and emails follow the repository's `.mailmap`. At most the 200,000 most recent commits are scanned.
  - `includeContributors` and `excludeContributors` are lists of emails or names (case-insensitive, `*` and `?` are wildcards, e.g. `"*@company.com"` or `"*[bot]*"`). By default everyone is included. When `includeContributors` is not empty only matching contributors are counted, and `excludeContributors` always wins over it. The filter runs before the `level` cut, so the top N is taken from the remaining contributors. Right-click a contributor and choose **Exclude Contributor** to add their email to `excludeContributors`; remove the entry in settings to bring them back.
  - When you add the folder, the first choice is the workspace folder(s), followed by **Browse...** to pick another folder.
- Add an optional `id` to keep the tags of a smart folder when you rename or reorder it.

### Worktree folders
A Git repository root in the explorer always shows the **Switch Worktree** icon and the current branch, with no setting needed (add `"worktree": false` to its `paths` entry to turn it off). It stays a normal folder, so file operations, tags and filters work as usual. Click the **Switch Worktree** icon on the folder (or use its context menu; with a single folder there is no root row, so the icon is in the view title next to **Refresh**) to list the repository's worktrees with their branch and folder; the current one is marked. When the repository has no other worktree yet, a dialog says so and offers **Add Worktree** or Cancel. Choosing one rewrites the folder's `basePath` to that worktree. The list also offers **Add worktree...** (create one from an existing or new branch) and **Prune stale worktrees**, and each worktree except the main one and the one the folder currently shows has a trash button that deletes it after a confirmation (the branch is kept; if git refuses because of local changes you are asked whether to force it). Bare and prunable worktrees are hidden. The branch updates when a branch is checked out or worktrees change. Tags are stored per path, so they do not follow the folder to another worktree.

### Git Repos folders
Choose **Git Repos** in **Add Smart Folder...** and browse to a folder that holds many Git repositories. The folder is scanned (5 levels deep by default) and the first repository found is shown as a normal folder with its branch. Linked worktrees are skipped, but their main repository is listed. Click the **Switch Git Repository** icon (in the view title when there is a single folder) to list every repository with its folder and branch, then choose one to update `basePath`. The refresh button in the list rescans. The **Switch Worktree** icon stays available. If no repository is found, nothing is added.

```json
"secondaryExplorer.paths": [
  {
    "basePath": "${userHome}/workspaces/repo1",
    "smart": { "kind": "gitRepos", "gitBaseFolders": "${userHome}/workspaces", "maxDepth": 5 },
    "worktree": true
  }
]
```

## Notes and Limitations

- Moving items from the native VS Code Explorer into Secondary Explorer is supported.
- Moving items from Secondary Explorer back into the native Explorer is not supported because of VS Code API limitations.
- Cut, copy, and paste between the native Explorer and Secondary Explorer are not supported.
- Use `Copy to Workspace Root` or `Move to Workspace Root` when you need to bring content into the active workspace.
- On macOS, prefer `${userHome}` instead of `~` so paths resolve correctly.

## Output and Troubleshooting

Secondary Explorer logs operations to the `SecondaryExplorer` output channel. If a path does not appear, a command does not behave as expected, or a configuration entry resolves incorrectly, check that output channel first.

## Closing Summary

Secondary Explorer gives VS Code a polished second file browser for everything your main workspace should not have to carry. It combines flexible path management, tagging, filtering, file operations, workspace actions, and native editor integration in one focused view.

If you regularly work across documentation folders, notes, assets, generated files, or reference repositories, it keeps them visible and manageable without overloading the default Explorer.

---

<div align="center">

**Happy Coding! 🚀**

Made with ❤️ by [Sivaraman](https://github.com/R35007)

</div>
