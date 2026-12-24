// Keyboard shortcuts: the presets, the user's own keys on top of them, and how
// both are written. The native menu, the command palette and the tooltips all
// show the keymap in use.

import { type CommandId, COMMANDS, isCommandId } from "../commands";

export const KEYMAP_NAMES = ["default", "vscode", "jetbrains", "sublime"] as const;
export type KeymapName = (typeof KEYMAP_NAMES)[number];

export const KEYMAP_TITLES: Record<KeymapName, string> = {
  default: "Jot (default)",
  vscode: "VS Code",
  jetbrains: "JetBrains",
  sublime: "Sublime Text",
};

/** Where a preset differs from the default; `""` leaves a command without keys. */
export const PRESETS: Record<KeymapName, Partial<Record<CommandId, string>>> = {
  default: {},
  vscode: {
    go_to_line: "Ctrl+G",
    // VS Code opens folders with Cmd+O.
    go_to_symbol: "Shift+CmdOrCtrl+O",
    open_folder: "",
    toggle_sidebar: "CmdOrCtrl+B",
    show_commit: "Ctrl+Shift+G",
    next_change: "Alt+F5",
    prev_change: "Alt+Shift+F5",
    next_tab: "Shift+CmdOrCtrl+BracketRight",
    prev_tab: "Shift+CmdOrCtrl+BracketLeft",
  },
  jetbrains: {
    quick_open: "Shift+CmdOrCtrl+O",
    go_to_symbol: "CmdOrCtrl+F12",
    open_folder: "",
    command_palette: "Shift+CmdOrCtrl+A",
    show_files: "CmdOrCtrl+1",
    git_push: "Shift+CmdOrCtrl+K",
    replace_in_files: "Shift+CmdOrCtrl+R",
    git_pull: "CmdOrCtrl+T",
    git_log: "CmdOrCtrl+9",
    next_change: "Ctrl+Alt+Shift+Down",
    prev_change: "Ctrl+Alt+Shift+Up",
    next_tab: "Shift+CmdOrCtrl+BracketRight",
    prev_tab: "Shift+CmdOrCtrl+BracketLeft",
  },
  sublime: {
    go_to_line: "Ctrl+G",
    next_change: "Ctrl+Period",
    prev_change: "Ctrl+Comma",
    next_tab: "Shift+CmdOrCtrl+BracketRight",
    prev_tab: "Shift+CmdOrCtrl+BracketLeft",
  },
};

const MODIFIERS: Record<string, string> = {
  ctrl: "Ctrl",
  control: "Ctrl",
  alt: "Alt",
  option: "Alt",
  opt: "Alt",
  shift: "Shift",
  cmd: "CmdOrCtrl",
  command: "CmdOrCtrl",
  cmdorctrl: "CmdOrCtrl",
  mod: "CmdOrCtrl",
  meta: "CmdOrCtrl",
};
const ORDER = ["Ctrl", "Alt", "Shift", "CmdOrCtrl"];

/** Key name, the other ways to write it, and how it is shown. */
const KEYS: [name: string, aliases: string[], shown: string][] = [
  ["Up", ["arrowup"], "↑"],
  ["Down", ["arrowdown"], "↓"],
  ["Left", ["arrowleft"], "←"],
  ["Right", ["arrowright"], "→"],
  ["Tab", [], "⇥"],
  ["Enter", ["return"], "↩"],
  ["Backspace", [], "⌫"],
  ["Delete", [], "⌦"],
  ["Escape", ["esc"], "⎋"],
  ["Space", [], "Space"],
  ["Home", [], "↖"],
  ["End", [], "↘"],
  ["PageUp", [], "⇞"],
  ["PageDown", [], "⇟"],
  ["Comma", [","], ","],
  ["Period", ["."], "."],
  ["Slash", ["/"], "/"],
  ["Backslash", ["\\"], "\\"],
  ["Equal", ["="], "="],
  ["Minus", ["-"], "-"],
  ["BracketLeft", ["["], "["],
  ["BracketRight", ["]"], "]"],
  ["Backquote", ["`"], "`"],
];

