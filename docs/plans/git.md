# Git support: plan

Status: all five levels are implemented, with the deviations listed under
"Implemented differently" at the end. Testing: [`git-e2e.md`](git-e2e.md). Five levels, each usable on its own and each
building on the ones before. Sizes are relative to what Jot already has (S ≈ the sidebar
resize work, M ≈ multiple selection plus folder comparison, L ≈ the diff/merge work).

| Level | What the user gets                                       | Size | Depends on |
| ----- | -------------------------------------------------------- | ---- | ---------- |
| 0     | Shared foundation (no visible feature)                   | S    | –          |
| 1     | Status colors in the file tree, branch in the status bar | S    | 0          |
| 2     | Change markers beside line numbers, per-change actions   | M    | 0          |
| 3     | Commit panel: stage, unstage, roll back, commit, amend   | L    | 0, 1       |
| 4     | Branches, fetch, pull, push                              | M    | 0, 1       |
| 5     | History, blame, comparing any two versions               | L    | 0, 2       |

Suggested order: 0 → 1 → 2 → 3 → 4 → 5. Levels 2 and 4 can swap.

## Principles (all levels)

- **Use the `git` command**, as `src-tauri/src/git.rs` already does, not a Git library.
  Users get their own config, SSH keys, credential helpers, hooks, `.gitattributes`
  filters and LFS for free, and behaviour matches the terminal.
- **Parse machine-readable output only**: `--porcelain=v2 -z`, `-z` for paths,
  `--format` with explicit separators. Never parse text meant for humans.
- **Never block the UI**: every Git call runs off the main thread (`blocking` in
  `commands.rs`), with a timeout. Long operations (fetch, pull, push) report progress and
  can be cancelled.
- **Never lose text**: actions that change files (rollback, checkout, pull) refuse to touch
  a file that has unsaved edits in a tab, or ask first. Tabs then reload through the existing
  disk-change path (`App.checkDisk`).
- **Ports and fakes as before**: the frontend talks to a `Git` port; controllers are tested
  with a fake; the Rust side is tested against real temporary repositories (as
  `git.rs` tests do now).
- **Degrade quietly**: no Git installed, or a folder that is not a repository, means the
  Git features are simply absent, with no error dialogs.

## Level 0 — Foundation

Not visible to users; makes every later level cheaper and safer.

**Backend** (`src-tauri/src/git/`, turning `git.rs` into a module folder):

- `runner.rs`: one place that runs Git.
  - Finding the executable. Apps started from Finder get a minimal `PATH`, so Homebrew's
    Git is not found. Search `PATH`, then `/opt/homebrew/bin`, `/usr/local/bin`, `/usr/bin`.
    `/usr/bin/git` is Apple's stub; on a Mac without the Command Line Tools it pops up an
    install dialog, so check `xcode-select -p` before using it.
  - Environment:
    - `GIT_TERMINAL_PROMPT=0`: fail instead of waiting on a password prompt nobody sees.
    - `GIT_OPTIONAL_LOCKS=0`: status refreshes must not fight the user's own `git` in a
      terminal.
    - `LC_ALL=C`: stable error text.
  - Timeout, and a cancellation handle for long commands.
  - Errors keep Git's stderr, shown to the user as is.
- `repo.rs`: `Repository::discover(path)` gives the top level (`rev-parse --show-toplevel`),
  the Git directory, and whether it is a bare repository or a worktree. It is cached per
  folder window.
- A `git_info(folder)` command: is it a repository, its top level, and the Git version.
  Require Git ≥ 2.25 for `status --porcelain=v2`; older versions are reported and the
  features stay off.

**Frontend**:

- `ports.ts`: a `Git` port (grows level by level).
- `platform/tauri.ts`: its adapter.
- `testing/fakes.ts`: `FakeGit` holding a scripted repository state.

**Refresh model**:

- Events that trigger a refresh: window focus (already there), file saved (already there),
  the sidebar's refresh, and any Git action Jot itself performs.
