# Jot

A small, fast text editor that never loses your session. Every open tab — including unsaved
text and untitled tabs — comes back after a restart, however the app was closed: the window's
close button, Cmd+Q, the Dock's Quit, a crash, or a force-kill.

Built with [Tauri 2](https://tauri.app) (Rust backend, system webview) and
[CodeMirror 6](https://codemirror.net). The macOS app is about 5 MB.

## Status

Targeting macOS first. The code is cross-platform; Linux and Windows builds are checked in CI
but not yet released.

### Files and tabs

| Feature                                                                                             | Shortcut                                               |
| --------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| New tab / Open files / Open folder                                                                  | Cmd+N / Cmd+O / Cmd+Shift+O                            |
| New tab from the tab bar                                                                            | **+** at its right end, or double-click its empty part |
| Go to any open tab from a list (the active one checked, unsaved ones marked ●)                      | **⌄** at the tab bar's right end                       |
| Save / Save As / Save All                                                                           | Cmd+S / Cmd+Shift+S / Cmd+Alt+S                        |
| Close tab (asks before discarding unsaved changes)                                                  | Cmd+W, middle-click                                    |
| Next / previous tab                                                                                 | Ctrl+Tab / Ctrl+Shift+Tab                              |
| Reveal the current file in Finder                                                                   | File menu                                              |
| Open from Finder ("Open With"), the Dock icon, drag and drop onto the window, or `open -a Jot file` | —                                                      |

### Encodings and binary files

Jot detects a file's encoding when it opens it: Unicode (UTF-8, UTF-16, UTF-32, with or without a
byte-order mark), the Windows, ISO 8859, KOI8, Mac and DOS code pages, and Japanese, Chinese and
Korean encodings. The status bar shows it; click it (or use the File menu) to **Reopen with
Encoding** if the guess is wrong, or **Save with Encoding** to convert. A file is saved as it was
read. It is opened as text only if writing that text back gives the same bytes, and a save that
would lose a character is refused.

A file that is not text opens in the **hex editor**: offsets, bytes and characters. Type hex
digits (or characters, after **Tab**) over the bytes, press **Insert** to insert instead, and
**Delete** or **Backspace** to remove. **Cmd+F** finds hex bytes or text, **Cmd+L** goes to an
offset. **File → Toggle Hex Editor** switches any file.

### Minimap

A small picture of the file sits to the right of the editor, with syntax colours, search matches,
lines changed since the last commit and the cursor. Click to go to a place, or drag the shaded
slider to scroll. **View → Toggle Minimap** turns it off (the `minimap` setting).

### Markdown

A bar above a Markdown file (`.md`, `.markdown`) switches how it is shown, with an icon for
each view; each tab remembers its own choice. In Live and Preview, the slider on that bar sets
the **page width**, up to the whole window (double-click it for the normal width); each window
keeps its own.

| View        | What you see                       | Shortcut  |
| ----------- | ---------------------------------- | --------- |
| **Source**  | The Markdown text                  | View menu |
| **Live**    | Formatted while you edit (WYSIWYG) | ⌥⌘V       |
| **Preview** | The rendered page, read-only       | ⇧⌘V       |

- **Live** works like a word processor: no Markdown symbols show. Your file stays Markdown, and
  only what you change is rewritten. **Cmd+click** follows a link.
  - The toolbar sets the paragraph style (headings 1–6, lists, tasks, quote, code block) and
    toggles **bold** (⌘B), _italic_ (⌘I), strikethrough (⇧⌘X), code (⌘E) and links.
  - In a list, **Tab** and **⇧Tab** nest and unnest the item and **⌥↑ / ⌥↓** move it.
  - A table is edited cell by cell; **Tab** moves on and adds a row at the end. Controls above it
    insert, delete and align rows and columns.
  - **Insert** adds a table, image, code block or divider. Click an image to change it, or a code
    block's language to set it. **⌘Return** starts a line after a code block.
  - Raw HTML, link definitions and tables inside a quote or list stay as text; edit them in
    Source.
- **Preview** opens web links in your browser and files in tabs. Raw HTML is shown as text, not
  run. Images beside the file are shown; images on the web are not fetched.

### Zoom

**⌘=**, **⌘−** and **⌘0** (or Cmd + scroll wheel) zoom **this window only**, and the window keeps
its zoom across restarts. In Live and Preview they zoom the formatted Markdown (also the **−**
**+** buttons on the bar); otherwise the editor's text, on top of `fontSize` in the settings.

### Windows

| Feature                                   | Shortcut                    |
| ----------------------------------------- | --------------------------- |
| New Window (also in the Dock icon's menu) | Cmd+Shift+N                 |
| Close Window                              | Cmd+Shift+W, the red button |
| Reopen Closed Window                      | Cmd+Shift+T                 |
| Switch between windows                    | Window menu, Cmd+\`         |

Each window is either a **folder workspace** or a plain window, and nothing is lost when a
window closes:

- **Closing the last window quits Jot.** Every window open at quit (Cmd+Q, the Dock's Quit,
  or closing the last one) comes back on the next launch, with its folder, tabs and unsaved
  text.
- **Closing one of several windows** keeps its session. A folder window's tabs are remembered
  for that folder and come back whenever the folder is opened again. Any closed window can
  be brought back with Reopen Closed Window (the last 20 are remembered; folder workspaces are
  kept regardless).
- **Open Folder** shows the folder in its own window, restoring the files it had open. If the
  folder is already open, its window comes forward. An empty window (one blank Untitled tab)
  is reused instead of being left behind.
- **File → Open Recent** lists the last 10 folders you opened, newest first, each once, under
  its folder name (with its location added when two share a name). Picking one behaves like
  Open Folder. **Clear Recent Folders** empties the list. Folders that no longer exist are
  left out; picking one that has gone since removes it and says so.
- **New File…** is the first entry of the file tree's context menu (also on empty space in the
  tree). It asks for a name, creates the empty file inside the folder (beside the file if you
  right-clicked one) and opens it. It never replaces an existing file.
- **Unsaved tabs** are titled after the first line of their text that is not blank, cut to 20
  characters with `...` when longer; with no text they are "Untitled".
- **Many tabs**: tabs shrink to a readable width, then the tab bar scrolls; **‹** and **›**
  appear at its right end while tabs don't fit (a mouse wheel scrolls it too).
- **Close Folder** puts the folder away with its tabs and leaves an empty window.
- A folder window with no files open shows nothing but a few hints (Go to File, Open File,
  New Tab); closing its last tab leaves it that way instead of opening an empty Untitled
  tab. A window without a folder always keeps at least one tab.
- Files opened from Finder, the Dock or `open -a Jot` go to the frontmost window. Menu
  commands and shortcuts act on the frontmost window.
- Settings changed in one window (word wrap, settings.json) apply to all of them; zoom is per
  window.

### Navigation and search

| Feature                                                                 | Shortcut    |
| ----------------------------------------------------------------------- | ----------- |
| Go to File: fuzzy search over open tabs and every file in the folder    | Cmd+P       |
| Command Palette: every command, searchable                              | Cmd+Shift+P |
| Go to Symbol: functions, classes and Markdown headings of the file      | Cmd+R       |
| Go to Line                                                              | Cmd+L       |
| Find / replace in the current file                                      | Cmd+F       |
| Find in Files: case, whole-word and regex options; honours `.gitignore` | Cmd+Shift+F |
| Replace in Files: preview each line, leave any out, then Replace All    | Cmd+Shift+H |
| Toggle the sidebar (file tree or search)                                | Cmd+\\      |
| Show the file tree                                                      | Cmd+Shift+E |

**Go to Symbol** reads JavaScript, TypeScript, Python, Rust, Go, Java, C, C++, PHP, CSS and
Markdown. Other kinds of file have no list.

**Replace in Files** changes files that are open in tabs in the editor and leaves them unsaved;
other files are rewritten on disk, each keeping its encoding and line endings. It cannot be
undone for those, except through Git. Lines that changed since the search are left alone. In a
regex replacement `$1` is the first group (write `${1}` before letters or digits).

The sidebar belongs to **folder windows**; a window without a folder is a plain editor with
no sidebar, and Toggle Sidebar, Show Files and Find in Files offer to open a folder instead.
In a folder window, the **activity bar** on the left edge always shows Files and Search
buttons: click one to
open that view, or click the active one to collapse the sidebar (the « button in its header
does the same). **Drag** the sidebar's right edge to resize it, **double-click** the edge to
reset its width, or drag it very narrow to collapse it. Each window remembers its sidebar's
width and state.

The **file tree** lists everything in a folder, hidden files and folders such as `.git` and
`.DS_Store` included (Go to File and Find in Files still skip hidden and ignored files). It shows an icon for each kind of file in the theme's colors. Click a folder
(or its arrow) to expand it. Select several rows as in Finder: **Cmd+click** adds or removes a
row, **Shift+click** selects a range. **Right-click** shows what can be done with the
selection: open files, compare two or three files or folders (see below), compare a file
with the clipboard or with the active tab, or reveal it in Finder.

### Editing and view

| Feature                                                                             | Shortcut                       |
| ----------------------------------------------------------------------------------- | ------------------------------ |
| Multiple cursors, bracket matching and closing, code folding, autocomplete of words | CodeMirror defaults (Cmd+D, …) |
| Tab / Shift+Tab indent and outdent selections                                       | Tab / Shift+Tab                |
| Syntax highlighting for ~100 languages, loaded lazily                               | —                              |
| Zoom in / out / reset (also Cmd + scroll wheel or trackpad scroll)                  | Cmd+= / Cmd+- / Cmd+0          |
| Word wrap                                                                           | Alt+Z                          |
| Status bar: line and column, selection size, indentation, line endings, language    | —                              |

### Changes made by other programs

Open files are compared with the disk every 2 seconds while Jot is focused, and whenever it
regains focus:

- A tab **without** unsaved changes reloads silently, keeping the cursor and scroll position
  (the reload can be undone).
- A tab **with** unsaved changes asks: reload, or keep your version (saving then overwrites
  the file).
- A **deleted** file's tab keeps its text as unsaved changes and shows its name struck through,
  so nothing is lost; saving recreates the file.

This also works across restarts: a file changed while Jot was closed is noticed on launch.

### Compare and merge

**File → Compare** (or the command palette) shows a side-by-side diff of the current tab:

| Compare with…     | Left                              | Right             |
| ----------------- | --------------------------------- | ----------------- |
| Saved             | the file on disk                  | your unsaved text |
| Last Commit (Git) | the file in `HEAD`                | your text         |
| Clipboard         | your text (or just the selection) | the clipboard     |
| File…             | your text                         | another file      |

Changes are highlighted down to the changed words. The arrows between the panes copy a
change into your side, and you can edit your side directly; when the diff closes, your text
goes back into the tab (as an unsaved change). **F7** / **Shift+F7** step through
differences, **Esc** closes. "Ignore whitespace" and "Collapse unchanged" are in the toolbar.

With text **selected**, Compare with Clipboard compares only the selection, and edits made in
the diff replace the selection. The editor's **right-click menu** has Compare with Clipboard,
Saved and Last Commit, next to Cut, Copy and Paste.

From the **file tree's right-click menu** (select rows with Cmd+click or Shift+click first):

- **Compare Files**: two files side by side, both editable, or three files with the middle one
  as the reference and each outer file's differences from it highlighted. The order you
  selected them in decides the order of the panes. Files open in a tab are compared with
  their current (possibly unsaved) text; edits go back into the tab, opening the file in a
  tab if it is not open yet. Nothing is saved to disk until you save the tab.
- **Compare Folders**: two or three folders, listing every file that differs or exists in only
  some of them (tick off "Only differences" to see identical files too). Double-click a file,
  or select it and press Enter, to compare its versions; Esc goes back to the list. Like the
  file tree and Find in Files, this skips hidden files and anything matched by `.gitignore`.
- **Compare with Clipboard** / **Compare with Active Tab** for a single file.

**Resolve Git Conflicts…** opens a file containing Git conflict markers in the three-way
merge view: **yours | result | theirs**. Changes made on one side only are applied to the
result automatically; conflicts are highlighted in red. For each conflict, **»** takes your
version and **«** theirs (taking the other side too appends it), **✕** keeps the result as it
is, or edit the result directly. **F7** / **Shift+F7** jump between unresolved conflicts;
**Apply** puts the result into the tab (asking first if conflicts remain).

#### Command line, `git difftool` and `git mergetool`

The app's binary is also a command (macOS and Linux):

```sh
JOT=/Applications/Jot.app/Contents/MacOS/jot
$JOT notes.txt                        # opens in the running Jot (or starts it)
$JOT diff old.txt new.txt             # side-by-side diff; waits until it is closed
$JOT merge LOCAL BASE REMOTE MERGED   # three-way merge; exits 0 once applied
```

To make Jot Git's diff and merge tool:

```sh
git config --global diff.tool jot
git config --global difftool.jot.cmd '/Applications/Jot.app/Contents/MacOS/jot diff "$LOCAL" "$REMOTE"'
git config --global merge.tool jot
git config --global mergetool.jot.cmd '/Applications/Jot.app/Contents/MacOS/jot merge "$LOCAL" "$BASE" "$REMOTE" "$MERGED"'
git config --global mergetool.jot.trustExitCode true
```

Then `git difftool` and `git mergetool` open each file in its own Jot window; applying a merge
writes the file and tells Git it is resolved, cancelling leaves it unresolved.

### Git

In a folder inside a Git repository, Jot shows Git state (it needs `git` 2.25 or newer):

- **File tree colors**: modified and renamed files blue, added green, untracked brown, deleted
  red and struck through, conflicted red and bold, ignored gray and dimmed. Folders containing
  changes are colored too, and everything inside an ignored folder is dimmed. Hover a row for
  its state.
- **Branch in the status bar**: `⎇ main* ↑2 ↓1` is the branch, `*` for uncommitted changes, and commits ahead of / behind its upstream. A long name is cut short with an ellipsis (hover for
  the whole name); the counts always stay visible. A detached
  `HEAD` shows its commit. Outside a repository nothing is shown. If Git cannot be used (not
  installed, older than 2.25, or refusing the folder) nothing is shown either; the reason is
  written to the developer console.

- **Change markers** beside the line numbers show how the file differs from its last commit:
  a green bar for added lines, a blue bar for changed lines, a small red triangle where lines
  were deleted. They update as you type. **Click** a bar to see the old text, with **Rollback**
  (puts the old lines back as an ordinary, undoable edit) and **Show Diff**. **Go → Next /
  Previous Change** (Cmd+Option+Down / Up) jumps between changes. Staging does not hide
  changes; a file that is staged but not committed yet is all green; untracked and conflicted
  files have no markers.

- **Commit panel** (Cmd+K, or the third button on the activity bar, which shows the number of
  changed files; only in a repository): changes are listed as _Changes_ (ticked) and
  _Unversioned Files_ (not ticked), with _Merge Conflicts_ on top. Tick what to commit, type a
  message (Cmd+Enter commits) and press **Commit**. Only the ticked files go into the commit;
  anything else you had staged stays staged. _Amend last commit_ loads the last message. If a
  hook rejects the commit, its output is shown and your message is kept. The message is kept
  per repository as a draft. Right-click a file for **Show Diff** (the last commit against the
  file, which you can edit), **Open** and **Rollback** (asks first; refused while the file has
  unsaved edits). A conflicted file offers **Resolve…** (the three-way merge; applying saves
  and stages the file) and **Mark as Resolved**. While a merge is in progress the button reads
  _Commit Merge_ and commits everything staged.

- **Context menus** carry the Git entries that apply to what you clicked. In the file tree and
  the editor: Show History / Show Folder History, Compare with Last Commit (modified files),
  Compare with Branch…, Annotate with Git Blame (editor), Resolve Conflicts… (conflicted
  files), Commit File… / Commit Directory… (opens the commit panel with just that ticked), Add
  to Git (untracked) and Rollback… (changed). Ignored files and folders outside a repository
  get none; a file that is only staged gets no history entries (it has none yet). The commit
  panel's menu adds Show History and Compare with Branch….
- **Branches** (click the branch in the status bar, or Cmd+Option+B): local branches, then
  remote ones that have no local twin. Pick one for **Checkout** (asks whether to carry
  uncommitted changes over or stash them first), **New Branch from Here…**, **Rename…**,
  **Delete** (asks again for a branch with unmerged commits), **Merge into Current**,
  **Rebase Current onto This** and **Compare with Current** (the files that differ, each
  opening a diff). Merge and rebase conflicts are resolved in the commit panel.
- **Git menu**: Fetch, Pull (your own `pull.rebase` setting applies), Push… (lists the commits
  that will go out; a branch without an upstream is published to `origin`; a rejected push
  offers to pull first), Cancel, Stash Changes… / Unstash Changes… (pop or apply), and Abort
  Merge or Rebase…. While a fetch, pull or push runs the status bar says so, with Git's
  progress; click it to cancel.
- **Git Log** (_Git → Show Log…_) opens its own view over the editor, in the manner of
  JetBrains' Git tool window. A table of commits (branch, remote and tag labels, subject,
  author, age) fills the top, 100 more loading as you scroll. Colored branch tracks run down
  its left side, showing where branches start and merge (a ring marks a merge commit); "All
  branches" shows every branch side by side. While
  filtering by text or author, each commit is joined to its nearest ancestors that match. Below it, the selected commit's
  changed files are on the left and its full message, author, date and parents on the right.
  Filter by message text, author, or branch (current, all, or any). Double-click a file for its
  diff against the commit's first parent (merge commits too). Right-click a commit for Copy
  Hash, Copy Message and New Branch from Here…; right-click a file for Show Diff, Compare with
  Local, Open This Version, Open Local File, Show History for File and Copy Path. ↑/↓/Page keys move; Enter (or
  →) opens a commit's only file, or moves to its file list, where ↑/↓ and Enter work the same
  and ← goes back. Esc clears a search field, otherwise closes.
- **File and folder history** (_Show History_ in the editor's and the file tree's right-click
  menus, or _Git → Show File History…_): the same view limited to one file, following renames,
  or to a folder. The file is in bold in each commit's file list; double-click a commit, or
  press Enter, to see its change to that file; _Compare with Local_ puts the old version beside
  the file you are editing. **Compare → With Branch… / With Revision…** compare the active file
  with another version.
- **Open This Version** (right-click a file of a commit in the log) shows the file as it was in
  a read-only tab named `name.ts @ 1a2b3c4`. The tab comes back after a restart; **Save As**
  writes a copy and opens it.
- **Blame** (_Git → Toggle Blame_): a gutter beside the line numbers with the author and date of
  each line, shaded by age. Hover for the commit message, click for the commit's actions. It
  blames the text in the editor, so lines you typed read "Not Committed Yet".

Jot runs the `git` command, so your own Git config, SSH keys and credential helpers apply.
When an HTTPS remote needs a user name or password that no credential helper has, Jot asks
for it (Git's helper, if you have one, saves it; Jot does not). A passphrase for an SSH key is
not asked for: load the key into your SSH agent.
It never waits for a terminal prompt (`GIT_TERMINAL_PROMPT=0`) and never takes the index lock
for status reads (`GIT_OPTIONAL_LOCKS=0`), so it does not get in the way of Git in a terminal.
The status refreshes on start, when a file is saved and when the window gets focus.

The plan is in [`docs/plans/git.md`](docs/plans/git.md); how to test all of this by hand,
with throwaway repositories from `scripts/git-fixtures.sh`, is in
[`docs/plans/git-e2e.md`](docs/plans/git-e2e.md).

### Keyboard shortcuts

**Jot → Keymap…** picks whose shortcuts to use: Jot's own, VS Code, JetBrains or Sublime Text
(macOS defaults). The shortcuts named elsewhere in this file are Jot's own. `keys` in
`settings.json` changes single ones; `""` removes one:

```json
"keymap": "jetbrains",
"keys": { "toggle_minimap": "Cmd+Alt+M", "go_to_line": "Ctrl+G", "git_log": "" }
```

Command ids are those of `src/commands.ts`. A shortcut needs Cmd, Ctrl or Alt, or is a function
key. Two-step shortcuts (such as Sublime's Cmd+K Cmd+B) are not supported: such commands keep
Jot's keys. The presets also set a few editing keys, such as duplicating and moving lines;
`keys` does not change those.

### Settings

**Jot → Settings…** (Cmd+,) opens `settings.json` in a tab; saving it applies the changes.
The word wrap menu command updates the same file; zoom is kept with each window instead.

| Setting        | Default     | Values                                                    |
| -------------- | ----------- | --------------------------------------------------------- |
| `fontSize`     | `14`        | 8–40                                                      |
| `fontFamily`   | `""`        | any CSS font family; empty uses the system monospace font |
| `lineHeight`   | `1.5`       | 1–3                                                       |
| `wordWrap`     | `false`     | `true` / `false`                                          |
| `tabSize`      | `4`         | 1–16                                                      |
| `insertSpaces` | `true`      | `true` indents with spaces, `false` with tabs             |
| `lineNumbers`  | `true`      | `true` / `false`                                          |
| `theme`        | `"system"`  | `"system"`, `"light"` or `"dark"`                         |
| `minimap`      | `true`      | `true` / `false`                                          |
| `keymap`       | `"default"` | `"default"`, `"vscode"`, `"jetbrains"` or `"sublime"`     |
| `keys`         | `{}`        | your own shortcuts: command to keys                       |

Invalid values are reported and replaced by their defaults. If the file is not valid JSON, the
previous settings stay in effect and menu commands will not overwrite it until it is fixed.

## Development

Prerequisites: Node 22+, Rust (stable, via rustup) and the
[Tauri prerequisites](https://tauri.app/start/prerequisites/) for your OS. The scripts below
check for all of these and tell you how to fix anything missing.

### Quick start

```sh
scripts/setup.sh --install-rust   # install dependencies (and Rust, if missing)
scripts/dev.sh                    # run the app with hot reload
```

### Scripts

Routine tasks are automated by the bash scripts in [`scripts/`](scripts). Run them from
anywhere; each prints its full usage with `--help`. They work with the bash 3.2 that ships with
macOS, find a rustup-installed Rust even if it is not on your `PATH`, and stop at the first
error with a non-zero exit code.

| Script                    | What it does                                                                                                                                                                                                                                                                                     |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `scripts/doctor.sh`       | Checks the environment: OS build tools, Node 22+, Rust with clippy and rustfmt, installed packages, versions in sync. Prints a fix for each problem.                                                                                                                                             |
| `scripts/setup.sh`        | Installs npm packages exactly as locked, the Rust components and crates, then runs `doctor.sh`. `--install-rust` installs Rust if it is missing; `--update` upgrades dependencies and rewrites the lock files.                                                                                   |
| `scripts/dev.sh`          | Runs the app in development mode: hot-reloaded frontend, backend rebuilt on change. Arguments after `--` go to `tauri dev`.                                                                                                                                                                      |
| `scripts/check.sh`        | Runs everything CI runs and prints a summary: type-check, ESLint, Prettier and rustfmt, frontend tests, clippy, Rust tests, shellcheck, layout checks in WebKit. `--fix` applies automatic fixes first, `--skip-rust` skips the Rust checks, `--fail-fast` stops at the first failure.           |
| `scripts/build.sh`        | Builds the optimized app for local use (`Jot.app` on macOS). `--debug` for a faster unoptimized build, `--target <triple>` to cross-compile.                                                                                                                                                     |
| `scripts/run.sh`          | Runs the built app, building it first if needed. `--rebuild`, `--debug`, and `--foreground` (attach to the terminal and show log output).                                                                                                                                                        |
| `scripts/package.sh`      | Runs the checks, then builds installers into `release/<version>/` with a `SHA256SUMS` file: `.dmg` and a zipped `.app` on macOS, `.deb`/`.rpm`/`.AppImage` on Linux, `.msi`/`.exe` on Windows. `--universal` builds one macOS app for Apple Silicon and Intel; `--skip-checks` skips the checks. |
| `scripts/logs.sh`         | Shows the app's log. `-f` to follow, `-n <lines>`, `--path` to print the log directory.                                                                                                                                                                                                          |
| `scripts/bump-version.sh` | Sets the version in all five files that record it. Takes `major`, `minor`, `patch` or an explicit `x.y.z`.                                                                                                                                                                                       |
| `scripts/clean.sh`        | Deletes build outputs (`dist/`, `release/`, `src-tauri/target.noindex/`). `--deps` also removes `node_modules/`, `--session` deletes the saved session (asks first: it holds unsaved text), `--logs` deletes logs, `--all` does everything. `--dry-run` shows what would be deleted.             |

### Common workflows

```sh
# Before committing
scripts/check.sh --fix

# Try the real optimized app, then watch its log
scripts/run.sh --rebuild
scripts/logs.sh -f

# Test a first launch with no saved session
scripts/clean.sh --session && scripts/run.sh

# Cut a release
scripts/bump-version.sh minor
scripts/package.sh                # -> release/<version>/
git commit -am "Release <version>" && git tag v<version>

# Something is broken after pulling changes
scripts/doctor.sh
scripts/clean.sh --deps && scripts/setup.sh
```

### Distribution notes

- **macOS signing.** `package.sh` produces an unsigned app unless Tauri's signing
  environment variables are set (`APPLE_SIGNING_IDENTITY`, plus `APPLE_ID`, `APPLE_PASSWORD`
  and `APPLE_TEAM_ID` for notarization); see
  [Tauri's guide](https://tauri.app/distribute/sign/macos/). Other Macs block an unsigned app
  until it is allowed in System Settings → Privacy & Security.
- **Other platforms.** Each OS builds its own packages, so run `package.sh` on that OS. CI
  does this on every push to `main` and uploads the packages as build artifacts.

### npm scripts

The scripts above cover everything, but the underlying npm scripts also work: `npm run app`
(dev mode), `npm test`, `npm run test:watch`, `npm run lint`, `npm run typecheck`,
`npm run format`, `npm run rust:test`, `npm run rust:lint`, and `npm run check` (runs
`scripts/check.sh`).

**Layout checks** (`ui-checks/`) run the real interface in Playwright's WebKit, with only the
Tauri backend faked, and measure where things are. Install the browser once with
`npx playwright install webkit`; `npm run ui` runs them alone.

## Architecture

```
src/                     Frontend (TypeScript)
  main.ts                Composition root: builds adapters, wires them into the controllers
  ports.ts               Interfaces the controllers depend on (backend, dialogs, editor, UI)
  app.ts                 One window: tabs, open/save, session persistence, changes on disk
  workspace.ts           Open folder, sidebar, Go to File, Find in Files, external opens
  compare.ts             What to compare or merge, and applying the outcome
  preferences.ts         Loading, applying and updating settings.json
  commands.ts            Every command id and title (shared with the native menu)
  git.ts                 Git state for the window's folder: refreshes, tree colors, branch
  gitcontext.ts          The latest status and absolute ↔ repository-relative paths, for menus
  changes.ts             Which committed text each open tab's change markers compare with
  commit.ts              The commit panel: file list, message, commit, rollback, conflicts
  branches.ts            The branch popup and its actions; stash and unstash
  remote.ts              Fetch, pull and push, one at a time, with progress and cancel
  history.ts             Opening the log and file history; comparing with branches and revisions
  gitlog.ts              The log view's controller: commits, filters, a commit's files, menus
  handlers.ts            What each command does
  menus.ts               What the file tree and editor context menus offer
  core/                  Pure logic, no DOM or Tauri imports, fully unit-tested
    tabs.ts              Tab list and active-tab rules
    persister.ts         Coalesced, ordered writes of the session to the backend
    disk.ts              Classifying a file's state on disk (changed, deleted, ...)
    fuzzy.ts             Fuzzy matching and ranking for the pickers
    linediff.ts          Line diff (Myers), also for ignoring whitespace and aligning panes
    dircompare.ts        Describing folder comparison results
    gitstatus.ts         Git status codes to tree states, folding to folders, branch label
    loggraph.ts          Branch tracks for the Git log: a column per commit, lines per row
    repopath.ts          Absolute paths ↔ Git's repository-relative ones (Windows too)
    changes.ts           Changed line regions against a base text, and rolling one back
    treeselection.ts     Finder-style multiple selection in the file tree
    fileicons.ts         File tree icon for each kind of file
    merge3.ts            Three-way merge: one-sided changes vs conflicts
    conflicts.ts         Reading Git conflict markers
    settings.ts          Settings schema, validation and defaults
    text.ts              Line endings, minimal text diffs, paths, error messages
    types.ts             Data shapes shared with the Rust backend
  platform/              Tauri adapters: IPC commands, dialogs, window and app events
  ui/                    DOM: CodeMirror host, tab bar, sidebar, picker, status bar,
                         icons, diff views (two and three files), merge view, folder
                         comparison list
  testing/fakes.ts       In-memory fakes of the ports for controller tests
scripts/                 Developer scripts (bash); see Development above
src-tauri/src/           Backend (Rust)
  lib.rs                 App setup, plugins, window/exit/open event routing
  commands.rs            IPC commands (thin; blocking I/O off the async runtime)
  session.rs             A window's session store: manifest + per-tab unsaved buffers
  windows.rs             Windows: which are open, closed, or folder workspaces; creating them
  dock.rs                The Dock icon's menu (macOS; the only module allowed `unsafe`)
  files.rs               Reading in any encoding or as bytes, size limits and file times; atomic writes
  encoding.rs            Detecting, decoding and encoding text; bytes for binary files
  recent.rs              The recently opened folders behind File → Open Recent
  workspace.rs           Folder listing for the tree and Go to File (honours .gitignore)
  search.rs              Find in Files
  launch.rs              Files handed to the app before the UI is ready
  cli.rs                 The `jot` command line (open, diff, merge)
  ipc.rs                 Socket between the command line and the running app
  git/                   The `git` command: runner (one `Git` builder for every call: time
                         limits, per-repository cancel, user values after
                         `--end-of-options`, no console window on Windows), status parsing, commit and rollback, branches and
                         remotes, log and blame, and `askpass` (Jot's binary asking the window for a password)
  prompts.rs             Progress lines and password questions of fetch, pull and push
  dircompare.rs          Comparing two or three folders: which files differ or are missing
  lifecycle.rs           Close and quit handshakes: windows save before they go away
  menu.rs                Native menu bar
  error.rs               Error type, serialized to the frontend as { kind, message }
```

The controllers (`App`, `Workspace`, `Preferences`) talk to the outside world only through the
interfaces in `ports.ts`, so their behaviour is tested with the fakes in `src/testing/`. The
editor keeps one `EditorState` per tab, so undo history and cursor position survive tab
switches. A test checks that every native menu item has a matching command, so the menu, the
shortcuts and the command palette cannot drift apart.

### How the session survives

- **Continuous persistence.** Each edit marks the tab for saving; at most 300 ms later its
  unsaved text is written to `buffers/<tab id>.txt` and the tab list to `manifest.json`, in
  that order. Continuous typing does not postpone writes, so a crash loses at most ~300 ms.
- **Location.** `~/Library/Application Support/dev.jot.editor/session/` on macOS (the platform
  app-data directory elsewhere): `windows.json` lists open and closed windows and folder
  workspaces, and `windows/<id>/` holds each window's manifest and buffers. A session from
  before multiple windows is converted into a first window automatically.
- **Atomic writes.** Files are written to a temp file, synced, then renamed into place, so a
  file on disk is never half-written. Saving a user file keeps its permissions and follows
  symlinks.
- **Close and quit handshakes.** Before a window closes, or Jot quits from its own Quit
  command (Cmd+Q) or by closing the last window, the backend asks each affected window to
  save; each confirms with `window_flushed`, and a 3 s timeout guarantees progress. Quitting
  from the Dock or logging out exits immediately (Tauri offers no hook there); the
  continuous persistence above means at most the last ~300 ms of typing is at risk.
- **Restore.** Clean tabs are re-read from disk (and dropped if the file is gone); dirty tabs
  come from their buffer. A corrupt or newer-version manifest is moved aside, never
  overwritten, and any unsaved buffers are recovered as Untitled tabs.
- Line endings are detected per file and preserved on save.

## Known limitations / next steps

- Text files up to 64 MB and binary files up to 16 MB. Git change markers and blame compare
  text, so blame shows every line of a non-UTF-8 file as changed. EBCDIC is not supported.
- One folder per window; the same file open in two windows is not kept in sync between them.
- `jot diff` / `jot merge` from the command line are not available on Windows yet.
- No language-server features (go to definition, diagnostics).
- Release work for other platforms: code signing and notarization (macOS), installers and
  signing (Windows), AppImage/deb testing (Linux), auto-update, and a single-instance lock so
  `jot file` reuses the running app on Linux and Windows.
