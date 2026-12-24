// The branch tracks beside the Git log: which column each commit sits in,
// and the lines through each row that join commits to their parents. Each
// row is drawn on its own, so a row lists every line crossing it.
//
// Lanes are columns waiting for a commit (a parent of something above). A
// commit takes the first lane waiting for it, or a free one; every other lane
// waiting for it joins it there (a branch point). Its first parent continues
// in its lane, keeping the color; other parents (a merge) start new lanes in
// new colors. A parent's lane never joins another early, even one waiting for
// the same commit: commits listed in between would look like its parent.

export interface GraphCommit {
  hash: string;
  parents: readonly string[];
}

/** A line in one row. Columns count from 0, rows run from top to bottom. */
export interface GraphLine {
  /**
   * `through`: top to bottom, in one column. `in`: from the top of column
   * `from` to the commit's dot. `out`: from the dot to the bottom of column `to`.
   */
  kind: "through" | "in" | "out";
  from: number;
  to: number;
  /** An index into the palette; a branch keeps its color down the log. */
  color: number;
}

export interface GraphRow {
  /** The column of the commit's dot. */
  column: number;
  color: number;
  lines: GraphLine[];
  /** How many columns the row uses. */
  width: number;
  /** A merge commit (more than one parent). */
  merge: boolean;
}

interface Lane {
  /** The commit this lane is waiting for. */
  hash: string;
  color: number;
}

export function layoutGraph(commits: readonly GraphCommit[]): GraphRow[] {
  const lanes: (Lane | null)[] = [];
  let colors = 0;
  const rows: GraphRow[] = [];

  for (const commit of commits) {
    const lines: GraphLine[] = [];
    const incoming = lanes.flatMap((lane, index) => (lane?.hash === commit.hash ? [index] : []));
    const first = incoming[0];
    const column = first ?? freeLane(lanes);
    const color = first === undefined ? colors++ : (lanes[first]?.color ?? colors++);

    // Lanes that do not end here pass straight through.
    for (const [index, lane] of lanes.entries()) {
      if (lane !== null && !incoming.includes(index)) {
        lines.push({ kind: "through", from: index, to: index, color: lane.color });
      }
    }
    for (const index of incoming) {
      lines.push({ kind: "in", from: index, to: column, color: lanes[index]?.color ?? color });
      lanes[index] = null;
    }

    for (const [order, parent] of commit.parents.entries()) {
      const target = order === 0 ? column : freeLane(lanes);
      const laneColor = order === 0 ? color : colors++;
      lanes[target] = { hash: parent, color: laneColor };
      lines.push({ kind: "out", from: column, to: target, color: laneColor });
    }

    while (lanes.length > 0 && lanes[lanes.length - 1] === null) lanes.pop();
    const width = Math.max(column, ...lines.flatMap((line) => [line.from, line.to])) + 1;
    rows.push({ column, color, lines, width, merge: commit.parents.length > 1 });
  }
  return rows;
}

/** The first empty lane, or a new one at the end. */
function freeLane(lanes: (Lane | null)[]): number {
  const free = lanes.indexOf(null);
  if (free !== -1) return free;
  lanes.push(null);
  return lanes.length - 1;
}

/**
 * A straight history: each commit's parent is the next one listed. For a
 * file's history, which Git follows across renames as a single line.
 */
export function linearParents(commits: readonly GraphCommit[]): GraphCommit[] {
  return commits.map((commit, index) => {
    const next = commits[index + 1];
    return { hash: commit.hash, parents: next ? [next.hash] : [] };
  });
}
