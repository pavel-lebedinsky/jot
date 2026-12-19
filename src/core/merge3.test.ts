import { describe, expect, it } from "vitest";

import { autoMerge, joinLines, merge3, splitLines, type MergeChunk } from "./merge3";

const lines = (text: string) => (text === "" ? [] : text.split(" "));

/** Merges space-separated "lines" and describes each chunk compactly. */
function describeMerge(base: string, local: string, remote: string): string[] {
  const [b, l, r] = [lines(base), lines(local), lines(remote)];
  return merge3(b, l, r).map((chunk) => {
    const part = (all: string[], range: MergeChunk["base"]) =>
      all.slice(range.from, range.to).join(" ");
    return chunk.kind === "same"
      ? `same(${part(b, chunk.base)})`
      : `${chunk.kind}(${part(b, chunk.base)}|${part(l, chunk.local)}|${part(r, chunk.remote)})`;
  });
}

function merged(base: string, local: string, remote: string) {
  const [b, l, r] = [lines(base), lines(local), lines(remote)];
  const result = autoMerge(merge3(b, l, r), b, l, r);
  return { text: result.lines.join(" "), conflicts: result.conflicts };
}

describe("merge3", () => {
  it("leaves identical versions as one unchanged chunk", () => {
    expect(describeMerge("a b c", "a b c", "a b c")).toEqual(["same(a b c)"]);
  });

  it("takes a change made on one side only", () => {
    expect(describeMerge("a b c", "a X c", "a b c")).toEqual([
      "same(a)",
      "local(b|X|b)",
      "same(c)",
    ]);
    expect(describeMerge("a b c", "a b c", "a b Y")).toEqual(["same(a b)", "remote(c|c|Y)"]);
    expect(merged("a b c d", "a X c d", "a b c Y")).toEqual({ text: "a X c Y", conflicts: 0 });
  });

  it("accepts the same change made on both sides", () => {
    expect(describeMerge("a b c", "a X c", "a X c")).toEqual(["same(a)", "both(b|X|X)", "same(c)"]);
    expect(merged("a b c", "a X c", "a X c")).toEqual({ text: "a X c", conflicts: 0 });
  });

  it("reports different changes to the same lines as a conflict", () => {
    expect(describeMerge("a b c", "a X c", "a Y c")).toEqual([
      "same(a)",
      "conflict(b|X|Y)",
      "same(c)",
    ]);
    // A conflict keeps the base text until the user decides.
    expect(merged("a b c", "a X c", "a Y c")).toEqual({ text: "a b c", conflicts: 1 });
  });

  it("handles insertions and deletions", () => {
    expect(merged("a b c d", "a b c new d", "a c d")).toEqual({ text: "a c new d", conflicts: 0 });
    expect(merged("", "added", "")).toEqual({ text: "added", conflicts: 0 });
  });

  it("treats lines added by both sides at the same place as a conflict", () => {
    expect(describeMerge("a z", "a L z", "a R z")).toEqual([
      "same(a)",
      "conflict(|L|R)",
      "same(z)",
    ]);
  });

  it("treats changes to adjacent lines as a conflict, like Git", () => {
    expect(merged("a b c", "a X c", "a b Y").conflicts).toBe(1);
  });

  it("keeps separate edits apart", () => {
    const result = merged("1 2 3 4 5 6 7", "1 X 3 4 5 6 7", "1 2 3 4 5 Y 7");
    expect(result).toEqual({ text: "1 X 3 4 5 Y 7", conflicts: 0 });
  });

  it("covers every line of all three versions exactly once", () => {
    const [b, l, r] = [lines("a b c d e f"), lines("a B c e f g"), lines("x a b c d F")];
    const chunks = merge3(b, l, r);
    for (const side of ["base", "local", "remote"] as const) {
      let next = 0;
      for (const chunk of chunks) {
        expect(chunk[side].from).toBe(next);
        next = chunk[side].to;
      }
      expect(next).toBe({ base: b, local: l, remote: r }[side].length);
    }
  });
});

describe("splitLines / joinLines", () => {
  it.each(["", "one", "one\n", "a\nb", "a\nb\n", "\n"])("round-trips %j", (text) => {
    const { lines: split, finalNewline } = splitLines(text);
    expect(joinLines(split, finalNewline)).toBe(text);
  });
});
