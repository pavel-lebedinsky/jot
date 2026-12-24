// The keys that work inside the text itself, for each keymap.

import { closeBracketsKeymap, completionKeymap } from "@codemirror/autocomplete";
import {
  copyLineDown,
  defaultKeymap,
  deleteLine,
  historyKeymap,
  indentWithTab,
  moveLineDown,
  moveLineUp,
  selectLine,
} from "@codemirror/commands";
import { foldKeymap } from "@codemirror/language";
import { searchKeymap, selectNextOccurrence } from "@codemirror/search";
import type { Extension } from "@codemirror/state";
import { type KeyBinding, keymap } from "@codemirror/view";

import { type KeymapName, parseShortcut, resolveKeymap } from "../core/keymaps";

/** Where a preset differs from CodeMirror's own keys, which follow VS Code. */
const PRESET_KEYS: Record<KeymapName, KeyBinding[]> = {
  default: [],
  vscode: [{ key: "Mod-l", run: selectLine, preventDefault: true }],
  jetbrains: [
    { key: "Mod-d", run: copyLineDown, preventDefault: true },
    { key: "Mod-Backspace", run: deleteLine },
    { key: "Alt-Shift-ArrowUp", run: moveLineUp },
    { key: "Alt-Shift-ArrowDown", run: moveLineDown },
    { key: "Ctrl-g", run: selectNextOccurrence, preventDefault: true },
  ],
  sublime: [
    { key: "Mod-l", run: selectLine, preventDefault: true },
    { key: "Mod-Shift-d", run: copyLineDown, preventDefault: true },
    { key: "Ctrl-Shift-k", run: deleteLine },
    { key: "Ctrl-Mod-ArrowUp", run: moveLineUp },
    { key: "Ctrl-Mod-ArrowDown", run: moveLineDown },
  ],
};

/** The editor does these itself, the same as the menu would. */
const SHARED = new Set(["undo", "redo", "find"]);

/** A CodeMirror key, such as `Mod-Shift-k`, as the app writes shortcuts. */
function asShortcut(key: string): string | null {
  return parseShortcut(key.split(/-(?!$)/).join("+"));
}

/** The editor's bindings, without those a menu command has taken. */
export function editorBindings(
  name: KeymapName,
  keys: Readonly<Record<string, string>>,
): KeyBinding[] {
  const taken = new Set(
    Object.entries(resolveKeymap(name, keys).shortcuts)
      .filter(([id]) => !SHARED.has(id))
      .map(([, shortcut]) => shortcut),
  );
  return [
    ...PRESET_KEYS[name],
    ...closeBracketsKeymap,
    ...defaultKeymap,
    ...searchKeymap,
    ...historyKeymap,
    ...foldKeymap,
    ...completionKeymap,
    indentWithTab,
  ].filter((binding) => {
    const key = binding.mac ?? binding.key;
    const shortcut = key === undefined ? null : asShortcut(key);
    return shortcut === null || !taken.has(shortcut);
  });
}

export function editorKeys(name: KeymapName, keys: Readonly<Record<string, string>>): Extension {
  return keymap.of(editorBindings(name, keys));
}
