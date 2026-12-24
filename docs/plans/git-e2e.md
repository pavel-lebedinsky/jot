# Git: end-to-end testing plan

What the automated tests cover, and what only a person (or a driven app) can check.

## What is already covered

| Layer                                                                       | How                                                                       | Where                                                         |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Every Git command (status, commit, rollback, branches, remotes, log, blame) | Rust tests against **real** temporary repositories, bare remotes included | `src-tauri/src/git/*.rs`                                      |
| Controllers: commit panel, branches, remote, history, change markers        | vitest with fake ports (a scripted picker, fake dialogs, a fake backend)  | `src/commit.test.ts`, `branches.test.ts`, `remote.test.ts`, … |
| Pure logic: change list, branch order, relative times, diffs                | vitest, no DOM                                                            | `src/core/*.test.ts`                                          |
| Menu ids match command ids                                                  | a test                                                                    | `src/menus.test.ts`                                           |
| The Git Log view: rendering, scrolling while loading, keys, branch selector | vitest with happy-dom, against the real controller                        | `src/ui/logview.test.ts`                                      |
| Absolute ↔ repository paths, Windows included; the git menu entries' paths  | vitest                                                                    | `src/core/repopath.test.ts`, `src/gitcontext.test.ts`         |

**Not covered by anything automatic** (the log view, commit panel and both gutters have DOM tests
in happy-dom, but nothing here can take a screenshot or lay out pages): how they look and
measure, the status bar, the sidebar's third view), CSS and colors, the native
menu and context menus, the IPC between the window and Rust (argument names such as
`includeUntracked` ↔ `include_untracked`), and Git's behaviour inside the packaged app
(`PATH` is not the shell's when started from the Dock).

That list is what this plan is for.

## Setup

1. `scripts/git-fixtures.sh` builds the scenarios below and prints their folder. It uses a fixed
   identity, ignores your own Git config and never touches your repositories.
2. Build the app (`scripts/package.sh`, open the dmg) or run `scripts/dev.sh`.
3. Back up `~/Library/Application Support/dev.jot.editor` first if you care about your session
   (tests change tabs and windows). Restore it afterwards.
4. Open the **developer console** (right-click → Inspect) to see messages such as "Git is not
   used: …".
5. Open each scenario with **File → Open Folder…** in a new window.

| Folder            | State                                                                                                                                                                            |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `work`            | 5 commits, a remote `origin.git`, one commit ahead of it, the other clone is also ahead. Modified, staged-new, renamed, deleted, untracked and ignored files. Long branch names. |
| `other`           | Second clone of the remote (to make `work` fall behind).                                                                                                                         |
| `merge-conflict`  | A merge stopped on `story.txt`.                                                                                                                                                  |
| `rebase-conflict` | A rebase stopped on `f.txt`.                                                                                                                                                     |
| `hook`            | `a.txt` modified; a pre-commit hook rejects every commit.                                                                                                                        |
| `detached`        | `HEAD` at an older commit.                                                                                                                                                       |
| `empty-repo`      | `git init`, no commits, one untracked file.                                                                                                                                      |
| `not-a-repo`      | A plain folder.                                                                                                                                                                  |
| `blame`           | `story.txt`, three lines by three authors, 900, 60 and 1 days old.                                                                                                               |

Rebuild the fixtures (a new folder) before each full pass; tests change them.

## Checklist

Each line is one action and what to see. "Terminal" means checking with `git` in a terminal
(`GIT_CONFIG_GLOBAL=/dev/null git …` in the fixture folder keeps your config out of it).

### A. Detection and display (levels 0–1)

| #   | Folder       | Do                                                                                     | Expect                                                                                                                                                                                                                                                                               |
| --- | ------------ | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A1  | `not-a-repo` | Open the folder                                                                        | No branch in the status bar, no commit button on the activity bar, tree uncolored.                                                                                                                                                                                                   |
| A2  | `work`       | Open the folder                                                                        | Status bar: `⎇ main* ↑1`. Hover shows the tooltip.                                                                                                                                                                                                                                   |
| A3  | `work`       | Look at the tree                                                                       | `src/app.ts` blue, `src/util.ts`→`helpers.ts` renamed (blue), `old.ts` red and struck through, `staged-new.ts` green, `untracked.ts` brown. `node_modules` and `debug.log` gray and dimmed; everything inside `node_modules` dimmed. `src` is tinted as a folder containing changes. |
| A4  | `work`       | Look for hidden files                                                                  | `.git`, `.gitignore`, `.hidden-note` are in the tree.                                                                                                                                                                                                                                |
| A5  | `work`       | Switch the theme (all 3)                                                               | Colors stay readable in each.                                                                                                                                                                                                                                                        |
| A6  | `work`       | Make a long branch name current (`git switch feature/a-very-long-…`), focus the window | The name is cut with an ellipsis, `↑ ↓` counts stay visible, hover shows the whole name. The window can be narrowed without overlap.                                                                                                                                                 |
| A7  | `detached`   | Open                                                                                   | The status bar shows the short commit hash, not a branch.                                                                                                                                                                                                                            |
| A8  | `empty-repo` | Open                                                                                   | A branch name (`main`), tree shows `a.txt` as untracked; no errors.                                                                                                                                                                                                                  |
| A9  | `work`       | In a terminal `git add src/untracked.ts`, click back into Jot                          | Tree color changes to added (green) within a second of focusing.                                                                                                                                                                                                                     |
| A10 | any          | Rename `git` away (`PATH=` trick, or start from a shell with no git)                   | No Git UI, no error dialog; console says "Git is not used: …".                                                                                                                                                                                                                       |
| A11 | `work`       | Start the **packaged** app from the Dock, not the terminal                             | Git still found (Dock `PATH` is minimal). If not, the console shows why.                                                                                                                                                                                                             |

### B. Change markers (level 2)

| #   | Do                                                     | Expect                                                                                           |
| --- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| B1  | `work`: open `src/app.ts`                              | Blue bar on line 3 (edited), nothing else.                                                       |
| B2  | Type a new line at the end                             | A green bar appears within ~150 ms and follows the text as lines are inserted above it.          |
| B3  | Delete a whole line                                    | A small red triangle between the lines.                                                          |
| B4  | Click a blue bar                                       | Popup with the old text, **Rollback**, **Show Diff**, ×. Escape and clicking elsewhere close it. |
| B5  | Rollback; then ⌘Z                                      | The old text is back; undo restores your edit (one undo step).                                   |
| B6  | Show Diff                                              | The diff view opens: the last commit on the left (read-only), the file on the right (editable).  |
| B7  | ⌥⌘↓ / ⌥⌘↑                                              | The cursor jumps between changes and wraps around.                                               |
| B8  | Open `src/untracked.ts` and `merge-conflict/story.txt` | No markers.                                                                                      |
| B9  | Open `src/staged-new.ts`                               | Everything is green.                                                                             |
| B10 | Open a 20k-line file and type quickly                  | Typing does not lag.                                                                             |

### C. Commit panel (level 3)

| #   | Folder / do                                                                | Expect                                                                                                                                                                   |
| --- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| C1  | `work`: ⌘K                                                                 | The sidebar shows Commit; the activity-bar button has a badge with the count. In `not-a-repo` the button is absent and ⌘K does nothing visible.                          |
| C2  | Read the list                                                              | **Changes** (ticked): `app.ts`, `helpers.ts` (renamed), `old.ts`, `staged-new.ts`. **Unversioned Files** (not ticked): `.hidden-note`, `untracked.ts`. No ignored files. |
| C3  | Untick `app.ts`, type "Partial", ⌘↩                                        | Terminal: `git show --stat` has the rename, the deletion and the new file, **not** `app.ts`. `git status`: `app.ts` still modified, `untracked.ts` still untracked.      |
| C4  | Tick `untracked.ts` only, commit                                           | It is added and committed alone.                                                                                                                                         |
| C5  | Type a message, close the window, reopen the folder                        | The draft message is back.                                                                                                                                               |
| C6  | Tick **Amend**                                                             | The last message appears, the button reads "Amend". Untick: the message goes back to what it was.                                                                        |
| C7  | Commit with an empty message                                               | The button is disabled, with the hint "Enter a commit message".                                                                                                          |
| C8  | `hook`: commit `a.txt`                                                     | The hook's output is shown in red under the box; the message is **kept**; nothing committed.                                                                             |
| C9  | `merge-conflict`: open the panel                                           | **Merge Conflicts** group on top, no checkbox; Commit is disabled: "Resolve the merge conflicts first".                                                                  |
| C10 | Double-click `story.txt` (or right-click → Resolve…)                       | The three-way merge opens. Accept both sides, Apply: the file is saved, the group disappears, the button reads **Commit Merge**.                                         |
| C11 | Commit it                                                                  | Terminal: a merge commit with two parents; `git status` clean; the status bar branch no longer shows `*`.                                                                |
| C12 | `work`: right-click `app.ts` → Show Diff                                   | Diff against the last commit; editing the right side and closing writes into the tab.                                                                                    |
| C13 | Edit `app.ts` in a tab **without saving**, then Rollback it from the panel | Refused: "has unsaved changes in a tab".                                                                                                                                 |
| C14 | Save the tab, Rollback                                                     | A confirmation; afterwards the tab shows the committed text, the row is gone.                                                                                            |
| C15 | Right-click `untracked.ts`                                                 | Only **Open**. Nothing can delete it.                                                                                                                                    |
| C16 | Select several rows with ⌘-click and ⇧-click, right-click                  | "Rollback N Files…" counts only the changed (not untracked) ones.                                                                                                        |
| C17 | `empty-repo`: tick `a.txt`, commit "First"                                 | The first commit works. Amend now loads "First".                                                                                                                         |
| C18 | `work`: make a change in the terminal while the panel is open, focus Jot   | The list updates; ticks you made are kept.                                                                                                                               |
| C19 | A repository with `user.name` unset (`git config --unset` in a copy)       | The commit fails with Git's message about identity, shown in the panel. (Known gap: no "set it for this repository" button.)                                             |
| C20 | Look at the panel in 3 themes and at the minimum sidebar width             | Rows ellipsize the directory, not the name; the form stays visible; the badge is not clipped.                                                                            |

### D. Branches, stash, remotes (level 4)

| #   | Folder / do                                                                                                                             | Expect                                                                                                                                      |
| --- | --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | `work`: click the branch in the status bar; or ⌥⌘B                                                                                      | A popup: New Branch…, `main` (current), local branches, remote branches without a local twin.                                               |
| D2  | Pick `release/1.0` → Checkout while `app.ts` is modified                                                                                | Asks: **Carry changes over** / **Stash changes first**. Carry: the branch changes, edits stay. Terminal agrees.                             |
| D3  | Same, choose Stash                                                                                                                      | The tree is clean, `git stash list` has "Before switching to …". Open tabs show the stashed (clean) text.                                   |
| D4  | Git → Unstash Changes…, pick, **Pop**                                                                                                   | The changes come back; the stash is gone. **Apply** keeps it.                                                                               |
| D5  | Checkout a branch where carrying would overwrite a change (make one in the terminal)                                                    | Git's refusal is shown in a dialog; nothing changed.                                                                                        |
| D6  | New Branch… → "feature/x"; then "bad name"                                                                                              | The first is created and checked out; the second is refused with a message.                                                                 |
| D7  | Rename, then Delete a branch; delete one with unmerged commits                                                                          | A confirm each time; the unmerged one asks again "Delete Anyway".                                                                           |
| D8  | Merge `feature/login` into `main` (it has no new commits) / a diverged branch                                                           | Confirmation, then the status bar and tree update.                                                                                          |
| D9  | Merge that conflicts                                                                                                                    | An info dialog pointing to the Commit panel (not an error); the panel shows the conflicts.                                                  |
| D10 | Git → Abort Merge or Rebase… in `merge-conflict`, then in `rebase-conflict`                                                             | A confirmation naming the operation; the state returns to normal; open tabs lose the conflict markers.                                      |
| D11 | Git → Fetch in `work`                                                                                                                   | "Fetching…" in the status bar while it runs; then `↓1` appears (the other clone's commit).                                                  |
| D12 | Git → Push… in `work` (behind the remote)                                                                                               | A list of outgoing commits; Push; rejected → "Pull first, then push again?" → Pull and Push → succeeds; `↑ ↓` are 0.                        |
| D13 | Push a new branch (no upstream)                                                                                                         | The question says `origin/<name> (new)`; afterwards the branch tracks it.                                                                   |
| D14 | Push when up to date                                                                                                                    | "Nothing to push".                                                                                                                          |
| D15 | Pull with a conflict (create one in `other`, push, change the same line in `work`)                                                      | Info about conflicts, panel shows them; resolving and committing finishes the pull.                                                         |
| D16 | Start a Push on a remote that hangs (`git remote set-url origin ssh://10.255.255.1/x`) then click the progress text or run Git → Cancel | The operation stops within a second; no error dialog; the progress text disappears.                                                         |
| D17 | A remote that needs a password over HTTPS, with no saved credential (`git config credential.helper ""`)                                 | Jot asks for the user name, then the password (hidden). Right answers: the operation works. Esc: it stops with no error dialog and no hang. |
| D18 | Start two operations at once (Fetch, then Pull)                                                                                         | "Fetching… is already running."                                                                                                             |

### E. History, blame, compare (level 5)

| #   | Folder / do                                                                                            | Expect                                                                                                                                                                                                                           |
| --- | ------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| E1  | `work`: open `docs/after.md`, right-click in the editor → Show History                                 | The Git Log view opens, titled "History: after.md", listing the commits touching it **including the one before the rename**, newest first, with age and author.                                                                  |
| E2  | Select each commit                                                                                     | Below, files on the left (the file in bold) and subject, hash, author, date, parents and body on the right.                                                                                                                      |
| E3  | Double-click the oldest commit                                                                         | The diff opens over the log: left says "did not exist", right is read-only. Esc returns to the log.                                                                                                                              |
| E4  | Right-click a commit → Compare with Local                                                              | Left is the file then (old name in the title if renamed), read-only; right is the working file, editable.                                                                                                                        |
| E5  | Right-click a commit → Copy Hash; paste into a tab                                                     | A 40-character hash. Copy Message gives subject, blank line, body.                                                                                                                                                               |
| E6  | Git → Show Log…: type in "Search messages", then in "Author"; switch the branch selector               | The list narrows after a short pause; the first match is selected; "All branches" shows commits not on `HEAD`.                                                                                                                   |
| E7  | In the log, ↑ ↓ PageDown Home End, Enter, Esc                                                          | Selection moves and scrolls into view; Enter in a file history opens the diff; Esc closes the view (or just the diff above it).                                                                                                  |
| E7a | A repository with more than 100 commits                                                                | More load as you scroll to the bottom; the count shows "100+ commits" until all are loaded.                                                                                                                                      |
| E7b | Commits with branch, remote and tag labels (`work` after `git tag v1`)                                 | Colored labels before the subject; the current branch label is filled.                                                                                                                                                           |
| E7c | Right-click a file of a commit → Show History for File                                                 | A second log opens over the first, for that file; Esc returns to the first.                                                                                                                                                      |
| E7d | Right-click a commit → New Branch from Here…                                                           | A name prompt; the branch is created at that commit and checked out; the status bar updates.                                                                                                                                     |
| E7e | Right-click a folder in the tree → Show Folder History                                                 | The log of commits touching anything in the folder; files inside it are in bold.                                                                                                                                                 |
| E7k | `work` with "All branches", and the `merge-conflict` repository after finishing its merge              | Colored tracks on the left: each branch keeps its color, a merge commit is a ring with a track bending out to the merged branch, and tracks bend back in where branches started. Compare with `git log --graph --all --oneline`. |
| E7l | Type in "Search messages"; clear it                                                                    | The tracks stay, joining each match to its nearest matching ancestors; the full tracks come back after.                                                                                                                          |
| E7m | Show Folder History on a folder; Show History on a renamed file                                        | Folder: tracks join up (parents skip commits that did not touch it). File: one straight track.                                                                                                                                   |
| E7o | Right-click a file of a commit → Open This Version; type in it; quit and reopen Jot                    | A tab `name @ 1a2b3c4` with the old text. Typing changes nothing. It is back, still read-only, after the restart. Save As writes a copy and opens it.                                                                            |
| E7p | Fetch or push something large (a few thousand objects)                                                 | The status bar shows the stage and percentage, then clears.                                                                                                                                                                      |
| E7n | `work`: Git Log, pick the `src` branch (a folder is called `src` too); Compare → With Branch… → `docs` | The log lists the branch's commits; the comparison opens. No "ambiguous argument" error.                                                                                                                                         |
| E7f | Git → Show Log…, select a commit with several files, press Enter (or →)                                | Focus moves to the file list, first file highlighted; ↑ ↓ move, Enter opens its diff, ← goes back to the commits. A commit with one file opens its diff directly.                                                                |
| E7g | Scroll a 100+ commit log to the bottom with the mouse                                                  | More commits load and the list stays where you scrolled (it does not jump back to the selected commit).                                                                                                                          |
| E7h | Type in "Search messages", press Esc; press Esc again                                                  | The first Esc clears the field (the list widens again); the second closes the log.                                                                                                                                               |
| E7i | Right-click a commit → Copy Hash                                                                       | The status at the top right says "Copied the hash" until you select another commit.                                                                                                                                              |
| E7j | Windows only: do anything that refreshes Git (focus the window, save, open the commit panel)           | No console window flashes up.                                                                                                                                                                                                    |
| E8  | `blame`: open `story.txt`, Git → Toggle Blame                                                          | A gutter left of the line numbers: "Old Timer 20xx-…", "Mid Career …", "Newcomer …", shaded by age (older is fainter). The author shows only on the first line of a block.                                                       |
| E9  | Hover a blame line; click it                                                                           | Hover shows the commit message; click opens that commit's actions (Show Changed Files…).                                                                                                                                         |
| E10 | Type a new line                                                                                        | After ~½ s the new line says "Not Committed Yet"; lines below keep their authors.                                                                                                                                                |
| E11 | Open another tab while blame is on; toggle blame off                                                   | Blame shows in every tab; off removes it everywhere.                                                                                                                                                                             |
| E12 | `work`: open `src/app.ts` → Compare → With Branch… → `release/1.0`                                     | Diff of the file there versus the working copy.                                                                                                                                                                                  |
| E13 | Compare → With Revision… → `HEAD~3`; then a name that does not exist                                   | The first compares; the second shows Git's error (or "does not exist at …").                                                                                                                                                     |
| E14 | Branch popup → a branch → Compare with Current                                                         | A list of the files that differ; each opens a diff with the current commit on the left; Escape leaves.                                                                                                                           |
| E15 | Show a commit that has a binary file (add a PNG, commit, history)                                      | Its row appears in the files list; opening it says "binary file", no garbage.                                                                                                                                                    |
| E16 | A file with a merge commit in history                                                                  | Merge commits show a diff against their first parent.                                                                                                                                                                            |

### E2. Context menus

| #   | Do                                                                 | Expect                                                                                                    |
| --- | ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| M1  | Tree, right-click a clean tracked file (`README.md`)               | Show History, Compare with Branch…; no Commit, no Rollback.                                               |
| M2  | Tree, a modified file (`src/app.ts`)                               | Show History, Compare with Last Commit, Compare with Branch…, Commit File…, Rollback….                    |
| M3  | Tree, an untracked file                                            | Commit File…, Add to Git; no history. Add: the file turns green, still listed under Changes in the panel. |
| M4  | Tree, a staged new file                                            | Commit File…, Rollback… only.                                                                             |
| M5  | Tree, an ignored file or `node_modules`                            | No Git entries.                                                                                           |
| M6  | Tree, a folder with changes (`src`) / a clean folder (`docs`)      | Show Folder History, Commit Directory…, Rollback… / just Show Folder History.                             |
| M7  | Tree, select 3 mixed files                                         | Commit 3 Items…, Add to Git (untracked only), Rollback… (changed only); no history.                       |
| M8  | Commit File… on `app.ts` when other files are ticked               | The commit panel opens with **only** `app.ts` ticked and the message box focused.                         |
| M9  | Rollback… on a folder                                              | Confirmation naming the number of files; untracked files stay.                                            |
| M10 | Editor, right-click in a modified file / clean file / untitled tab | Git entries as in M2 plus Annotate with Git Blame / as M1 plus Annotate / none.                           |
| M11 | `merge-conflict`: tree and editor on `story.txt`                   | Resolve Conflicts… first; it opens the three-way merge.                                                   |
| M12 | A folder outside any repository                                    | No Git entries anywhere; the rest of each menu is unchanged.                                              |
| M13 | Commit panel, a changed file                                       | Show Diff, Open, Show History, Compare with Branch…, Rollback….                                           |

### F. Across features

| #   | Do                                                                                     | Expect                                                                                                                                                |
| --- | -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| F1  | Two windows on two repositories at once                                                | Each shows its own branch, tree colors and commit list; a fetch in one does not show progress in the other; Cancel in one leaves the other's running. |
| F2  | Quit with a commit message typed, relaunch                                             | Session restore brings back tabs; the commit draft is restored.                                                                                       |
| F3  | Windows and Linux: run `scripts/check.sh`; open the fixtures                           | Everything above except the Dock and macOS menu items.                                                                                                |
| F4  | A repository path with spaces, brackets, non-ASCII characters (`my [repo] é`)          | Status, markers, commit, rollback and history all work.                                                                                               |
| F5  | A file with CRLF line endings: markers, blame, diffs                                   | No whole-file change markers; blame lines line up.                                                                                                    |
| F6  | A repository with 20k+ changed files (checkout a big project, `git checkout --orphan`) | The status bar says "(partial)"; the app stays responsive.                                                                                            |
| F7  | Run git in a terminal in the same folder while Jot refreshes                           | No "index.lock" errors in either place.                                                                                                               |

## Priorities

1. **Must pass before a release**: A2, A3, A11, C3, C8, C10, C11, C14, D2, D12, D16, E1, E8.
2. **Should pass**: everything else in A–E.
3. **Platform pass** (Windows/Linux): A1–A3, C3, C8, D11–D12, F4, F5.

## Automating more

- **macOS** has no WebDriver for the system webview, so the packaged app cannot be driven
  that way. Options are `computer-use`-style screenshot testing, or running the checklist by
  hand.
- **Windows and Linux** can use `tauri-driver` with WebdriverIO: launch the app on a fixture
  from `scripts/git-fixtures.sh`, then assert on DOM text (branch name, commit rows) and on
  `git` output afterwards. The most valuable cases to script first are C3, C8, C11, D12 and E1,
  because they cross the IPC boundary that no unit test sees.
- **A DOM test layer** (vitest with `jsdom`, or Playwright against the Vite dev server with
  a mocked `invoke`) would cover `commitview.ts`, `blamegutter.ts` and the status bar without
  a real window. This is the cheapest gap to close: it catches broken selectors, missing
  `hidden` toggles and the like. It needs the Tauri API mocked at `src/platform/tauri.ts`.
- **IPC contract test**: a Rust test that serializes each command's arguments from a list
  shared with the TypeScript adapter would catch a renamed argument (`includeUntracked`
  against `include_untracked`) without a window.

## Known gaps to keep in mind while testing

- The Git menu is always present, not only in repositories; its items say "not a Git
  repository" outside one.
- The log's rows are not virtualized. Tabs have no context menu.
- SSH key passphrases and new host keys are not asked for; use an SSH agent.
- No "set your name and email" helper when the identity is missing.

## Appendix: File → Open Recent

| #   | Do                                                | Expect                                                                                         |
| --- | ------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| R1  | Fresh profile: File → Open Recent                 | One disabled line, "No Recent Folders".                                                        |
| R2  | Open three folders with Open Folder…              | The submenu lists them newest first, by folder name.                                           |
| R3  | Open the oldest through the submenu               | It comes to the top; if it is already open its window comes forward; a blank window is reused. |
| R4  | Two folders both called `app` in different places | Both show `app — ~/path/to/parent` so they can be told apart.                                  |
| R5  | Open 12 folders                                   | Only the 10 newest are listed.                                                                 |
| R6  | Quit and relaunch                                 | The list is still there.                                                                       |
| R7  | Rename a listed folder in Finder, then pick it    | A "Folder Not Found" message explains; nothing opens; it disappears from the list.             |
| R8  | Clear Recent Folders                              | The submenu shows "No Recent Folders"; stays empty after a relaunch.                           |
| R9  | Two windows open; open a folder in one            | The submenu is updated (the menu bar is shared on macOS).                                      |
