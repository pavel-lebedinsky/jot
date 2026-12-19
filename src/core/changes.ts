// Where a file differs from its last committed version, line by line, and
// how to undo one such difference. Used by the change markers in the editor.

import { matchLines } from "./linediff";

export type ChangeKind = "added" | "modified" | "deleted";

/** A run of changed lines. Line numbers are 0-based; ranges are half-open. */
export interface Region {
  kind: ChangeKind;
  /** The lines in the base text. */
  fromA: number;
  toA: number;
  /** The lines in the current text; empty for a deletion. */
  fromB: number;
  toB: number;
}

/** Beyond this many differences, markers are not worth drawing. */
export const MAX_REGIONS = 5000;

/** The regions where `current` differs from `base`; both use `\n` line breaks. */
export function changeRegions(base: string, current: string): Region[] {
  const a = base.split("\n");
  const b = current.split("\n");
  const regions: Region[] = [];
  let lineA = 0;
  let lineB = 0;
  for (const match of [...matchLines(a, b), { a: a.length, b: b.length, length: 0 }]) {
    if (match.a > lineA || match.b > lineB) {
      const kind = match.a === lineA ? "added" : match.b === lineB ? "deleted" : "modified";
      regions.push({ kind, fromA: lineA, toA: match.a, fromB: lineB, toB: match.b });
    }
    lineA = match.a + match.length;
    lineB = match.b + match.length;
  }
  return regions;
}

/**
 * The edit that puts `region`'s base lines back into `current`, replacing
 * its changed lines (or inserting the deleted ones).
 */
export function rollbackEdit(
  baseLines: readonly string[],
  region: Region,
  current: string,
): { from: number; to: number; insert: string } {
  const lines = current.split("\n");
  const old = baseLines.slice(region.fromA, region.toA);
  // Offset of the start of line `index`; one past the end for a line after the last.
  const start = (index: number): number => {
    if (index >= lines.length) return current.length + 1;
    let offset = 0;
    for (let i = 0; i < index; i++) offset += (lines[i]?.length ?? 0) + 1;
    return offset;
  };

  if (region.toB < lines.length) {
    return {
      from: start(region.fromB),
      to: start(region.toB),
      insert: old.map((line) => `${line}\n`).join(""),
    };
  }
  // The region reaches the end of the text, which has no line break after it:
  // take the break before it along instead.
  if (region.fromB > 0) {
    return {
      from: start(region.fromB) - 1,
      to: current.length,
      insert: old.map((line) => `\n${line}`).join(""),
    };
  }
  return { from: 0, to: current.length, insert: old.join("\n") };
}

/** The line each region starts at (a deletion at the very end counts as the last line). */
export function regionLines(regions: readonly Region[], lineCount: number): number[] {
  return regions.map((region) => Math.min(region.fromB, lineCount - 1));
}

/** The first of `lines` after `line` (or before it, going backwards), wrapping around. */
export function nextLine(lines: readonly number[], line: number, direction: 1 | -1): number | null {
  if (lines.length === 0) return null;
  const found =
    direction === 1
      ? lines.find((candidate) => candidate > line)
      : [...lines].reverse().find((candidate) => candidate < line);
  return found ?? (direction === 1 ? lines[0] : lines.at(-1)) ?? null;
}
