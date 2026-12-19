import { describe, expect, it } from "vitest";

import {
  ageBucket,
  branchNameProblem,
  changeLabel,
  describeRefs,
  hasConflicts,
  isRejectedPush,
  orderBranches,
  relativeTime,
  shortDate,
  shortHash,
} from "./githistory";
import type { BranchInfo } from "./types";

const NOW = Date.UTC(2025, 5, 15, 12, 0, 0);
const ago = (seconds: number) => NOW / 1000 - seconds;

describe("relativeTime", () => {
  it.each([
    [3, "just now"],
    [59, "59 seconds ago"],
    [60, "1 minute ago"],
    [7200, "2 hours ago"],
    [86_400 * 3, "3 days ago"],
    [86_400 * 45, "1 month ago"],
    [86_400 * 800, "2 years ago"],
  ])("%d seconds is %s", (seconds, expected) => {
    expect(relativeTime(ago(seconds), NOW)).toBe(expected);
  });

  it("treats a date in the future as now", () => {
    expect(relativeTime(ago(-500), NOW)).toBe("just now");
  });
});

describe("shortDate and shortHash", () => {
  it("formats a date with two-digit parts", () => {
    expect(shortDate(new Date(2025, 2, 7).getTime() / 1000)).toBe("2025-03-07");
  });

  it("shortens a hash to seven characters", () => {
    expect(shortHash("0123456789abcdef")).toBe("0123456");
  });
});

describe("ageBucket", () => {
  it("is 0 for last week and grows with age", () => {
    const days = (n: number) => ageBucket(ago(n * 86_400), NOW);
    expect([days(1), days(10), days(90), days(400), days(2000)]).toEqual([0, 1, 2, 3, 4]);
  });
});

describe("orderBranches", () => {
  const branch = (name: string, patch: Partial<BranchInfo> = {}): BranchInfo => ({
    name,
    remote: false,
    current: false,
    upstream: null,
    date: 0,
    ...patch,
  });

  it("lists the current branch first, then local ones, newest first, then remote ones", () => {
    const ordered = orderBranches([
      branch("old", { date: 1 }),
      branch("origin/other", { remote: true, date: 99 }),
      branch("new", { date: 50 }),
      branch("main", { current: true, date: 10 }),
    ]);
    expect(ordered.map((b) => b.name)).toEqual(["main", "new", "old", "origin/other"]);
  });

  it("leaves out remote branches that already have a local branch", () => {
    const ordered = orderBranches([
      branch("main", { current: true }),
      branch("origin/main", { remote: true }),
      branch("origin/feature/x", { remote: true }),
      branch("feature/x"),
    ]);
    expect(ordered.map((b) => b.name)).toEqual(["main", "feature/x"]);
  });
});

describe("messages", () => {
  it("recognizes a rejected push", () => {
    expect(isRejectedPush("! [rejected] main -> main (non-fast-forward)")).toBe(true);
    expect(isRejectedPush("error: failed to push some refs (fetch first)")).toBe(true);
    expect(isRejectedPush("fatal: no remote")).toBe(false);
  });

  it("recognizes conflicts", () => {
    expect(hasConflicts("CONFLICT (content): Merge conflict in a")).toBe(true);
    expect(hasConflicts("Automatic merge failed; fix conflicts")).toBe(true);
    expect(hasConflicts("fatal: not a git repository")).toBe(false);
  });

  it("describes renames", () => {
    expect(changeLabel({ status: "R", path: "b", oldPath: "a" })).toBe("a → b");
    expect(changeLabel({ status: "M", path: "b", oldPath: null })).toBe("b");
  });
});

describe("branchNameProblem", () => {
  it.each(["feature/login", "fix-1", "v1.2", "ünï"])("accepts %s", (name) => {
    expect(branchNameProblem(name)).toBeNull();
  });

  it.each([
    "",
    "  ",
    "a b",
    "a..b",
    "a~1",
    "a:b",
    "/a",
    "a/",
    "a//b",
    "-x",
    "a.lock",
    "a@{1}",
    "a.",
  ])("rejects %j", (name) => {
    expect(branchNameProblem(name)).not.toBeNull();
  });
});

describe("describeRefs", () => {
  it("labels the checked-out branch, branches, remote branches and tags in that order", () => {
    const labels = describeRefs(
      ["tag: v1", "origin/main", "HEAD -> main", "feature/x"],
      new Set(["origin/main"]),
    );
    expect(labels).toEqual([
      { name: "main", kind: "head" },
      { name: "feature/x", kind: "branch" },
      { name: "origin/main", kind: "remote" },
      { name: "v1", kind: "tag" },
    ]);
  });

  it("labels a detached HEAD", () => {
    expect(describeRefs(["HEAD"], new Set())).toEqual([{ name: "HEAD", kind: "head" }]);
  });
});
