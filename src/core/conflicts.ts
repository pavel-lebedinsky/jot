// Reading Git conflict markers, so a file left conflicted by a merge or
// rebase can be resolved in the three-way merge view.
//
//   <<<<<<< ours
//   our lines
//   ||||||| base        (only with merge.conflictStyle = diff3 or zdiff3)
//   base lines
//   =======
//   their lines
//   >>>>>>> theirs

export interface ConflictedFile {
  local: string;
  base: string;
  remote: string;
  /** Labels after the markers, e.g. "HEAD" and a branch name. */
  localLabel: string;
  remoteLabel: string;
  conflicts: number;
}

const OURS = /^<{7}(?: (.*))?$/;
const BASE = /^\|{7}(?: .*)?$/;
const SPLIT = /^={7}$/;
const THEIRS = /^>{7}(?: (.*))?$/;

type Section = "outside" | "local" | "base" | "remote";

/**
 * Splits a conflicted file into its local, base and remote versions, or
 * returns null if it has no (or malformed) conflict markers. Without a base
 * section, the base of each conflict is empty, so every marked region stays
 * a conflict in the merge view.
 */
export function parseConflicts(text: string): ConflictedFile | null {
  const out = { local: [] as string[], base: [] as string[], remote: [] as string[] };
  let section: Section = "outside";
  let conflicts = 0;
  let localLabel = "";
  let remoteLabel = "";

  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  for (const line of lines) {
    switch (section) {
      case "outside": {
        const start = OURS.exec(line);
        if (start) {
          section = "local";
          conflicts++;
          localLabel ||= start[1] ?? "";
        } else {
          out.local.push(line);
          out.base.push(line);
          out.remote.push(line);
        }
        break;
      }
      case "local":
        if (BASE.test(line)) section = "base";
        else if (SPLIT.test(line)) section = "remote";
        else out.local.push(line);
        break;
      case "base":
        if (SPLIT.test(line)) section = "remote";
        else out.base.push(line);
        break;
      case "remote": {
        const end = THEIRS.exec(line);
        if (end) {
          section = "outside";
          remoteLabel ||= end[1] ?? "";
        } else {
          out.remote.push(line);
        }
        break;
      }
    }
  }
  if (conflicts === 0 || section !== "outside") return null;
  return {
    local: out.local.join("\n"),
    base: out.base.join("\n"),
    remote: out.remote.join("\n"),
    localLabel,
    remoteLabel,
    conflicts,
  };
}
