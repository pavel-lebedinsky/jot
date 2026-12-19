import { describe, expect, it } from "vitest";

import { TreeSelection } from "./treeselection";

const rows = ["a", "b", "c", "d", "e"];

describe("TreeSelection", () => {
  it("selects one row on a plain click", () => {
    const selection = new TreeSelection();
    selection.select("b");
    selection.select("d");
    expect(selection.paths).toEqual(["d"]);
  });

  it("adds and removes rows with ⌘-click, keeping the order they were picked in", () => {
    const selection = new TreeSelection();
    selection.select("d");
    selection.toggle("a");
    selection.toggle("c");
    expect(selection.paths).toEqual(["d", "a", "c"]);
    selection.toggle("a");
    expect(selection.paths).toEqual(["d", "c"]);
  });

  it("selects a range with ⇧-click from the last clicked row", () => {
    const selection = new TreeSelection();
    selection.select("b");
    selection.extend("d", rows);
    expect(selection.paths).toEqual(["b", "c", "d"]);
    // The anchor stays, so another ⇧-click changes the range.
    selection.extend("a", rows);
    expect(selection.paths).toEqual(["b", "a"]);
  });

  it("treats ⇧-click without an anchor as a click", () => {
    const selection = new TreeSelection();
    selection.extend("c", rows);
    expect(selection.paths).toEqual(["c"]);
  });

  it("forgets rows that are no longer shown", () => {
    const selection = new TreeSelection();
    selection.select("a");
    selection.toggle("b");
    selection.retain(new Set(["b", "c"]));
    expect(selection.paths).toEqual(["b"]);
    selection.extend("c", rows);
    // The anchor was "b", still shown.
    expect(selection.paths).toEqual(["b", "c"]);
  });
});
