// Turning `git status` into what the file tree and status bar show: one
// state per file, states folded up to the folders that contain them, and
// the branch label.

import { joinPath } from "./text";
import type { GitBranch, GitDetection, GitStatus } from "./types";

export type GitState =
  "modified" | "added" | "deleted" | "renamed" | "untracked" | "ignored" | "conflicted";

/** A folder that contains changed files. */
export type RowState = GitState | "changed";

export const STATE_LABELS: Record<RowState, string> = {
  modified: "Modified",
  added: "Added",
  deleted: "Deleted",
  renamed: "Renamed",
  untracked: "Untracked",
  ignored: "Ignored",
  conflicted: "Conflicted",
  changed: "Contains changes",
};

/** Codes Git uses for the ways a merge can leave a file unresolved. */
const CONFLICTS = new Set(["DD", "AU", "UD", "UA", "DU", "AA", "UU"]);

/** The state for Git's two-letter status code. */
export function fileState(xy: string): GitState {
  if (xy === "??") return "untracked";
  if (xy === "!!") return "ignored";
  if (CONFLICTS.has(xy)) return "conflicted";
  if (xy.includes("A") || xy.includes("C")) return "added";
  if (xy.includes("R")) return "renamed";
  if (xy.includes("D")) return "deleted";
  return "modified";
}

/** States by absolute path, as the file tree looks them up. */
export class GitStates {
  constructor(
    private readonly root: string,
    private readonly states: ReadonlyMap<string, RowState>,
    private readonly ignoredFolders: ReadonlySet<string>,
  ) {}

  /** The state of `path`; files inside an ignored folder are ignored too. */
  get(path: string): RowState | null {
    const own = this.states.get(path);
    if (own !== undefined) return own;
    for (let parent = parentOf(path); parent.length > this.root.length; parent = parentOf(parent)) {
      if (this.ignoredFolders.has(parent)) return "ignored";
    }
    return null;
  }
}

function parentOf(path: string): string {
  return path.slice(0, Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")));
}

export function buildStates(status: GitStatus): GitStates {
  const states = new Map<string, RowState>();
  const ignoredFolders = new Set<string>();

  for (const file of status.files) {
    const state = fileState(file.xy);
    const isFolder = file.path.endsWith("/");
    const path = joinPath(status.root, isFolder ? file.path.slice(0, -1) : file.path);
    states.set(path, state);
    if (state === "ignored") {
      if (isFolder) ignoredFolders.add(path);
      continue;
    }
    // Folders on the way down show that something inside them changed; a
    // conflict inside outranks everything else.
    for (
      let parent = parentOf(path);
      parent.length > status.root.length;
      parent = parentOf(parent)
    ) {
      const known = states.get(parent);
      if (known === "conflicted") continue;
      if (state === "conflicted" || known === undefined) {
        states.set(parent, state === "conflicted" ? "conflicted" : "changed");
      }
    }
  }
  return new GitStates(status.root, states, ignoredFolders);
}

/** Whether the working tree has changes (ignored files do not count). */
export function isDirty(status: GitStatus): boolean {
  return status.files.some((file) => file.xy !== "!!");
}

/** The branch as shown in the status bar, in two parts so a long name can be cut short. */
export function branchParts(branch: GitBranch, dirty: boolean): { name: string; counts: string } {
  const name = branch.name ?? `detached at ${branch.oid?.slice(0, 7) ?? "?"}`;
  const counts: string[] = [];
  if (branch.ahead > 0) counts.push(`↑${branch.ahead}`);
  if (branch.behind > 0) counts.push(`↓${branch.behind}`);
  return { name: `⎇ ${name}${dirty ? "*" : ""}`, counts: counts.join(" ") };
}

/** The branch as one line: `⎇ main* ↑2 ↓1`. */
export function branchLabel(branch: GitBranch, dirty: boolean): string {
  const { name, counts } = branchParts(branch, dirty);
  return counts === "" ? name : `${name} ${counts}`;
}

/** A longer description of the branch, for the status bar's tooltip. */
export function branchTooltip(branch: GitBranch, dirty: boolean): string {
  const lines = [branch.name === null ? "HEAD is detached" : `Branch ${branch.name}`];
  if (branch.upstream !== null) {
    lines.push(`Upstream ${branch.upstream}: ${branch.ahead} ahead, ${branch.behind} behind`);
  } else if (branch.name !== null) {
    lines.push("No upstream branch");
  }
  lines.push(dirty ? "Uncommitted changes" : "No uncommitted changes");
  return lines.join("\n");
}

/** What the status bar says about the repository. */
export interface GitSummary {
  /** `⎇ main*`; the part that may be cut short. */
  name: string;
  /** `↑2 ↓1`, always shown in full; may be empty. */
  counts: string;
  tooltip: string;
}

/** The branch of a repository; `null` when there is none, so nothing is shown. */
export function summarize(detection: GitDetection): GitSummary | null {
  if (detection.kind !== "repository") return null;
  const dirty = isDirty(detection);
  const { name, counts } = branchParts(detection.branch, dirty);
  return {
    name,
    counts: detection.truncated ? [counts, "(partial)"].filter(Boolean).join(" ") : counts,
    tooltip: branchTooltip(detection.branch, dirty),
  };
}
