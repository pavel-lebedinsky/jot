import { describe, expect, it } from "vitest";

import { COMMANDS } from "../commands";
import {
  formatShortcut,
  KEYMAP_NAMES,
  parseShortcut,
  resolveKeymap,
  shortcutLabel,
  useKeymap,
} from "./keymaps";

describe("shortcuts", () => {
  it("are written many ways and shown as on a Mac", () => {
    expect(parseShortcut("cmd+shift+p")).toBe("Shift+CmdOrCtrl+P");
    expect(parseShortcut("Option+ArrowUp")).toBe("Alt+Up");
    expect(parseShortcut("Ctrl+.")).toBe("Ctrl+Period");
    expect(parseShortcut("F5")).toBe("F5");
    expect(formatShortcut("Ctrl+Alt+Shift+CmdOrCtrl+BracketLeft")).toBe("⌃⌥⇧⌘[");
  });

  it("must not take over typing", () => {
    for (const text of ["p", "Shift+P", "Cmd+", "Hyper+P", "Cmd+Banana", ""]) {
      expect(parseShortcut(text), text).toBeNull();
    }
  });
});

describe("keymaps", () => {
  it.each(KEYMAP_NAMES)("%s gives no key to two commands, and only valid ones", (name) => {
    const used = Object.values(resolveKeymap(name).shortcuts);
    expect(new Set(used).size).toBe(used.length);
    for (const shortcut of used) expect(parseShortcut(shortcut)).toBe(shortcut);
  });

  it("starts from the default", () => {
    const own = COMMANDS.filter((command) => "shortcut" in command);
    expect(Object.keys(resolveKeymap("default").shortcuts)).toHaveLength(own.length);
    expect(resolveKeymap("vscode").shortcuts.go_to_line).toBe("Ctrl+G");
    expect(resolveKeymap("jetbrains").shortcuts.open_folder).toBeUndefined();
  });

  it("puts the user's keys on top, saying who lost theirs", () => {
    const map = resolveKeymap("default", { toggle_minimap: "cmd+s", undo: "" });
    expect(map.shortcuts.toggle_minimap).toBe("CmdOrCtrl+S");
    expect(map.shortcuts.save).toBeUndefined();
    expect(map.shortcuts.undo).toBeUndefined();
    expect(map.warnings).toEqual([expect.stringContaining("File: Save")]);
  });

  it("lets two commands swap keys without complaint", () => {
    const map = resolveKeymap("default", { save: "cmd+o", open: "cmd+s" });
    expect(map.warnings).toEqual([]);
    expect(map.shortcuts.save).toBe("CmdOrCtrl+O");
  });

  it("reports keys it cannot use", () => {
    const map = resolveKeymap("default", {
      nonsense: "cmd+j",
      save: "q",
      open: "cmd+q",
      new_tab: "cmd+j",
      find: "cmd+j",
    });
    expect(map.warnings).toHaveLength(4);
    expect(map.shortcuts.save).toBe("CmdOrCtrl+S");
    expect(map.shortcuts.new_tab).toBe("CmdOrCtrl+J");
  });

  it("is what labels show once chosen", () => {
    useKeymap("jetbrains", {});
    expect(shortcutLabel("quick_open")).toBe("⇧⌘O");
    expect(shortcutLabel("open_folder")).toBe("");
    useKeymap("default", {});
  });
});
