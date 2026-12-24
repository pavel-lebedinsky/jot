import type { Outline } from "./outline";
import { KEYMAP_NAMES, KEYMAP_TITLES, type KeymapName, shortcutLabel } from "./core/keymaps";
import type { Formats } from "./formats";
// What each command does. Kept apart from `commands.ts` (the list of ids and
// titles) so the list has no dependencies and the wiring is in one place.

import type { App } from "./app";
import type { Branches } from "./branches";
import type { Compare } from "./compare";
import { COMMANDS, type CommandHandlers, type CommandId } from "./commands";
import { errorMessage } from "./core/text";
import type { Backend, Dialogs, EditorPort } from "./ports";
import type { History } from "./history";
import type { Markdown } from "./markdown";
import type { Preferences } from "./preferences";
import type { Remote } from "./remote";
import type { PickerPort, Workspace } from "./workspace";

export interface HandlerDeps {
  app: App;
  compare: Compare;
  branches: Branches;
  remote: Remote;
  history: History;
  workspace: Workspace;
  preferences: Preferences;
  markdown: Markdown;
  formats: Formats;
  outline: Outline;
  editor: EditorPort;
  picker: PickerPort;
  backend: Pick<
    Backend,
    "revealInFileManager" | "newWindow" | "closeWindow" | "reopenClosedWindow"
  >;
  dialogs: Pick<Dialogs, "showError">;
}

export function createCommandHandlers(deps: HandlerDeps): CommandHandlers {
  const { app, workspace, preferences, editor, markdown } = deps;

  const handlers: CommandHandlers = {
    new_tab: () => app.newTab(),
    new_window: () => deps.backend.newWindow(),
    close_window: () => deps.backend.closeWindow(),
    reopen_closed_window: () => deps.backend.reopenClosedWindow(),
    open: () => app.openFiles(),
    open_folder: () => workspace.openFolder(),
    close_folder: () => workspace.closeFolder(),
    save: async () => {
      await app.save();
    },
    save_as: async () => {
      await app.saveAs();
    },
    save_all: () => app.saveAll(),
    reopen_with_encoding: () => deps.formats.reopen(),
    save_with_encoding: () => deps.formats.save(),
    toggle_hex: () => deps.formats.toggleHex(),
    reveal_file: async () => {
      const path = app.activePath ?? workspace.folder;
      if (path === null) return;
      try {
        await deps.backend.revealInFileManager(path);
      } catch (error) {
        void deps.dialogs.showError(errorMessage(error));
      }
    },
    close_tab: () => app.closeTab(),
    undo: () => editor.undo(),
    redo: () => editor.redo(),
    find: () => {
      markdown.showText();
      editor.find();
    },
    find_in_files: () => workspace.findInFiles(),
    replace_in_files: () => workspace.replaceInFiles(),
    quick_open: () => workspace.quickOpen(),
    go_to_symbol: () => {
      markdown.showText();
      return deps.outline.goToSymbol();
    },
    go_to_line: () => {
      markdown.showText();
      editor.goToLine();
    },
    next_change: () => editor.goToChange(1),
    prev_change: () => editor.goToChange(-1),
    split_right: () => app.split(false),
    split_down: () => app.split(true),
    focus_other_pane: () => app.focusOtherPane(),
    move_to_other_pane: () => app.moveToOtherPane(),
    open_in_both_panes: () => app.openInBothPanes(),
    next_tab: () => app.cycleTabs(1),
    prev_tab: () => app.cycleTabs(-1),
    command_palette: async () => {
      const id = await deps.picker.pick<CommandId>({
        placeholder: "Run a command",
        items: COMMANDS.filter((command) => command.id !== "command_palette").map((command) => ({
          label: command.title,
          detail: shortcutLabel(command.id),
          value: command.id,
        })),
      });
      if (id !== null) await handlers[id]();
    },
    compare_saved: () => deps.compare.withSaved(),
    compare_head: () => deps.compare.withLastCommit(),
    compare_clipboard: () => deps.compare.withClipboard(),
    compare_file: () => deps.compare.withFile(),
    resolve_conflicts: async () => {
      await deps.compare.resolveConflicts();
    },
    compare_branch: () => deps.history.compareWithBranch(),
    compare_revision: () => deps.history.compareWithRevision(),
    show_branches: () => deps.branches.showPopup(),
    git_fetch: () => deps.remote.fetch(),
    git_pull: () => deps.remote.pull(),
    git_push: () => deps.remote.push(),
    git_cancel: () => deps.remote.cancel(),
    git_stash: () => deps.branches.stash(),
    git_unstash: () => deps.branches.unstash(),
    git_abort: () => deps.branches.abort(),
    git_log: () => deps.history.repositoryLog(),
    file_history: () => deps.history.fileHistory(),
    toggle_blame: () => editor.toggleBlame(),
    toggle_sidebar: () => workspace.toggleSidebar(),
    show_files: () => workspace.setSidebarView("files"),
    show_commit: () => workspace.setSidebarView("commit", true),
    // The sidebar belongs to folder windows; elsewhere the list is a picker.
    show_outline: () =>
      workspace.folder === null
        ? deps.outline.goToSymbol()
        : workspace.setSidebarView("outline", true),
    toggle_word_wrap: () => preferences.toggleWordWrap(),
    toggle_minimap: () => preferences.toggleMinimap(),
    markdown_source: () => markdown.setMode("source"),
    markdown_live: () => markdown.toggle("live"),
    markdown_preview: () => markdown.toggle("preview"),
    zoom_in: () => markdown.zoomBy(1),
    zoom_out: () => markdown.zoomBy(-1),
    zoom_reset: () => markdown.zoomReset(),
    choose_keymap: async () => {
      const keymap = await deps.picker.pick<KeymapName>({
        placeholder: "Keyboard shortcuts like",
        items: KEYMAP_NAMES.map((name) => ({
          label: KEYMAP_TITLES[name],
          detail: name === preferences.settings.keymap ? "current" : "",
          value: name,
        })),
      });
      if (keymap !== null) await preferences.update((settings) => ({ ...settings, keymap }));
    },
    open_settings: async () => {
      const path = preferences.settingsPath;
      if (path !== null) await app.openPath(path);
    },
  };
  return handlers;
}
