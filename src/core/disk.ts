// Deciding what a file's state on disk means for the tab showing it.

export interface DiskTracked {
  /** Modification time the tab's text was last in sync with. */
  diskModified: number | null;
  /** The file was gone at the last check. */
  deleted: boolean;
}

export type DiskStatus =
  /** Nothing to do. */
  | "unchanged"
  /** The tab has no recorded time yet; adopt the current one. */
  | "baseline"
  /** The file disappeared. */
  | "deleted"
  /** The file was modified, or came back after being deleted. */
  | "changed";

/** Classifies a file by its current modification time (`null` if missing). */
export function diskStatus(tab: DiskTracked, current: number | null): DiskStatus {
  if (current === null) return tab.deleted ? "unchanged" : "deleted";
  if (tab.deleted) return "changed";
  if (tab.diskModified === null) return "baseline";
  return current === tab.diskModified ? "unchanged" : "changed";
}
