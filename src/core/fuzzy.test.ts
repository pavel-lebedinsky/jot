import { describe, expect, it } from "vitest";

import { fuzzyMatch, rankItems } from "./fuzzy";

describe("fuzzyMatch", () => {
  it("matches characters in order, ignoring case and spaces", () => {
    expect(fuzzyMatch("apts", "src/app.ts")?.positions).toEqual([4, 6, 8, 9]);
    expect(fuzzyMatch("A pp", "src/app.ts")).not.toBeNull();
    expect(fuzzyMatch("tsa", "src/app.ts")).toBeNull();
  });

  it("matches everything with an empty query", () => {
    expect(fuzzyMatch("", "anything")).toEqual({ score: 0, positions: [] });
  });

  it("prefers compact highlights", () => {
    // Greedy matching alone would pick the first "a" in "abc/a".
    expect(fuzzyMatch("ab", "a_x/ab")?.positions).toEqual([4, 5]);
  });
});

describe("rankItems", () => {
  const files = [
    "src/core/persister.test.ts",
    "src/app.test.ts",
    "src/app.ts",
    "README.md",
    "src/ui/tabbar.ts",
  ];
  const rank = (query: string) => rankItems(query, files, (f) => f).map((r) => r.item);

  it("ranks file-name matches above path matches", () => {
    expect(rank("app")[0]).toBe("src/app.ts");
  });

  it("ranks word starts and consecutive runs higher", () => {
    expect(rank("tb")[0]).toBe("src/ui/tabbar.ts");
    expect(rank("readme")).toEqual(["README.md"]);
  });

  it("drops non-matches and respects the limit", () => {
    expect(rank("zzz")).toEqual([]);
    expect(rankItems("s", files, (f) => f, 2)).toHaveLength(2);
  });

  it("keeps the original order for ties", () => {
    expect(rankItems("", ["b", "a"], (f) => f).map((r) => r.item)).toEqual(["b", "a"]);
  });
});
