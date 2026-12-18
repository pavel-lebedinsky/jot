import { describe, expect, it } from "vitest";

import { SIDEBAR, clampSidebarWidth, collapsesAt } from "./layout";

describe("clampSidebarWidth", () => {
  it.each([
    [300, 1200, 300],
    [100, 1200, SIDEBAR.minWidth],
    [1000, 1200, 720],
    [250.6, 1200, 251],
    // A tiny window still allows the minimum width.
    [300, 200, SIDEBAR.minWidth],
  ])("%d in a %dpx window -> %d", (width, windowWidth, expected) => {
    expect(clampSidebarWidth(width, windowWidth)).toBe(expected);
  });
});

describe("collapsesAt", () => {
  it("collapses only when dragged well below the minimum width", () => {
    expect(collapsesAt(SIDEBAR.collapseBelow - 1)).toBe(true);
    expect(collapsesAt(SIDEBAR.collapseBelow)).toBe(false);
    expect(collapsesAt(SIDEBAR.minWidth)).toBe(false);
  });
});