function keyName(text: string): string | null {
  if (/^[a-z0-9]$/i.test(text) || /^f([1-9]|1[0-9])$/i.test(text)) return text.toUpperCase();
  const lower = text.toLowerCase();
  const found = KEYS.find(
    ([name, aliases]) => name.toLowerCase() === lower || aliases.includes(lower),
  );
  return found?.[0] ?? null;
}

/**
 * `"cmd+shift+p"` as the menu takes it, `"Shift+CmdOrCtrl+P"`; `null` if it is
 * not a key with Cmd, Ctrl or Alt (or a function key), which alone would take
 * over typing.
 */
export function parseShortcut(text: string): string | null {
  const parts = text.split("+").map((part) => part.trim());
  const key = keyName(parts.pop() ?? "");
  const modifiers = parts.map((part) => MODIFIERS[part.toLowerCase()]);
  if (key === null || modifiers.includes(undefined)) return null;
  const held = ORDER.filter((modifier) => modifiers.includes(modifier));
  if (!/^F\d/.test(key) && held.every((modifier) => modifier === "Shift")) return null;
  return [...held, key].join("+");
}

/** The system's own items in the menu have these. */
const RESERVED = new Set(["Q", "C", "V", "X", "A"].map((key) => `CmdOrCtrl+${key}`));

const SYMBOLS: Record<string, string> = { Ctrl: "⌃", Alt: "⌥", Shift: "⇧", CmdOrCtrl: "⌘" };

/** `"Shift+CmdOrCtrl+P"` as it is shown: `⇧⌘P`. */
export function formatShortcut(shortcut: string): string {
  return shortcut
    .split("+")
    .map((part) => SYMBOLS[part] ?? KEYS.find(([name]) => name === part)?.[2] ?? part)
    .join("");
}

export interface Keymap {
  name: KeymapName;
  shortcuts: Partial<Record<CommandId, string>>;
  /** What is wrong with the user's own keys. */
  warnings: string[];
}

const titleOf = (id: CommandId) => COMMANDS.find((command) => command.id === id)?.title ?? id;

/** The preset `name` with the user's `keys` (command id to shortcut) on top. */
export function resolveKeymap(
  name: KeymapName,
  keys: Readonly<Record<string, string>> = {},
): Keymap {
  const map = new Map<CommandId, string>();
  for (const command of COMMANDS) {
    if ("shortcut" in command) map.set(command.id, command.shortcut);
  }
  for (const [id, shortcut] of Object.entries(PRESETS[name])) {
    if (!isCommandId(id)) continue;
    if (shortcut === "") map.delete(id);
    else map.set(id, shortcut);
  }

  const warnings: string[] = [];
  const own: [CommandId, string][] = [];
  for (const [id, text] of Object.entries(keys)) {
    if (!isCommandId(id)) {
      warnings.push(`"keys": there is no command "${id}"`);
      continue;
    }
    if (text === "") {
      map.delete(id);
      continue;
    }
    const shortcut = parseShortcut(text);
    if (shortcut === null || RESERVED.has(shortcut)) {
      warnings.push(`"keys": "${text}" cannot be a shortcut (${id})`);
      continue;
    }
    own.push([id, shortcut]);
  }
  for (const [id] of own) map.delete(id);

  const claimed = new Map<string, CommandId>();
  for (const [id, shortcut] of own) {
    const first = claimed.get(shortcut);
    if (first !== undefined) {
      warnings.push(
        `"keys": ${formatShortcut(shortcut)} is given to both "${first}" and "${id}"; "${first}" has it`,
      );
      continue;
    }
    for (const [other, used] of map) {
      if (used !== shortcut) continue;
      map.delete(other);
      warnings.push(`"keys": "${titleOf(other)}" lost ${formatShortcut(shortcut)} to "${id}"`);
    }
    claimed.set(shortcut, id);
    map.set(id, shortcut);
  }
  return { name, shortcuts: Object.fromEntries(map), warnings };
}

let active = resolveKeymap("default");

/** Makes a keymap the one the palette and tooltips show. */
export function useKeymap(name: KeymapName, keys: Readonly<Record<string, string>>): Keymap {
  active = resolveKeymap(name, keys);
  return active;
}

/** The keys of a command as shown, or `""`. */
export function shortcutLabel(id: CommandId): string {
  const shortcut = active.shortcuts[id];
  return shortcut === undefined ? "" : formatShortcut(shortcut);
}
