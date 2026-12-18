// Sidebar sizing rules, shared by the drag handle and the controller.

export const SIDEBAR = {
  defaultWidth: 260,
  minWidth: 160,
  /** Largest share of the window the sidebar may take. */
  maxFraction: 0.6,
  /** Dragging narrower than this collapses the sidebar. */
  collapseBelow: 110,
} as const;

/** `width` kept between the minimum and the largest share of the window. */
export function clampSidebarWidth(width: number, windowWidth: number): number {
  const max = Math.max(SIDEBAR.minWidth, Math.floor(windowWidth * SIDEBAR.maxFraction));
  return Math.round(Math.min(max, Math.max(SIDEBAR.minWidth, width)));
}

/** Whether a drag to `width` means "collapse". */
export function collapsesAt(width: number): boolean {
  return width < SIDEBAR.collapseBelow;
}
