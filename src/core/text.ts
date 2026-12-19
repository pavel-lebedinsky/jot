export type LineEnding = "\n" | "\r\n";

/** The line ending a file uses, judged by its first line break. */
export function detectLineEnding(text: string): LineEnding {
  const firstBreak = text.indexOf("\n");
  return firstBreak > 0 && text[firstBreak - 1] === "\r" ? "\r\n" : "\n";
}

/** The folder part of a `/`-separated path; empty for a bare name. */
export function dirname(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash === -1 ? "" : path.slice(0, slash);
}

export function basename(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, "");
  const name = trimmed.split(/[\\/]/).pop();
  return name || path;
}

export const UNTITLED = "Untitled";

export function tabTitle(path: string | null): string {
  return path === null ? UNTITLED : basename(path);
}

/** Turns anything thrown (including backend `{ kind, message }` errors) into text. */
export function errorMessage(error: unknown): string {
  if (typeof error === "string") return error;
  if (
    typeof error === "object" &&
    error !== null &&
    "message" in error &&
    typeof error.message === "string"
  ) {
    return error.message;
  }
  return String(error);
}

/** Converts Windows and old Mac line breaks to `\n`. */
export function normalizeNewlines(text: string): string {
  return text.replace(/\r\n?/g, "\n");
}

export interface TextChange {
  from: number;
  to: number;
  insert: string;
}

/**
 * The smallest single replacement that turns `before` into `after`, found by
 * trimming their common prefix and suffix. Applying a reload this way keeps
 * the cursor and scroll position wherever the text did not change.
 */
export function diffRange(before: string, after: string): TextChange | null {
  if (before === after) return null;
  let start = 0;
  const shortest = Math.min(before.length, after.length);
  while (start < shortest && before.charCodeAt(start) === after.charCodeAt(start)) start++;
  let endBefore = before.length;
  let endAfter = after.length;
  while (
    endBefore > start &&
    endAfter > start &&
    before.charCodeAt(endBefore - 1) === after.charCodeAt(endAfter - 1)
  ) {
    endBefore--;
    endAfter--;
  }
  return { from: start, to: endBefore, insert: after.slice(start, endAfter) };
}

/** Joins a folder and a `/`-separated relative path using the folder's style. */
export function joinPath(folder: string, relative: string): string {
  const windows = folder.includes("\\") && !folder.includes("/");
  const separator = windows ? "\\" : "/";
  const tail = windows ? relative.replace(/\//g, "\\") : relative;
  return folder.endsWith(separator) ? folder + tail : folder + separator + tail;
}
