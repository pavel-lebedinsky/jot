// Paths inside a repository. Git spells them relative to the repository's
// top folder with `/`; the app has them absolute, with `\` on Windows. Every
// conversion between the two goes through here.

/** Whether `path` is a Windows path (`C:\…`, `c:/…` or `\\server\…`). */
function isWindowsPath(path: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(path) || path.startsWith("\\\\");
}

/** `path` with `/` separators and no trailing one; lower case on Windows, where case does not matter. */
function comparable(path: string, windows: boolean): string {
  const slashes = windows ? path.replace(/\\/g, "/") : path;
  const trimmed = slashes.length > 1 ? slashes.replace(/\/+$/, "") : slashes;
  return windows ? trimmed.toLowerCase() : trimmed;
}

/**
 * `path` relative to `root`, as Git spells it (`/` separators); `""` for the
 * root itself; `null` if `path` is outside it.
 */
export function relativeTo(root: string, path: string): string | null {
  const windows = isWindowsPath(root);
  const top = comparable(root, windows);
  const full = comparable(path, windows);
  if (full === top) return "";
  const prefix = top.endsWith("/") ? top : `${top}/`;
  if (!full.startsWith(prefix)) return null;
  // Same length as `full`, in the original case.
  const spelled = windows ? path.replace(/\\/g, "/") : path;
  return spelled.slice(prefix.length).replace(/\/+$/, "");
}

/** Whether the Git path `path` is `prefix` or inside it; `""` is the whole repository. */
export function isUnder(path: string, prefix: string): boolean {
  return prefix === "" || path === prefix || path.startsWith(`${prefix}/`);
}