- File-system watching of `.git/index` and `.git/HEAD` is a later improvement (it needs the
  `notify` crate). It only helps when Git changes are made outside Jot while Jot is focused.
- Debounce: at most one status run at a time; a request during a run queues one more.

**Tests**:

- Runner: missing executable, timeout, stderr surfaced, non-UTF-8 output.
- Discovery: repository, subfolder, worktree, not a repository, bare repository.

## Level 1 — Status in the file tree and status bar

**User sees**:

- File names colored by state, like JetBrains:
  - modified: blue
  - added/staged new: green
  - untracked: red-brown
  - ignored: gray, dimmed
  - conflicted: red, bold
  - deleted: listed in the commit panel only (level 3)
- Folders containing changes get a subtle color or dot.
- Status bar, right side: ` main` plus `↑2 ↓1` when ahead/behind its upstream. A dirty marker
  appears when there are uncommitted changes. Clicking it opens the branch popup (level 4);
  until then it is just a label.
- Tooltip on a tree row: "Modified", "Untracked", and so on.

**Backend**:

- `status.rs` runs `git status --porcelain=v2 -z --branch --untracked-files=all` and parses:
  - the branch header (name, detached `HEAD`, upstream, ahead/behind);
  - ordinary, renamed/copied, unmerged, untracked and ignored entries.
- Ignored files come from `--ignored=matching`, so their folders are reported without
  listing every file under them.
- Command `git_status(folder) -> GitStatus { branch, files: [{ path, index, worktree,
conflicted, renamedFrom? }], truncated }`, capped at 20,000 entries.

**Frontend**:

- `core/gitstatus.ts`, pure and tested:
  - maps porcelain codes to one display state per file;
  - folds states up to parent folders;
  - formats the branch label.
- `ui/sidebar.ts`: rows get `data-git-state`; CSS colors per theme (new `--git-*`
  variables in both themes).
- `ui/statusbar.ts`: a branch segment.
- A new `GitController` (`src/git.ts`) owns refreshes and pushes state to the tree and the
  status bar.

**Edge cases**:

- Huge repositories: cap and say so; refreshes are skipped while one is running.
- Submodules: shown as a folder state; their contents are not listed.
- Case-only renames on macOS.
- Paths with spaces or Unicode: everything uses `-z`.
- A folder opened inside a repository (not at its root): paths are relative to the top
  level, so they must be mapped to the opened folder.

**Tests**:

- Parser fixtures for every porcelain v2 line kind.
- A real repository with each state.
- Folding up to folders.

**Size**: S.

## Level 2 — Change markers in the editor

**User sees**:

- Beside the line numbers, a thin bar shows how the file differs from Git:
  - green: added lines
  - blue: changed lines
  - small red triangle: deleted lines
- The markers update as you type, against the last commit (`HEAD`), as in JetBrains. _(Changed
  from the first draft, which compared against the index: that hid changes as soon as they
  were staged, and made Show Diff differ from the markers.)_
- Clicking a marker opens a small popup with:
  - the old text, with word-level highlights;
  - **Rollback** (puts the old lines back as an ordinary, undoable edit);
  - **Show Diff** (the existing Compare with Last Commit, scrolled to the change);
  - previous/next change.
- Go → Next Change / Previous Change (⌥⌘↓ / ⌥⌘↑) step through the changes.

**Backend**:

- `git_base_text(path)`: `git show HEAD:path`. _(Implemented without `cat-file --filters`: the
  editor normalizes line endings, and LFS or ident filters are rare enough to skip for now.)_
- Rules for special files:
  - a file staged but not committed: everything is "added" (the base is empty);
  - an untracked file: no markers;
  - a conflicted file: no markers (the merge view handles it).
- `.gitattributes` text filters: use `git cat-file --filters` so the comparison is against
  what the working file would look like.

**Frontend**:

