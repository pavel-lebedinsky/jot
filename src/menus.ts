// What the context menus of the file tree and the editor offer. The menus
// are described here and shown by a `ContextMenuPort`, so what appears for
// a given selection is tested without the native menu.

import type { RowState } from "./core/gitstatus";
import { dirname } from "./core/text";
import type { MenuItem } from "./ports";

export interface TreeItem {
  path: string;
  isDir: boolean;
}

export interface TreeMenuActions {
  open(paths: string[]): void;
  compareFiles(paths: string[]): void;
  compareFolders(paths: string[]): void;
  compareWithClipboard(path: string): void;
  compareWithActiveTab(path: string): void;
  reveal(path: string): void;
  newFile(dir: string): void;
  newFolder(dir: string): void;
}

/** The file tree's menu for the selected rows (in the order they were selected). */
export function treeMenu(
  selection: readonly TreeItem[],
  actions: TreeMenuActions,
  canCompareWithActiveTab: boolean,
  git: { items: readonly GitItem[]; actions: GitMenuActions } | null = null,
): MenuItem[] {
  const paths = selection.map((item) => item.path);
  const files = selection.filter((item) => !item.isDir);
  const folders = selection.filter((item) => item.isDir);
  const items: MenuItem[] = [];
  const single = selection.length === 1 ? selection[0] : undefined;
  if (single) {
    // Inside a folder, or beside a file.
    const dir = single.isDir ? single.path : dirname(single.path);
    items.push(
      { label: "New File…", action: () => actions.newFile(dir) },
      { label: "New Folder…", action: () => actions.newFolder(dir) },
      { separator: true },
    );
  }
  const comparable = selection.length === 2 || selection.length === 3;

  if (files.length > 0) {
    items.push({
      label: files.length === 1 ? "Open" : `Open ${files.length} Files`,
      action: () => actions.open(files.map((item) => item.path)),
    });
  }
  if (comparable && files.length === selection.length) {
    items.push({ label: "Compare Files", action: () => actions.compareFiles(paths) });
  }
  if (comparable && folders.length === selection.length) {
    items.push({ label: "Compare Folders", action: () => actions.compareFolders(paths) });
  }
  if (single && !single.isDir) {
    items.push({
      label: "Compare with Clipboard",
      action: () => actions.compareWithClipboard(single.path),
    });
    if (canCompareWithActiveTab) {
      items.push({
        label: "Compare with Active Tab",
        action: () => actions.compareWithActiveTab(single.path),
      });
    }
  }
  const gitItems = git ? gitEntries(git.items, git.actions) : [];
  if (gitItems.length > 0) {
    separate(items);
    items.push(...gitItems);
  }
  if (single) {
    separate(items);
    items.push({ label: "Reveal in Finder", action: () => actions.reveal(single.path) });
  }
  return items;
}

/** Starts a new group, unless the menu is empty or a group has just started. */
function separate(items: MenuItem[]): void {
  const last = items[items.length - 1];
  if (last !== undefined && !("separator" in last)) items.push({ separator: true });
}

export interface EditorMenuActions {
  undo(): void;
  redo(): void;
  selectAll(): void;
  compareWithClipboard(): void;
  compareWithSaved(): void;
}

/** The editor's menu; `hasSelection` changes what Compare with Clipboard compares. */
export function editorMenu(
  context: { hasSelection: boolean; hasFile: boolean; git?: GitItem | null },
  actions: EditorMenuActions,
  git: GitMenuActions | null = null,
): MenuItem[] {
  const gitItems = git && context.git ? gitEntries([context.git], git, { annotate: true }) : [];
  return [
    { label: "Undo", action: () => actions.undo() },
    { label: "Redo", action: () => actions.redo() },
    { separator: true },
    { native: "cut" },
    { native: "copy" },
    { native: "paste" },
    { label: "Select All", action: () => actions.selectAll() },
    { separator: true },
    {
      label: context.hasSelection ? "Compare Selection with Clipboard" : "Compare with Clipboard",
      action: () => actions.compareWithClipboard(),
    },
    {
      label: "Compare with Saved",
      enabled: context.hasFile,
      action: () => actions.compareWithSaved(),
    },
    ...(gitItems.length > 0 ? [{ separator: true } as const, ...gitItems] : []),
  ];
}

export interface CommitMenuRow {
  path: string;
  group: "conflicts" | "changes" | "unversioned";
  /** What Git reports for the file. */
  state: GitFileState;
}

export interface CommitMenuActions {
  showDiff(path: string): void;
  open(path: string): void;
  resolve(path: string): void;
  markResolved(path: string): void;
  rollback(paths: string[]): void;
  showHistory(path: string): void;
  compareWithBranch(path: string): void;
}

