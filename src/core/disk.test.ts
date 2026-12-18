import { describe, expect, it } from "vitest";

import { diskStatus } from "./disk";

describe("diskStatus", () => {
  const tracked = { diskModified: 100, deleted: false };

  it.each([
    ["same time", tracked, 100, "unchanged"],
    ["newer time", tracked, 200, "changed"],
    ["older time (restored backup)", tracked, 50, "changed"],
    ["file removed", tracked, null, "deleted"],
    ["still removed", { diskModified: 100, deleted: true }, null, "unchanged"],
    ["file came back", { diskModified: 100, deleted: true }, 100, "changed"],
    ["no recorded time", { diskModified: null, deleted: false }, 300, "baseline"],
  ] as const)("%s -> %s", (_, tab, current, expected) => {
    expect(diskStatus(tab, current)).toBe(expected);
  });
});