- `ui/changegutter.ts`: a CodeMirror gutter plus a `StateField` holding the base text.
  - Changes come from `lineChanges` in `core/linediff.ts` (already written).
  - Recomputed on edits, debounced to about 150 ms.
  - Line endings are normalized as the editor already does.
- The base text is fetched when a tab opens, after it is saved, and after a Git refresh
  reports the file changed in the index. It is cached per tab.
- The popup is built with a CodeMirror `showTooltip`.

**Edge cases**:

- Very large files: above about 10,000 changed lines, show no markers and say so in the
  status bar.
- Files outside the folder, or in another repository: look up their own repository.
- A file renamed in the index.

**Tests**:

- Mapping changes to added/modified/deleted ranges, as a pure function.
- Rollback of each kind restores the base text exactly.
- Base-text rules (new, untracked, conflicted, filtered) against real repositories.

**Size**: M.

## Level 3 — Commit panel

**User sees**: a third sidebar view, **Commit** (⌘K), next to Files and Search. Its
activity-bar icon shows a count of changed files.

- **Changes**: files grouped by folder, or as a flat list, with status letters.
  - The checkbox on a file decides whether it is in the commit. This is JetBrains'
    model: the index is an implementation detail.
  - Optionally, a "Staging area" mode shows Staged and Unstaged lists for people who think
    in terms of the index.
- **Unversioned files**: a separate group, unchecked by default.
- Double-click a file to see its diff, using the diff view: index or `HEAD` on the left,
  the working file on the right, which is editable.
- Right-click menu on a file:
  - Show Diff
  - Rollback (with confirmation; refused while the tab has unsaved edits)
  - Add to `.gitignore`
  - Delete (untracked files)
  - Open
- **Message box**:
  - Remembers a draft per repository.
  - Shows a subject-line length guide at 50 and 72 characters.
  - Offers recent messages (↑ in an empty box).
- **Buttons**:
  - **Commit** (⌘↩).
  - **Amend** checkbox, which loads the last message.
  - **Commit and Push…**, once level 4 exists.
- **Conflicts**: conflicted files are listed first with "Resolve…", which opens the
  existing three-way merge with base/ours/theirs from `git show :1:/:2:/:3:path`. On Apply,
  Jot writes the file and runs `git add` on it.
- **Hooks**: pre-commit and commit-msg hook output is shown in a panel. A failing hook keeps
  the message.

**Backend** (`commit.rs`, `index.rs`):

| Action                          | Git command                                                                                            |
| ------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Stage                           | `git add -- paths`                                                                                     |
| Unstage                         | `git restore --staged -- paths` (or `rm --cached` before the first commit)                             |
| Roll back a tracked file        | `git restore --source=HEAD --staged --worktree -- paths`                                               |
| Roll back an untracked file     | delete it (to the Trash on macOS)                                                                      |
| Commit                          | `git commit -F <message file>`, adding `--amend` and `--only -- paths` when not everything is included |
| Stage-version texts (conflicts) | `git show :1:path`, `:2:path`, `:3:path`                                                               |

- The message goes through a temp file to avoid quoting and length limits.
- Commit identity: if `user.name`/`user.email` are missing, Git's error says so, and the
  panel offers to set them for this repository.
- Commit signing (GPG/SSH) works automatically if configured. Pinentry needs a GUI pinentry
  on macOS; document it.

**Frontend**:

- `src/commitpanel.ts` (controller, testable).
- `ui/commitview.ts` (DOM).
- `core/changelist.ts`: grouping and the include/exclude model, which survives refreshes.
- Sidebar gains the `commit` view (`SidebarView` type, activity bar, session state).
- Commands for the menu and palette: Commit…, Rollback…, Show Diff, Resolve Conflicts.

**Edge cases**:

- Partially staged files: the file is included whole (as JetBrains does by default), and
  the diff shows the full change.
