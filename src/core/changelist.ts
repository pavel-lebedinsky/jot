// The files shown in the commit panel: grouped, with the user's choice of
// which to commit. Choices survive status refreshes; new changes to files
// Git already tracks start out included, untracked files do not.

import { basename } from "./text";
import { fileState, type GitState } from "./gitstatus";
import type { GitChangedFile } from "./types";

export type Group = "conflicts" | "changes" | "unversioned";

export const GROUP_TITLES: Record<Group, string> = {
  conflicts: "Merge Conflicts",
  changes: "Changes",
  unversioned: "Unversioned Files",
};

const GROUP_ORDER: Group[] = ["conflicts", "changes", "unversioned"];

export interface ChangeRow {
  /** Relative to the repository root. */
  path: string;
  name: string;
  /** The folder the file is in, relative to the root; empty at the top. */
  dir: string;
  xy: string;
  state: GitState;
  renamedFrom: string | null;
  group: Group;
  included: boolean;
}

export type GroupSelection = "all" | "some" | "none";

export class ChangeList {
  private choices = new Map<string, boolean>();
  private rows: ChangeRow[] = [];

  /** Replaces the rows with a new status; keeps choices for files still listed. */
  update(files: readonly GitChangedFile[]): void {
    const kept = new Map<string, boolean>();
    this.rows = files
      // Ignored files are not changes; a folder entry is a nested repository.
      .filter((file) => file.xy !== "!!" && !file.path.endsWith("/"))
      .map((file): ChangeRow => {
        const state = fileState(file.xy);
        const group: Group =
          state === "conflicted" ? "conflicts" : state === "untracked" ? "unversioned" : "changes";
        const choice = this.choices.get(file.path);
        if (choice !== undefined) kept.set(file.path, choice);
        const slash = file.path.lastIndexOf("/");
        return {
          path: file.path,
          name: basename(file.path),
          dir: slash === -1 ? "" : file.path.slice(0, slash),
          xy: file.xy,
          state,
          renamedFrom: file.renamedFrom,
          group,
          included: choice ?? group === "changes",
        };
      })
      .sort((a, b) => a.path.toLowerCase().localeCompare(b.path.toLowerCase()));
    this.choices = kept;
  }

  get all(): readonly ChangeRow[] {
    return this.rows;
  }

  /** The non-empty groups, conflicts first. */
  get groups(): { group: Group; rows: ChangeRow[] }[] {
    return GROUP_ORDER.map((group) => ({
      group,
      rows: this.rows.filter((row) => row.group === group),
    })).filter(({ rows }) => rows.length > 0);
  }

  get conflicts(): number {
    return this.rows.filter((row) => row.group === "conflicts").length;
  }

  get included(): ChangeRow[] {
    return this.rows.filter((row) => row.included && row.group !== "conflicts");
  }

  /** Paths to commit: the included files, and the old names of renamed ones. */
  get commitPaths(): string[] {
    return this.included.flatMap((row) =>
      row.renamedFrom === null ? [row.path] : [row.path, row.renamedFrom],
    );
  }

  toggle(path: string): void {
    const row = this.rows.find((candidate) => candidate.path === path);
    if (row && row.group !== "conflicts") this.set(row, !row.included);
  }

  setGroup(group: Group, included: boolean): void {
    if (group === "conflicts") return;
    for (const row of this.rows) if (row.group === group) this.set(row, included);
  }

  /** Includes only the files at or under `prefixes` (root-relative paths). */
  only(prefixes: readonly string[]): void {
    for (const row of this.rows) {
      if (row.group === "conflicts") continue;
      this.set(
        row,
        prefixes.some((prefix) => row.path === prefix || row.path.startsWith(`${prefix}/`)),
      );
    }
  }

  /** The changed (not untracked, not conflicted) files at or under `prefixes`. */
  changesUnder(prefixes: readonly string[]): ChangeRow[] {
    return this.rows.filter(
      (row) =>
        row.group === "changes" &&
        prefixes.some((prefix) => row.path === prefix || row.path.startsWith(`${prefix}/`)),
    );
  }

  selection(group: Group): GroupSelection {
    const rows = this.rows.filter((row) => row.group === group);
    const count = rows.filter((row) => row.included).length;
    return count === 0 ? "none" : count === rows.length ? "all" : "some";
  }

  private set(row: ChangeRow, included: boolean): void {
    row.included = included;
    this.choices.set(row.path, included);
  }
}

export interface Readiness {
  ready: boolean;
  /** Why not, for the panel to show. */
  hint: string | null;
}

/** Whether a commit can be made now, and if not, what is missing. */
export function readiness(input: {
  message: string;
  amend: boolean;
  merging: boolean;
  conflicts: number;
  included: number;
}): Readiness {
  if (input.conflicts > 0) return { ready: false, hint: "Resolve the merge conflicts first" };
  if (input.message.trim() === "") return { ready: false, hint: "Enter a commit message" };
  if (input.included === 0 && !input.amend && !input.merging) {
    return { ready: false, hint: "Select the files to commit" };
  }
  return { ready: true, hint: null };
}
