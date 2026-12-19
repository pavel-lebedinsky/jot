// What the context menus of the file tree and the editor offer. The menus
// are described here and shown by a `ContextMenuPort`, so what appears for
// a given selection is tested without the native menu.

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
}

/** The file tree's menu for the selected rows (in the order they were selected). */
export function treeMenu(
  selection: readonly TreeItem[],
  actions: TreeMenuActions,
  canCompareWithActiveTab: boolean,
): MenuItem[] {
  const paths = selection.map((item) => item.path);
  const files = selection.filter((item) => !item.isDir);
  const folders = selection.filter((item) => item.isDir);
  const items: MenuItem[] = [];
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
  const single = selection.length === 1 ? selection[0] : undefined;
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
  if (single) {
    if (items.length > 0) items.push({ separator: true });
    items.push({ label: "Reveal in Finder", action: () => actions.reveal(single.path) });
  }
  return items;
}

export interface EditorMenuActions {
  undo(): void;
  redo(): void;
  selectAll(): void;
  compareWithClipboard(): void;
  compareWithSaved(): void;
  compareWithLastCommit(): void;
}

/** The editor's menu; `hasSelection` changes what Compare with Clipboard compares. */
export function editorMenu(
  context: { hasSelection: boolean; hasFile: boolean },
  actions: EditorMenuActions,
): MenuItem[] {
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
    {
      label: "Compare with Last Commit",
      enabled: context.hasFile,
      action: () => actions.compareWithLastCommit(),
    },
  ];
}
