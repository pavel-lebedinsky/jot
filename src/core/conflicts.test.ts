import { describe, expect, it } from "vitest";

import { parseConflicts } from "./conflicts";
import { autoMerge, merge3, splitLines } from "./merge3";

describe("parseConflicts", () => {
  it("splits a conflicted file into both sides", () => {
    const text = [
      "start",
      "<<<<<<< HEAD",
      "ours",
      "=======",
      "theirs",
      ">>>>>>> feature",
      "end",
      "",
    ].join("\n");
    expect(parseConflicts(text)).toEqual({
      local: "start\nours\nend\n",
      base: "start\nend\n",
      remote: "start\ntheirs\nend\n",
      localLabel: "HEAD",
      remoteLabel: "feature",
      conflicts: 1,
    });
  });

  it("uses the base section of diff3-style markers", () => {
    const text = "<<<<<<< ours\nA\n||||||| base\nO\n=======\nB\n>>>>>>> theirs\n";
    expect(parseConflicts(text)).toMatchObject({ local: "A\n", base: "O\n", remote: "B\n" });
  });

  it("counts several conflicts and handles CRLF files", () => {
    const text =
      "<<<<<<< a\r\n1\r\n=======\r\n2\r\n>>>>>>> b\r\nmid\r\n<<<<<<< a\r\n3\r\n=======\r\n4\r\n>>>>>>> b\r\n";
    expect(parseConflicts(text)?.conflicts).toBe(2);
  });

  it("returns null without markers or with unfinished ones", () => {
    expect(parseConflicts("plain text\n")).toBeNull();
    expect(parseConflicts("<<<<<<< a\nx\n=======\ny\n")).toBeNull();
  });

  it("does not mistake similar-looking lines for markers", () => {
    expect(parseConflicts("======== heading\n<<<<<<<< eight\n")).toBeNull();
  });

  it("turns every marked region into a conflict in the merge", () => {
    const parsed = parseConflicts("x\n<<<<<<< a\nL\n=======\nR\n>>>>>>> b\ny\n");
    if (!parsed) throw new Error("expected conflicts");
    const [base, local, remote] = [parsed.base, parsed.local, parsed.remote].map(
      (text) => splitLines(text).lines,
    ) as [string[], string[], string[]];
    expect(autoMerge(merge3(base, local, remote), base, local, remote).conflicts).toBe(1);
  });
});
