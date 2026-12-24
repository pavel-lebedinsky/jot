// Every user-facing command. The same ids name the native menu items
// (`src-tauri/src/menu.rs`; a test keeps the two in sync), so a command can
// be run from the menu, its shortcut, or the command palette.

export const COMMANDS = [
  { id: "new_tab", title: "File: New Tab", shortcut: "⌘N" },
  { id: "new_window", title: "File: New Window", shortcut: "⇧⌘N" },
  { id: "open", title: "File: Open…", shortcut: "⌘O" },
  { id: "open_folder", title: "File: Open Folder…", shortcut: "⇧⌘O" },
  { id: "close_folder", title: "File: Close Folder" },
  { id: "save", title: "File: Save", shortcut: "⌘S" },
  { id: "save_as", title: "File: Save As…", shortcut: "⇧⌘S" },
  { id: "save_all", title: "File: Save All", shortcut: "⌥⌘S" },
  { id: "reopen_with_encoding", title: "File: Reopen with Encoding…" },
  { id: "save_with_encoding", title: "File: Save with Encoding…" },
  { id: "toggle_hex", title: "File: Toggle Hex Editor" },
  { id: "reveal_file", title: "File: Reveal in Finder" },
  { id: "close_tab", title: "File: Close Tab", shortcut: "⌘W" },
  { id: "compare_saved", title: "Compare: With Saved (unsaved changes)" },
  { id: "compare_head", title: "Compare: With Last Commit (Git)" },
  { id: "compare_clipboard", title: "Compare: With Clipboard" },
  { id: "compare_file", title: "Compare: With File…" },
  { id: "compare_branch", title: "Compare: With Branch…" },
  { id: "compare_revision", title: "Compare: With Revision…" },
  { id: "resolve_conflicts", title: "Compare: Resolve Git Conflicts…" },
  { id: "show_branches", title: "Git: Branches…", shortcut: "⌥⌘B" },
  { id: "git_fetch", title: "Git: Fetch" },
  { id: "git_pull", title: "Git: Pull" },
  { id: "git_push", title: "Git: Push…" },
  { id: "git_cancel", title: "Git: Cancel Fetch, Pull or Push" },
  { id: "git_stash", title: "Git: Stash Changes…" },
  { id: "git_unstash", title: "Git: Unstash Changes…" },
  { id: "git_abort", title: "Git: Abort Merge or Rebase…" },
  { id: "git_log", title: "Git: Show Log…" },
  { id: "file_history", title: "Git: Show File History…" },
  { id: "toggle_blame", title: "Git: Toggle Blame (Annotate)" },
  { id: "close_window", title: "File: Close Window", shortcut: "⇧⌘W" },
  { id: "reopen_closed_window", title: "File: Reopen Closed Window", shortcut: "⇧⌘T" },
  { id: "undo", title: "Edit: Undo", shortcut: "⌘Z" },
  { id: "redo", title: "Edit: Redo", shortcut: "⇧⌘Z" },
  { id: "find", title: "Edit: Find…", shortcut: "⌘F" },
  { id: "find_in_files", title: "Edit: Find in Files…", shortcut: "⇧⌘F" },
  { id: "quick_open", title: "Go: Go to File…", shortcut: "⌘P" },
  { id: "go_to_line", title: "Go: Go to Line…", shortcut: "⌘L" },
  { id: "next_change", title: "Go: Next Change", shortcut: "⌥⌘↓" },
  { id: "prev_change", title: "Go: Previous Change", shortcut: "⌥⌘↑" },
  { id: "next_tab", title: "Go: Next Tab", shortcut: "⌃⇥" },
  { id: "prev_tab", title: "Go: Previous Tab", shortcut: "⌃⇧⇥" },
  { id: "command_palette", title: "View: Command Palette…", shortcut: "⇧⌘P" },
  { id: "toggle_sidebar", title: "View: Toggle Sidebar", shortcut: "⌘\\" },
  { id: "show_files", title: "View: Show Files", shortcut: "⇧⌘E" },
  { id: "show_commit", title: "View: Show Commit", shortcut: "⌘K" },
  { id: "toggle_word_wrap", title: "View: Toggle Word Wrap", shortcut: "⌥Z" },
  { id: "toggle_minimap", title: "View: Toggle Minimap" },
  { id: "markdown_source", title: "Markdown: Show Source" },
  { id: "markdown_live", title: "Markdown: Live (WYSIWYG) Editing", shortcut: "⌥⌘V" },
  { id: "markdown_preview", title: "Markdown: Preview", shortcut: "⇧⌘V" },
  { id: "zoom_in", title: "View: Zoom In", shortcut: "⌘=" },
  { id: "zoom_out", title: "View: Zoom Out", shortcut: "⌘-" },
  { id: "zoom_reset", title: "View: Actual Size", shortcut: "⌘0" },
  { id: "open_settings", title: "Preferences: Open Settings", shortcut: "⌘," },
] as const satisfies readonly { id: string; title: string; shortcut?: string }[];

export type CommandId = (typeof COMMANDS)[number]["id"];

export interface CommandInfo {
  id: CommandId;
  title: string;
  shortcut?: string;
}

export type CommandHandlers = Record<CommandId, () => void | Promise<void>>;

const IDS: ReadonlySet<string> = new Set(COMMANDS.map((command) => command.id));

export function isCommandId(value: unknown): value is CommandId {
  return typeof value === "string" && IDS.has(value);
}
