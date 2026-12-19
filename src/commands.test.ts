import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { COMMANDS, isCommandId } from "./commands";

const menuSource = readFileSync(
  fileURLToPath(new URL("../src-tauri/src/menu.rs", import.meta.url)),
  "utf8",
);
/** Ids of the custom items in the native menu, except Quit (handled natively). */
const menuIds = [...menuSource.matchAll(/item\(\s*"([a-z_]+)"/g)]
  .map((match) => match[1])
  .filter((id) => id !== undefined);

describe("commands", () => {
  it("have unique ids", () => {
    const ids = COMMANDS.map((command) => command.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("cover every menu item", () => {
    expect(menuIds.length).toBeGreaterThan(10);
    expect(menuIds.filter((id) => !isCommandId(id))).toEqual([]);
  });

  it("are all reachable from the menu", () => {
    const inMenu = new Set(menuIds);
    expect(COMMANDS.filter((command) => !inMenu.has(command.id)).map((c) => c.id)).toEqual([]);
  });
});
