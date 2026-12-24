import { describe, expect, it } from "vitest";

import { changeRegions, nextLine, rollbackEdit, type Region, regionLines } from "./changes";

const base = "one\ntwo\nthree\nfour\nfive\n";

function kinds(current: string): string[] {
  return changeRegions(base, current).map(
    (r) => `${r.kind} A${r.fromA}-${r.toA} B${r.fromB}-${r.toB}`,
  );
}

function rollBack(baseText: string, current: string, region: Region): string {
  const edit = rollbackEdit(baseText.split("\n"), region, current);
  return current.slice(0, edit.from) + edit.insert + current.slice(edit.to);
}

describe("changeRegions", () => {
  it("finds no regions in identical texts", () => {
    expect(changeRegions(base, base)).toEqual([]);
  });

  it("classifies added, modified and deleted lines", () => {
    expect(kinds("one\nNEW\ntwo\nthree\nfour\nfive\n")).toEqual(["added A1-1 B1-2"]);
    expect(kinds("one\ntwo\nTHREE\nfour\nfive\n")).toEqual(["modified A2-3 B2-3"]);
    expect(kinds("one\ntwo\nfour\nfive\n")).toEqual(["deleted A2-3 B2-2"]);
  });

  it("reports separate regions in order", () => {
    expect(kinds("ONE\ntwo\nthree\nfour\nextra\nfive\n")).toEqual([
      "modified A0-1 B0-1",
      "added A4-4 B4-5",
    ]);
  });

  it("handles a new file and an emptied file", () => {
    expect(changeRegions("", "a\nb")).toEqual([
      { kind: "modified", fromA: 0, toA: 1, fromB: 0, toB: 2 },
    ]);
    expect(changeRegions("a\nb\n", "").map((r) => r.kind)).toEqual(["deleted"]);
  });

  it("sees a missing final line break", () => {
    expect(kinds("one\ntwo\nthree\nfour\nfive")).toEqual(["deleted A5-6 B5-5"]);
  });
});

describe("rollbackEdit", () => {
  it("restores one region and leaves the others", () => {
    const current = "ONE\ntwo\nthree\nfour\nextra\nfive\n";
    const [first, second] = changeRegions(base, current) as [Region, Region];
    expect(rollBack(base, current, second)).toBe("ONE\ntwo\nthree\nfour\nfive\n");
    expect(rollBack(base, current, first)).toBe("one\ntwo\nthree\nfour\nextra\nfive\n");
  });

  it("puts back deleted lines in the middle and at the end", () => {
    const middle = "one\nfour\nfive\n";
    expect(rollBack(base, middle, changeRegions(base, middle)[0] as Region)).toBe(base);
    const end = "one\ntwo\n";
    expect(rollBack(base, end, changeRegions(base, end)[0] as Region)).toBe(base);
  });

  it("restores a whole text to its base, one region after another", () => {
    const cases: [string, string][] = [
      [base, ""],
      ["", "x\ny\n"],
      [base, "totally\ndifferent\n"],
      ["a\nb\nc", "a\nb\nc\nd"],
      ["a\nb\nc\nd", "a\nb\nc"],
      ["a\nb\nc\nd\ne\nf\n", "x\nb\nc\nd\nZ\nf\ng\n"],
      ["a\nb\n", "a\nb\nc\nd\n"],
    ];
    for (const [from, to] of cases) {
      let current = to;
      for (let guard = 0; guard < 20; guard++) {
        const [region] = changeRegions(from, current);
        if (!region) break;
        current = rollBack(from, current, region);
      }
      expect(current, JSON.stringify([from, to])).toBe(from);
    }
  });

  it("restores randomly edited texts", () => {
    let seed = 7;
    const random = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % n;
    };
    for (let round = 0; round < 200; round++) {
      const lines = Array.from({ length: 1 + random(12) }, () => `l${random(6)}`);
      const edited = lines.filter(() => random(4) !== 0);
      for (let i = 0; i < random(4); i++)
        edited.splice(random(edited.length + 1), 0, `n${random(9)}`);
      const from = lines.join("\n") + (random(2) ? "\n" : "");
      let current = edited.join("\n") + (random(2) ? "\n" : "");
      for (let guard = 0; guard < 40; guard++) {
        const [region] = changeRegions(from, current);
        if (!region) break;
        current = rollBack(from, current, region);
      }
      expect(current, JSON.stringify([from, edited])).toBe(from);
    }
  });
});

describe("navigation", () => {
  it("lists where regions start, keeping a trailing deletion on the last line", () => {
    const regions = changeRegions(base, "one\ntwo\nthree\n");
    expect(regionLines(regions, 4)).toEqual([3]);
  });

  it("finds the next and previous line, wrapping around", () => {
    expect(nextLine([2, 5, 9], 2, 1)).toBe(5);
    expect(nextLine([2, 5, 9], 9, 1)).toBe(2);
    expect(nextLine([2, 5, 9], 5, -1)).toBe(2);
    expect(nextLine([2, 5, 9], 2, -1)).toBe(9);
    expect(nextLine([], 0, 1)).toBeNull();
  });
});
