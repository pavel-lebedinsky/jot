import { describe, expect, it } from "vitest";

import { lineChanges, matchLines, withoutWhitespace, type LineMatch, mapLine } from "./linediff";

/** Rebuilds the common lines from matches, and checks they really are equal. */
function common(a: string[], b: string[], matches: LineMatch[]): string[] {
  return matches.flatMap((m) => {
    const fromA = a.slice(m.a, m.a + m.length);
    expect(b.slice(m.b, m.b + m.length)).toEqual(fromA);
    return fromA;
  });
}

/** Length of a longest common subsequence, by plain dynamic programming. */
function lcsLength(a: string[], b: string[]): number {
  const row = new Array<number>(b.length + 1).fill(0);
  for (const x of a) {
    let diagonal = 0;
    for (let j = 1; j <= b.length; j++) {
      const above = row[j] ?? 0;
      row[j] = x === b[j - 1] ? diagonal + 1 : Math.max(above, row[j - 1] ?? 0);
      diagonal = above;
    }
  }
  return row[b.length] ?? 0;
}

describe("matchLines", () => {
  it.each([
    [[], []],
    [["a"], []],
    [[], ["a"]],
    [
      ["a", "b", "c"],
      ["a", "b", "c"],
    ],
    [
      ["a", "b", "c"],
      ["a", "x", "c"],
    ],
    [
      ["a", "b", "c", "a", "b", "b", "a"],
      ["c", "b", "a", "b", "a", "c"],
    ],
    [["x", "a", "y"], ["a"]],
    [
      ["1", "2", "3", "4", "5"],
      ["0", "1", "3", "5", "6"],
    ],
  ])("finds a longest common subsequence of %j and %j", (a, b) => {
    const matches = matchLines(a, b);
    expect(common(a, b, matches)).toHaveLength(lcsLength(a, b));
  });

  it("keeps matches in increasing order without overlaps", () => {
    const a = "the quick brown fox jumps over the lazy dog".split(" ");
    const b = "a quick brown cat jumps over a lazy dog today".split(" ");
    const matches = matchLines(a, b);
    for (let i = 1; i < matches.length; i++) {
      const prev = matches[i - 1];
      const next = matches[i];
      if (!prev || !next) continue;
      expect(next.a).toBeGreaterThanOrEqual(prev.a + prev.length);
      expect(next.b).toBeGreaterThanOrEqual(prev.b + prev.length);
    }
    expect(common(a, b, matches)).toHaveLength(lcsLength(a, b));
  });

  it("agrees with brute force on random inputs", () => {
    let seed = 7;
    const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    for (let round = 0; round < 200; round++) {
      const make = () =>
        Array.from({ length: Math.floor(random() * 12) }, () =>
          "abcd".charAt(Math.floor(random() * 4)),
        );
      const a = make();
      const b = make();
      expect(common(a, b, matchLines(a, b))).toHaveLength(lcsLength(a, b));
    }
  });
});

describe("lineChanges", () => {
  it("reports changed lines as character ranges", () => {
    const a = "one\ntwo\nthree\n";
    const b = "one\nTWO\nthree\nfour\n";
    expect(lineChanges(a, b)).toEqual([
      { fromA: 4, toA: 8, fromB: 4, toB: 8 },
      { fromA: 14, toA: 14, fromB: 14, toB: 19 },
    ]);
  });

  it("can ignore whitespace", () => {
    const a = "if (x) {\n  run();\n}\n";
    const b = "if (x)  {\n\trun();\n}\n";
    expect(lineChanges(a, b, withoutWhitespace)).toEqual([]);
    expect(lineChanges(a, b)).toHaveLength(1);
  });

  it("finds nothing in identical texts", () => {
    expect(lineChanges("same\n", "same\n")).toEqual([]);
  });
});

describe("mapLine", () => {
  // a: x 1 2 y   b: x 9 y z
  const matches = matchLines(["x", "1", "2", "y"], ["x", "9", "y", "z"]);

  it("maps equal lines to each other", () => {
    expect(mapLine(matches, 0, "a")).toBe(0);
    expect(mapLine(matches, 3, "a")).toBe(2);
    expect(mapLine(matches, 2, "b")).toBe(3);
  });

  it("maps changed lines into the other side's changed region", () => {
    expect(mapLine(matches, 1, "a")).toBe(1);
    // The other region has one line only.
    expect(mapLine(matches, 2, "a")).toBe(1);
    expect(mapLine(matches, 1, "b")).toBe(1);
  });

  it("maps lines after the last match by their distance from it", () => {
    expect(mapLine(matches, 3, "b")).toBe(4);
  });
});
