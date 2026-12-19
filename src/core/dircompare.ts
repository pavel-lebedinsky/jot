// Describing the result of a folder comparison for display.

import type { ComparedFile } from "./types";

export type FileStatus = "identical" | "different" | "missing";

/** How a file compares across the folders, with a short explanation. */
export function describeFile(
  file: ComparedFile,
  names: readonly string[],
): { status: FileStatus; label: string } {
  const name = (index: number) => names[index] ?? `#${index + 1}`;
  const presentIn = file.groups.flatMap((group, index) => (group === null ? [] : [index]));
  const missingIn = file.groups.flatMap((group, index) => (group === null ? [index] : []));
  const distinct = new Set(presentIn.map((index) => file.groups[index]));

  if (missingIn.length === 0 && distinct.size === 1)
    return { status: "identical", label: "Identical" };
  if (missingIn.length > 0) {
    const where =
      presentIn.length === 1
        ? `Only in ${name(presentIn[0] ?? 0)}`
        : `Missing in ${missingIn.map(name).join(", ")}`;
    const differs = presentIn.length > 1 && distinct.size > 1 ? " (others differ)" : "";
    return { status: "missing", label: where + differs };
  }
  if (file.groups.length === 2) return { status: "different", label: "Different" };
  // Three folders: say which two agree, if any.
  const [a, b, c] = file.groups;
  const label =
    a === b
      ? `${name(2)} differs`
      : b === c
        ? `${name(0)} differs`
        : a === c
          ? `${name(1)} differs`
          : "All different";
  return { status: "different", label };
}

/** Short, distinct display names for folders: their last path segments, more if needed. */
export function shortNames(paths: readonly string[]): string[] {
  const parts = paths.map((path) => path.split(/[\\/]/).filter((part) => part !== ""));
  for (let depth = 1; ; depth++) {
    const names = parts.map((segments) => segments.slice(-depth).join("/"));
    const longest = Math.max(...parts.map((segments) => segments.length));
    if (new Set(names).size === names.length || depth >= longest) return names;
  }
}
