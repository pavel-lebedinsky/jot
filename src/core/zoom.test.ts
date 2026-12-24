import { describe, expect, it } from "vitest";

import { markdownScale, textSize, zoomMarkdown, zoomText } from "./zoom";

describe("zoom", () => {
  it("moves the font size from the one in settings, within limits", () => {
    expect(textSize(14, zoomText(14, 0, 2))).toBe(16);
    expect(zoomText(14, 2, -3)).toBe(-1);
    expect(zoomText(14, 0, 100)).toBe(26);
    expect(zoomText(14, 0, -100)).toBe(-6);
    // One step back from the limit is felt at once.
    expect(textSize(14, zoomText(14, 26, -1))).toBe(39);
  });

  it("keeps a stored zoom usable when the setting changes", () => {
    expect(textSize(30, 26)).toBe(40);
    expect(zoomText(30, 26, -1)).toBe(9);
  });

  it("scales rendered Markdown by tenths, within limits", () => {
    expect(markdownScale(0)).toBe(1);
    expect(markdownScale(1)).toBe(1.1);
    expect(zoomMarkdown(12, 1)).toBe(12);
    expect(zoomMarkdown(-5, -1)).toBe(-5);
  });
});
