// Pure helpers for branches, history and blame: how commits, branches and
// changed files are described, and how long ago things happened.

import type { BranchInfo, FileChange } from "./types";

export function shortHash(hash: string): string {
  return hash.slice(0, 7);
}

const UNITS: [limit: number, seconds: number, name: string][] = [
  [60, 1, "second"],
  [3600, 60, "minute"],
  [86_400, 3600, "hour"],
  [2_592_000, 86_400, "day"],
  [31_536_000, 2_592_000, "month"],
  [Infinity, 31_536_000, "year"],
];

/** Git's progress line cut to what fits the status bar: `Writing objects 45%`. */
export function shortProgress(line: string): string {
  const text = line.replace(/^remote: /, "");
  const percent = /^([^:]+):\s+(\d+%)/.exec(text);
  return percent ? `${percent[1]} ${percent[2]}` : text.replace(/,? done\.$/, "");
}

/** "3 days ago", given Unix seconds and the time now in milliseconds. */
export function relativeTime(unixSeconds: number, nowMs: number): string {
  const elapsed = Math.max(0, Math.floor(nowMs / 1000 - unixSeconds));
  if (elapsed < 10) return "just now";
  for (const [limit, seconds, name] of UNITS) {
    if (elapsed < limit) {
      const count = Math.floor(elapsed / seconds);
      return `${count} ${name}${count === 1 ? "" : "s"} ago`;
    }
  }
  return "";
}

/** The date as `2025-03-07`, in local time. */
export function shortDate(unixSeconds: number): string {
  const date = new Date(unixSeconds * 1000);
  const two = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

/** How old a blamed line is, as a bucket from 0 (newest) to 4, for coloring. */
export function ageBucket(unixSeconds: number, nowMs: number): number {
  const days = (nowMs / 1000 - unixSeconds) / 86_400;
  if (days < 7) return 0;
  if (days < 30) return 1;
  if (days < 180) return 2;
  if (days < 730) return 3;
  return 4;
}

const STATUS_NAMES: Record<string, string> = {
  A: "Added",
  M: "Modified",
  D: "Deleted",
  R: "Renamed",
  C: "Copied",
  T: "Type changed",
};

export function changeLabel(change: FileChange): string {
  return change.oldPath === null ? change.path : `${change.oldPath} → ${change.path}`;
}

export function changeStatusName(change: FileChange): string {
  return STATUS_NAMES[change.status] ?? change.status;
}

/**
 * Branches in the order a popup lists them: the current one, the other
 * local ones, then remote ones that have no local branch of the same name.
 */
export function orderBranches(branches: readonly BranchInfo[]): BranchInfo[] {
  const local = new Set(branches.filter((b) => !b.remote).map((b) => b.name));
  const shown = branches.filter((branch) => {
    if (!branch.remote) return true;
    const short = branch.name.slice(branch.name.indexOf("/") + 1);
    return !local.has(short);
  });
  const rank = (branch: BranchInfo): number => (branch.current ? 0 : branch.remote ? 2 : 1);
  return [...shown].sort((a, b) => rank(a) - rank(b) || b.date - a.date);
}

/** Whether a failed push was refused because the remote has newer commits. */
export function isRejectedPush(message: string): boolean {
  return /\[rejected\]|non-fast-forward|fetch first|Updates were rejected/i.test(message);
}

/** Whether a failed merge, rebase or pull stopped on conflicts. */
export function hasConflicts(message: string): boolean {
  return /CONFLICT|Automatic merge failed|could not apply|fix conflicts/i.test(message);
}

/** A valid-looking branch name, or why not. */
export function branchNameProblem(name: string): string | null {
  if (name.trim() === "") return "Enter a branch name";
  if (/\s/.test(name)) return "A branch name cannot contain spaces";
  if (/[~^:?*[\\]|\.\.|@\{|\/\/|^[-/]|[/.]$|\.lock$/.test(name)) {
    return `"${name}" is not a valid branch name`;
  }
  return null;
}

export type RefKind = "head" | "branch" | "remote" | "tag";

export interface RefLabel {
  name: string;
  kind: RefKind;
}

/**
 * Git's decoration of a commit (`HEAD -> main`, `tag: v1`, `origin/main`)
 * as labels. `remotes` names the remote branches, which look like local
 * ones with a slash.
 */
export function describeRefs(refs: readonly string[], remotes: ReadonlySet<string>): RefLabel[] {
  const labels: RefLabel[] = refs.map((ref) => {
    if (ref.startsWith("HEAD -> ")) return { name: ref.slice("HEAD -> ".length), kind: "head" };
    if (ref === "HEAD") return { name: "HEAD", kind: "head" };
    if (ref.startsWith("tag: ")) return { name: ref.slice("tag: ".length), kind: "tag" };
    return { name: ref, kind: remotes.has(ref) ? "remote" : "branch" };
  });
  const rank: Record<RefKind, number> = { head: 0, branch: 1, remote: 2, tag: 3 };
  return labels.sort((a, b) => rank[a.kind] - rank[b.kind]);
}
