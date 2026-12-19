// Three-way merge (the diff3 algorithm): compares two versions, "local"
// (yours) and "remote" (theirs), with the common "base" they both started
// from, and splits the text into chunks that are unchanged, changed on one
// side only, changed identically on both, or in conflict.

import { matchLines } from "./linediff";

/** Half-open range of line indices. */
export interface LineRange {
  from: number;
  to: number;
}

export type ChunkKind =
  /** Identical in all three. */
  | "same"
  /** Changed only locally: take the local lines. */
  | "local"
  /** Changed only remotely: take the remote lines. */
  | "remote"
  /** Changed the same way on both sides. */
  | "both"
  /** Changed differently on both sides: the user decides. */
  | "conflict";

export interface MergeChunk {
  kind: ChunkKind;
  base: LineRange;
  local: LineRange;
  remote: LineRange;
}

export function merge3(
  base: readonly string[],
  local: readonly string[],
  remote: readonly string[],
): MergeChunk[] {
  const toLocal = matchMap(base, local);
  const toRemote = matchMap(base, remote);
  const chunks: MergeChunk[] = [];
  let i = 0;
  let j = 0;
  let k = 0;

  for (;;) {
    // Lines matched in all three versions, in step.
    const start = i;
    while (i < base.length && toLocal[i] === j && toRemote[i] === k) {
      i++;
      j++;
      k++;
    }
    if (i > start) {
      const length = i - start;
      chunks.push({
        kind: "same",
        base: { from: start, to: i },
        local: { from: j - length, to: j },
        remote: { from: k - length, to: k },
      });
    }
    if (i >= base.length && j >= local.length && k >= remote.length) break;

    // The next base line matched on both sides ends the unstable region.
    let next = i;
    while (next < base.length && !((toLocal[next] ?? -1) >= j && (toRemote[next] ?? -1) >= k)) {
      next++;
    }
    const nextLocal = next < base.length ? (toLocal[next] ?? local.length) : local.length;
    const nextRemote = next < base.length ? (toRemote[next] ?? remote.length) : remote.length;

    const region = {
      base: { from: i, to: next },
      local: { from: j, to: nextLocal },
      remote: { from: k, to: nextRemote },
    };
    chunks.push({ kind: classify(region, base, local, remote), ...region });
    i = next;
    j = nextLocal;
    k = nextRemote;
  }
  return chunks;
}

/** For each base line, the index of its matching line in `other`, or -1. */
function matchMap(base: readonly string[], other: readonly string[]): Int32Array {
  const map = new Int32Array(base.length).fill(-1);
  for (const match of matchLines(base, other)) {
    for (let n = 0; n < match.length; n++) map[match.a + n] = match.b + n;
  }
  return map;
}

function classify(
  region: Omit<MergeChunk, "kind">,
  base: readonly string[],
  local: readonly string[],
  remote: readonly string[],
): ChunkKind {
  const baseLines = slice(base, region.base);
  const localLines = slice(local, region.local);
  const remoteLines = slice(remote, region.remote);
  const localChanged = !equal(baseLines, localLines);
  const remoteChanged = !equal(baseLines, remoteLines);
  if (localChanged && remoteChanged) return equal(localLines, remoteLines) ? "both" : "conflict";
  if (localChanged) return "local";
  if (remoteChanged) return "remote";
  return "same";
}

export function slice(lines: readonly string[], range: LineRange): string[] {
  return lines.slice(range.from, range.to);
}

function equal(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((line, index) => line === b[index]);
}

export interface AutoMerged {
  lines: string[];
  /** Where each chunk ended up in `lines`, by chunk index. */
  ranges: LineRange[];
  conflicts: number;
}

/**
 * Applies every non-conflicting change. Conflicts keep the base lines so
 * the user can choose a side (or both) for each.
 */
export function autoMerge(
  chunks: readonly MergeChunk[],
  base: readonly string[],
  local: readonly string[],
  remote: readonly string[],
): AutoMerged {
  const lines: string[] = [];
  const ranges: LineRange[] = [];
  let conflicts = 0;
  for (const chunk of chunks) {
    const from = lines.length;
    switch (chunk.kind) {
      case "local":
      case "both":
        lines.push(...slice(local, chunk.local));
        break;
      case "remote":
        lines.push(...slice(remote, chunk.remote));
        break;
      case "conflict":
        conflicts++;
        lines.push(...slice(base, chunk.base));
        break;
      case "same":
        lines.push(...slice(base, chunk.base));
        break;
    }
    ranges.push({ from, to: lines.length });
  }
  return { lines, ranges, conflicts };
}

/** Text as lines, remembering whether it ended with a line break. */
export interface Lines {
  lines: string[];
  finalNewline: boolean;
}

export function splitLines(text: string): Lines {
  if (text === "") return { lines: [], finalNewline: false };
  const lines = text.split("\n");
  const finalNewline = lines.at(-1) === "";
  if (finalNewline) lines.pop();
  return { lines, finalNewline };
}

export function joinLines(lines: readonly string[], finalNewline: boolean): string {
  if (lines.length === 0) return "";
  return lines.join("\n") + (finalNewline ? "\n" : "");
}
