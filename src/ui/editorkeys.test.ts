import { describe, expect, it } from "vitest";

import { editorBindings } from "./editorkeys";

const keys = (name: Parameters<typeof editorBindings>[0], own = {}) =>
  editorBindings(name, own).map((binding) => binding.mac ?? binding.key);

describe("the editor's keys", () => {
  it("leave the menu its shortcuts", () => {
    // Cmd+L is Go to Line by default, and selects the line where Go to Line is Ctrl+G.
    expect(keys("default")).not.toContain("Mod-l");
    expect(keys("vscode")).toContain("Mod-l");
    expect(keys("default", { toggle_minimap: "cmd+d" })).not.toContain("Mod-d");
    // Undo and find stay: both do the same thing.
    expect(keys("default")).toEqual(expect.arrayContaining(["Mod-z", "Mod-f"]));
  });

  it("add the preset's own, ahead of CodeMirror's", () => {
    expect(keys("jetbrains")[0]).toBe("Mod-d");
    expect(keys("sublime")).toContain("Mod-Shift-d");
  });
});