/** The commit panel's menu for the selected files. */
export function commitMenu(
  selection: readonly CommitMenuRow[],
  actions: CommitMenuActions,
): MenuItem[] {
  const changes = selection.filter((row) => row.group === "changes").map((row) => row.path);
  const rollback: MenuItem[] =
    changes.length === 0
      ? []
      : [
          {
            label: changes.length === 1 ? "Rollback…" : `Rollback ${changes.length} Files…`,
            action: () => actions.rollback(changes),
          },
        ];

  const [only] = selection;
  if (selection.length !== 1 || !only) return rollback;

  const open: MenuItem = { label: "Open", action: () => actions.open(only.path) };
  switch (only.group) {
    case "conflicts":
      return [
        { label: "Resolve…", action: () => actions.resolve(only.path) },
        { label: "Mark as Resolved", action: () => actions.markResolved(only.path) },
        { separator: true },
        open,
      ];
    case "changes": {
      const inspect: MenuItem[] = [];
      if (only.state !== "added") {
        inspect.push({ label: "Show History", action: () => actions.showHistory(only.path) });
        inspect.push({
          label: "Compare with Branch…",
          action: () => actions.compareWithBranch(only.path),
        });
      }
      return join(
        [{ label: "Show Diff", action: () => actions.showDiff(only.path) }, open],
        inspect,
        rollback,
      );
    }
    case "unversioned":
      return [open];
  }
}

// ----------------------------------------------------------------- Git ----

/** A file or folder in a repository, with its Git state; `state` is `null` outside one. */
export interface GitItem {
  path: string;
  isDir: boolean;
  state: GitFileState | null;
}

/** `clean` is tracked and unchanged. */
export type GitFileState = RowState | "clean";

export interface GitMenuActions {
  showHistory(path: string, isDir: boolean): void;
  compareWithLastCommit(path: string): void;
  compareWithBranch(path: string): void;
  /** Toggles the blame gutter of the active tab. */
  annotate(): void;
  resolve(path: string): void;
  /** Opens the commit panel with these files (or the changes under these folders) ticked. */
  commit(paths: string[]): void;
  add(paths: string[]): void;
  rollback(paths: string[]): void;
}

const CHANGED: ReadonlySet<GitFileState> = new Set([
  "modified",
  "added",
  "deleted",
  "renamed",
  "changed",
]);

const tracked = (state: GitFileState | null): boolean =>
  state !== null && state !== "untracked" && state !== "ignored";

/** What Git can tell about a file or folder, as menu entries. */
export function gitInspectEntries(
  item: GitItem,
  actions: Pick<
    GitMenuActions,
    "showHistory" | "compareWithLastCommit" | "compareWithBranch" | "annotate" | "resolve"
  >,
  options: { annotate: boolean },
): MenuItem[] {
  const { state } = item;
  if (!tracked(state) || state === null) return [];
  const items: MenuItem[] = [];
  if (state === "conflicted" && !item.isDir) {
    items.push({ label: "Resolve Conflicts…", action: () => actions.resolve(item.path) });
  }
  // A file that is only staged has no history, and a folder's changes are many.
  if (state !== "added") {
    items.push({
      label: item.isDir ? "Show Folder History" : "Show History",
      action: () => actions.showHistory(item.path, item.isDir),
    });
  }
  if (item.isDir) return items;
  if (state === "modified" || state === "renamed") {
    items.push({
      label: "Compare with Last Commit",
      action: () => actions.compareWithLastCommit(item.path),
    });
  }
  if (state === "clean" || state === "modified" || state === "renamed") {
    items.push({
      label: "Compare with Branch…",
      action: () => actions.compareWithBranch(item.path),
    });
    if (options.annotate) {
      items.push({ label: "Annotate with Git Blame", action: () => actions.annotate() });
    }
  }
  return items;
}

/** Committing, adding and rolling back what is selected. */
export function gitChangeEntries(
  items: readonly GitItem[],
  actions: Pick<GitMenuActions, "commit" | "add" | "rollback">,
): MenuItem[] {
  const untracked = items.filter((item) => item.state === "untracked");
  const changed = items.filter((item) => item.state !== null && CHANGED.has(item.state));
  const result: MenuItem[] = [];
  const committable = [...changed, ...untracked];
  if (committable.length > 0) {
    const only = committable.length === 1 ? committable[0] : undefined;
    const label = only
      ? only.isDir
        ? "Commit Directory…"
        : "Commit File…"
      : `Commit ${committable.length} Items…`;
    result.push({ label, action: () => actions.commit(committable.map((item) => item.path)) });
  }
  if (untracked.length > 0) {
    result.push({
      label: untracked.length === 1 ? "Add to Git" : `Add ${untracked.length} Items to Git`,
      action: () => actions.add(untracked.map((item) => item.path)),
    });
  }
  if (changed.length > 0) {
    result.push({
      label: changed.length === 1 ? "Rollback…" : `Rollback ${changed.length} Items…`,
      action: () => actions.rollback(changed.map((item) => item.path)),
    });
  }
  return result;
}

/** Every Git entry for a selection: inspect (one item), then change. */
export function gitEntries(
  items: readonly GitItem[],
  actions: GitMenuActions,
  options: { annotate: boolean } = { annotate: false },
): MenuItem[] {
  const [only] = items;
  const inspect = items.length === 1 && only ? gitInspectEntries(only, actions, options) : [];
  const change = gitChangeEntries(items, actions);
  return join(inspect, change);
}

/** Groups of entries with a separator between the non-empty ones. */
function join(...groups: MenuItem[][]): MenuItem[] {
  const shown = groups.filter((group) => group.length > 0);
  return shown.flatMap((group, index) =>
    index === 0 ? group : [{ separator: true } as const, ...group],
  );
}
