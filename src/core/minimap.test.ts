import { describe, expect, it } from "vitest";

import { dragged, lineAtY, MAP_LINE, mapStart, slider } from "./minimap";

const short = { lines: 50, height: 600, first: 10, last: 40 };
// 10 000 lines on a map that holds 200.
const long = { lines: 10_000, height: 600, first: 0, last: 40 };

describe("the minimap", () => {
  it("shows a short document from its top", () => {
    expect(mapStart(short)).toBe(0);
    expect(slider(short)).toEqual({ top: 10 * MAP_LINE, height: 30 * MAP_LINE });
    expect(lineAtY(short, 30)).toBe(10);
  });

  it("moves along a long one, reaching the end when the editor does", () => {
    expect(mapStart(long)).toBe(0);
    const end = { ...long, first: 9960, last: 10_000 };
    expect(mapStart(end)).toBe(9800);
    expect(slider(end).top + slider(end).height).toBe(600);
    expect(lineAtY(end, 0)).toBe(9800);
  });

  it("drags the slider so it stays under the pointer", () => {
    for (const view of [short, long]) {
      const first = dragged(view, 90);
      const moved = { ...view, first, last: first + (view.last - view.first) };
      expect(slider(moved).top - slider(view).top).toBeCloseTo(90);
    }
    expect(dragged(long, 10_000)).toBe(9999);
    expect(dragged(long, -10)).toBe(0);
  });
});
