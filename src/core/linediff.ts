// Line-level diffing (Myers' O(ND) algorithm), used by the three-way merge
// and by "ignore whitespace" comparisons.

/** A run of `length` equal lines starting at `a` in one list and `b` in the other. */
export interface LineMatch {
  a: number;
  b: number;
  length: number;
}

/**
 * Edit distance above which the algorithm gives up on the middle part and
 * treats it as replaced wholesale, keeping time and memory bounded.
 */
const MAX_EDITS = 4000;

/** The longest common subsequence of `a` and `b`, as runs of equal lines. */
export function matchLines(a: readonly string[], b: readonly string[]): LineMatch[] {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }

  const matches: LineMatch[] = [];
  if (start > 0) matches.push({ a: 0, b: 0, length: start });
  matches.push(...myers(a, b, start, endA, start, endB));
  if (endA < a.length) matches.push({ a: endA, b: endB, length: a.length - endA });
  return joinAdjacent(matches);
}

function myers(
  a: readonly string[],
  b: readonly string[],
  a0: number,
  a1: number,
  b0: number,
  b1: number,
): LineMatch[] {
  const n = a1 - a0;
  const m = b1 - b0;
  if (n === 0 || m === 0) return [];
  const max = n + m;
  const offset = max + 1;
  const v = new Int32Array(2 * max + 3);
  // trace[d] holds v[-d-1 .. d+1] as it was before step d.
  const trace: Int32Array[] = [];

  for (let d = 0; d <= max; d++) {
    if (d > MAX_EDITS) return [];
    trace.push(v.slice(offset - d - 1, offset + d + 2));
    for (let k = -d; k <= d; k += 2) {
      const down = k === -d || (k !== d && (v[offset + k - 1] ?? 0) < (v[offset + k + 1] ?? 0));
      let x = down ? (v[offset + k + 1] ?? 0) : (v[offset + k - 1] ?? 0) + 1;
      let y = x - k;
      while (x < n && y < m && a[a0 + x] === b[b0 + y]) {
        x++;
        y++;
      }
      v[offset + k] = x;
      if (x >= n && y >= m) return backtrack(trace, d, n, m, a0, b0);
    }
  }
  return [];
}

function backtrack(
  trace: Int32Array[],
  edits: number,
  n: number,
  m: number,
  a0: number,
  b0: number,
): LineMatch[] {
  const matches: LineMatch[] = [];
  let x = n;
  let y = m;
  for (let d = edits; d > 0; d--) {
    const before = trace[d];
    if (!before) break;
    // `before` starts at diagonal -d-1.
    const at = (k: number) => before[k + d + 1] ?? 0;
    const k = x - y;
    const down = k === -d || (k !== d && at(k - 1) < at(k + 1));
    const prevK = down ? k + 1 : k - 1;
    const prevX = at(prevK);
    const startX = down ? prevX : prevX + 1;
    if (x > startX) matches.push({ a: a0 + startX, b: b0 + startX - k, length: x - startX });
    x = prevX;
    y = prevX - prevK;
  }
  if (x > 0) matches.push({ a: a0, b: b0, length: x });
  return matches.reverse();
}

function joinAdjacent(matches: LineMatch[]): LineMatch[] {
  const joined: LineMatch[] = [];
  for (const match of matches) {
    if (match.length === 0) continue;
    const last = joined.at(-1);
    if (last && last.a + last.length === match.a && last.b + last.length === match.b) {
      last.length += match.length;
    } else {
      joined.push({ ...match });
    }
  }
  return joined;
}

/** A changed region, in character offsets of the two texts. */
export interface TextChange {
  fromA: number;
  toA: number;
  fromB: number;
  toB: number;
}

/**
 * Whole-line differences between two texts, comparing lines by `key`
 * (e.g. with whitespace removed, to ignore whitespace changes).
 */
export function lineChanges(
  a: string,
  b: string,
  key: (line: string) => string = (line) => line,
): TextChange[] {
  const linesA = a.split("\n");
  const linesB = b.split("\n");
  const startsA = lineStarts(linesA);
  const startsB = lineStarts(linesB);
  const offsetA = (line: number) => Math.min(startsA[line] ?? a.length, a.length);
  const offsetB = (line: number) => Math.min(startsB[line] ?? b.length, b.length);

  const changes: TextChange[] = [];
  let lineA = 0;
  let lineB = 0;
  const sentinel = { a: linesA.length, b: linesB.length, length: 0 };
  for (const match of [...matchLines(linesA.map(key), linesB.map(key)), sentinel]) {
    if (match.a > lineA || match.b > lineB) {
      changes.push({
        fromA: offsetA(lineA),
        toA: offsetA(match.a),
        fromB: offsetB(lineB),
        toB: offsetB(match.b),
      });
    }
    lineA = match.a + match.length;
    lineB = match.b + match.length;
  }
  return changes;
}

function lineStarts(lines: readonly string[]): number[] {
  const starts = [0];
  for (const line of lines) starts.push((starts.at(-1) ?? 0) + line.length + 1);
  return starts;
}

/** Collapses runs of whitespace and trims, so only real content differs. */
export function withoutWhitespace(line: string): string {
  return line.replace(/\s+/g, " ").trim();
}

/**
 * The line of the other list that lines up with `line`, given the matches
 * between list `a` and list `b`: inside a run of equal lines the same line,
 * inside a changed region the same distance into the other side's region
 * (or its start, if that is shorter).
 */
export function mapLine(matches: readonly LineMatch[], line: number, from: "a" | "b"): number {
  const to = from === "a" ? "b" : "a";
  let sourceEnd = 0;
  let targetEnd = 0;
  for (const match of matches) {
    const start = match[from];
    if (line < start) {
      const gap = match[to] - targetEnd;
      return targetEnd + Math.min(line - sourceEnd, Math.max(0, gap - 1));
    }
    if (line < start + match.length) return match[to] + (line - start);
    sourceEnd = start + match.length;
    targetEnd = match[to] + match.length;
  }
  return targetEnd + (line - sourceEnd);
}
