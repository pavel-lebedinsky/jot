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

/** How many characters of an unsaved tab's first line its title shows. */
export const TITLE_LENGTH = 20;
/** How much of an unsaved tab's text is searched for a line to name it after. */
export const TITLE_SCAN = 4096;

/**
 * A saved tab is named after its file. An unsaved one is named after the first
 * line of its text that is not blank, cut to 20 characters with "..." when longer.
 */
/** The title of a tab showing `path` as of commit `rev`: `name @ 1a2b3c4`. */
export function versionTitle(path: string, rev: string): string {
  return `${basename(path)} @ ${/^[0-9a-f]{40,64}$/.test(rev) ? rev.slice(0, 7) : rev}`;
}

export function tabTitle(path: string | null, text = ""): string {
  if (path !== null) return basename(path);
  const trimmed = firstNonBlankLine(text);
  if (trimmed === null) return UNTITLED;
  const chars = Array.from(trimmed);
  return chars.length > TITLE_LENGTH ? `${chars.slice(0, TITLE_LENGTH).join("")}...` : trimmed;
}

/** The first line of `text` with something on it, trimmed; `null` if there is none. */
function firstNonBlankLine(text: string): string | null {
  for (let start = 0; start < text.length;) {
    const end = text.indexOf("\n", start);
    const line = text.slice(start, end === -1 ? text.length : end).trim();
    if (line !== "") return line;
    if (end === -1) break;
    start = end + 1;
  }
  return null;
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