- A repository with no commits yet.
- A detached `HEAD`: warn before committing.
- A merge or rebase in progress: the panel shows it, with Continue/Abort buttons, and the
  commit becomes the merge commit.
- Very many changed files: the list renders only the rows on screen.

**Tests**:

- Controller with `FakeGit`: include/exclude, amend loads the message, conflicts first,
  rollback refused with unsaved edits.
- Rust: every action against real repositories, including the first commit, a merge in
  progress, a failing hook and a missing identity.

**Size**: L. This is the biggest win for daily use.

## Level 4 — Branches and remotes

**User sees**:

- **Branch popup**: click the branch in the status bar, or ⌥⌘B.
  - Lists recent, local and remote branches, with fuzzy search (the existing picker).
  - Actions on a branch: Checkout, New Branch from Here…, Rename…, Delete, Merge into
    Current, Rebase Current onto, Compare with Current.
  - Checkout with uncommitted changes asks: carry them over (Git's default), stash them
    first, or cancel.
- **Fetch / Pull / Push** in the Git menu and the commit panel.
  - Push shows the commits about to go out, and offers to set the upstream for new
    branches.
  - Pull defaults to the user's `pull.rebase` setting.
  - Conflicts from pull, merge or rebase show up in the commit panel's conflict list
    (level 3).
- **Progress**: a status-bar indicator and a Cancel action, with Git's progress lines shown.
- **Stash**: Stash Changes… (with a message) and Unstash… (a list, then apply or pop).

**Backend**:

- `branches.rs`: `for-each-ref --format=…` for the list; `switch`, `branch`, `merge`,
  `rebase`, `stash` for the actions.
- `remote.rs`: `fetch`/`pull`/`push --porcelain --progress`. Progress is streamed from
  stderr to the window through events; cancellation kills the process.
- **Credentials**: with `GIT_TERMINAL_PROMPT=0`, HTTPS without a credential helper fails
  with a clear message. On macOS the `osxkeychain` helper is usually configured; SSH uses
  the user's agent.
  - A later option is `GIT_ASKPASS` pointing at a tiny helper that asks Jot for a username
    and password.

**Frontend**:

- `ui/branchpopup.ts`, reusing `Picker`.
- Progress segment in `ui/statusbar.ts`.
- `src/remote.ts` controller.

**Edge cases**:

- Detached `HEAD`; branches with slashes; a branch checked out in another worktree.
- A push rejected as non-fast-forward: offer Pull then Push.
- Pre-push hooks.
- Network timeouts: no hard timeout for fetch/pull/push, but always cancellable.

**Tests**:

- Rust: branch list parsing; checkout with changes; push/pull against a local bare
  repository used as the remote (no network in tests).
- Frontend: popup actions, the uncommitted-changes question, progress lifecycle.

**Size**: M.

## Level 5 — History, blame, comparing versions

**User sees**:

- **File history** (right-click in the editor or tree → Show History): the commits that
  touched the file, following renames.
  - Selecting one shows its change to the file in the diff view.
  - Actions: Compare with Current, Open This Version (read-only tab), Copy Commit Hash.
- **Repository log**: a bottom or sidebar panel listing commits, filterable by text,
  author, path and branch.
  - Selecting a commit shows its files; double-click shows a file's diff.
  - A branch graph is optional and should come last; it is the most work for the least
    daily value.
- **Blame** (Annotate): a gutter beside the line numbers with author and date per line,
  colored by age.
  - Hover shows the commit message.
  - Click selects the commit in the log.
  - Kept up to date as you type (`git blame --contents -`), marking changed lines as "not
    committed yet".
- **Compare**:
  - Compare with Branch… (current file against another branch).
  - Compare with Revision… (any commit).
  - Two commits from the log against each other, file by file. This reuses the folder
    comparison list, fed from `git diff --name-status`.

**Backend**:

- `log.rs`: `git log --format=<fields separated by \x1f, records by \x1e> -z --name-status`,
  paged (200 at a time), with `--follow` for a single file.
- `blame.rs`: `git blame --porcelain --contents -` with the editor's text on stdin.
- Commands: `git_log(query, page)`, `git_show_file(rev, path)`, `git_blame(path, text)`,
  `git_diff_names(revA, revB)`.

**Frontend**:

- `ui/logview.ts`, with virtualized rows for long histories.
- `ui/blamegutter.ts`.
- `src/history.ts` controller.
- Read-only "revision tabs": a tab kind with a path plus a revision, never saved, shown as
  `name.ts @ 1a2b3c4`. This needs a small extension to `TabList` and the session manifest,
  which must not restore them, or restores them from Git.

**Edge cases**:

- Renames across history; merge commits (diff against the first parent).
- Shallow clones.
- Binary files: say so instead of diffing.
- Blame on files over about 50k lines: on demand only.

**Tests**:

- Log and blame parsers with fixtures, including tricky messages (multi-line, Unicode, the
  separator characters).
- Paging.
- Real repositories with renames and merges.

**Size**: L (more than L with the branch graph).

## Cross-cutting

- **Menu**: a top-level **Git** menu, shown only in windows whose folder is a repository.
  Every action is also a command-palette entry (command ids shared with `menu.rs`, as now).
- **Settings** (`settings.json`):
  - `git.enabled`
  - `git.path`
  - `git.showIgnored`
  - `git.autoFetchMinutes` (off by default)
  - `git.commit.useStagingArea`
- **Windows/Linux**: nothing here is macOS-specific except the Git lookup (Level 0) and
  moving files to the Trash. Windows needs `git.exe` discovery (`where git`, Git for Windows
  default paths) and CRLF care.
- **Performance budget**: a status refresh under 100 ms on a 10k-file repository; never
  more than one Git process per window at a time for background refreshes.
- **README**: a "Git" section per level; architecture entries for the new modules.

## Open questions

1. Commit model: JetBrains-style checkboxes (index hidden), or explicit staging like VS
   Code? The plan defaults to checkboxes, with an optional staging-area mode.
2. Where the log lives: a bottom panel (Jot has none yet, so it is new layout work) or a
   sidebar view (narrow, but no new layout)?
3. Auto-fetch in the background: off, or every N minutes?
4. Should Jot ever ask for HTTPS passwords itself (`GIT_ASKPASS`), or rely on credential
   helpers and SSH keys only?

## Implemented differently

What shipped differs from the plan above in these ways:

- **Log**: its own full-width view over the editor (a table of commits, with the selected
  commit's files and message below), opened by Show Log…, Show File History… and the context
  menus' history entries. It is not a bottom or sidebar panel. Branch tracks are drawn beside
  the commits (one SVG per row, laid out in `core/loggraph.ts`); while filtering by text or
  author each commit is joined to its nearest matching ancestors (`history.rs`). A file's
  history (followed across renames) is one track.
  Rows are plain DOM, loaded 100 at a time, not virtualized.
- **Revision tabs**: opened from a commit's file in the log ("Open This Version"), not from
  a file-history menu of their own. The session keeps the commit and path, and reads the text
  from Git again.
- **Fetch/Pull/Push progress**: the latest progress line in the status bar, with
  click-to-cancel. Cancel stops the operation of that window's repository only.
- **Passwords**: Jot's own binary is `GIT_ASKPASS` (`git/askpass.rs`); it asks the window over
  a loopback connection proved by a one-time token. A user's own `GIT_ASKPASS` or
  `core.askPass` is left in place. SSH passphrases are not asked for.
- **Git menu**: always present, not only in repositories (the native menu is not per window).
- **Blame**: refreshed 600 ms after typing stops by running `git blame --contents -` again;
  there is no size cut-off yet.
- **Commit panel**: no virtualized rows (the list is plain DOM), no "set identity" helper, no
  detached-HEAD warning before committing.
- **Settings**: none of the `git.*` settings exist yet.
