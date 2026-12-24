import { describe, expect, it } from "vitest";

import { type GraphCommit, type GraphRow, layoutGraph, linearParents } from "./loggraph";

const c = (hash: string, ...parents: string[]): GraphCommit => ({ hash, parents });

/** A row as text: the dot's column, then each line as kind:from>to. */
function sketch(row: GraphRow): string {
  const lines = row.lines.map((line) => `${line.kind}:${line.from}>${line.to}`).sort();
  return `${row.column} ${lines.join(" ")}`.trim();
}

describe("layoutGraph", () => {
  it("draws a straight history as one track in one color", () => {
    const rows = layoutGraph([c("c", "b"), c("b", "a"), c("a")]);
    expect(rows.map(sketch)).toEqual(["0 out:0>0", "0 in:0>0 out:0>0", "0 in:0>0"]);
    expect(new Set(rows.map((row) => row.color)).size).toBe(1);
    expect(rows.map((row) => row.width)).toEqual([1, 1, 1]);
  });

  it("opens a second track at a merge and joins it where the branch started", () => {
    //   m        merge of x into y
    //   |\
    //   y |
    //   | x
    //   |/
    //   b
    const rows = layoutGraph([c("m", "y", "x"), c("y", "b"), c("x", "b"), c("b")]);
    expect(rows.map(sketch)).toEqual([
      "0 out:0>0 out:0>1",
      "0 in:0>0 out:0>0 through:1>1",
      "1 in:1>1 out:1>1 through:0>0",
      "0 in:0>0 in:1>0",
    ]);
    expect(rows[0]?.merge).toBe(true);
    // The merged branch has its own color until it joins.
    expect(rows[2]?.color).not.toBe(rows[1]?.color);
    expect(rows[3]?.color).toBe(rows[0]?.color);
  });

  it("joins every track waiting for the same commit (a branch point)", () => {
    // Two tips, a and b, both from base.
    const rows = layoutGraph([c("a", "base"), c("b", "base"), c("base")]);
    expect(rows.map(sketch)).toEqual(["0 out:0>0", "1 out:1>1 through:0>0", "0 in:0>0 in:1>0"]);
    expect(rows[2]?.width).toBe(2);
  });

  it("keeps the tracks of parents not loaded yet open to the bottom", () => {
    const rows = layoutGraph([c("a", "older")]);
    expect(rows.map(sketch)).toEqual(["0 out:0>0"]);
  });

  it("reuses a freed column for a new branch", () => {
    // After x joins at b, column 1 is free again for z.
    const rows = layoutGraph([
      c("m", "y", "x"),
      c("y", "b"),
      c("x", "b"),
      c("b", "a"),
      c("z", "a"),
      c("a"),
    ]);
    expect(rows[4]?.column).toBe(1);
    expect(Math.max(...rows.map((row) => row.width))).toBe(2);
  });

  it("starts a commit nothing leads to in a free column", () => {
    const rows = layoutGraph([c("a", "root1"), c("other"), c("root1")]);
    expect(rows[1]?.column).toBe(1);
    expect(rows[2]?.column).toBe(0);
  });

  it("keeps a merge's second parent on its own track until that commit", () => {
    // x2 already leads to x; merge m needs x too. Joining early would make
    // y look like a parent of x2.
    const rows = layoutGraph([c("x2", "x"), c("m", "y", "x"), c("y"), c("x")]);
    expect(rows.map(sketch)).toEqual([
      "0 out:0>0",
      "1 out:1>1 out:1>2 through:0>0",
      "1 in:1>1 through:0>0 through:2>2",
      "0 in:0>0 in:2>0",
    ]);
  });
});

describe("linearParents", () => {
  it("links each commit to the next one listed", () => {
    expect(linearParents([c("c", "zz"), c("b", "yy", "q"), c("a")])).toEqual([
      c("c", "b"),
      c("b", "a"),
      c("a"),
    ]);
  });
});
