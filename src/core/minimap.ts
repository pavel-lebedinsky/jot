// Where things are on the minimap. Positions in the document are in lines,
// with a fraction for part of one; positions on the map are in pixels.

/** The height of one line on the map. */
export const MAP_LINE = 3;
/** The least height of the slider, so it can always be grabbed. */
const MIN_SLIDER = 16;

export interface MapView {
  /** Lines in the document. */
  lines: number;
  /** Height of the map on screen. */
  height: number;
  /** The first line on screen in the editor, and the line just past the last. */
  first: number;
  last: number;
}

/**
 * How far the map's own content has moved for each line scrolled. A document
 * that fits on the map does not move it; a longer one moves it so that its
 * end is reached exactly when the editor's is.
 */
function slide({ lines, height, first, last }: MapView): number {
  const rows = height / MAP_LINE;
  const scrollable = lines - (last - first);
  return lines <= rows || scrollable <= 0 ? 0 : (lines - rows) / scrollable;
}

/** The document line drawn at the top of the map. */
export function mapStart(view: MapView): number {
  const most = Math.max(0, view.lines - view.height / MAP_LINE);
  return Math.min(most, Math.max(0, view.first * slide(view)));
}

/** The part of the map showing what is on screen. */
export function slider(view: MapView): { top: number; height: number } {
  const height = Math.min(view.height, Math.max(MIN_SLIDER, (view.last - view.first) * MAP_LINE));
  const top = (view.first - mapStart(view)) * MAP_LINE;
  return { top: Math.max(0, Math.min(top, view.height - height)), height };
}

/** The line at `y` on the map. */
export function lineAtY(view: MapView, y: number): number {
  return Math.max(0, Math.min(view.lines - 1, mapStart(view) + y / MAP_LINE));
}

/** The first line on screen after dragging the slider by `dy` from `view`. */
export function dragged(view: MapView, dy: number): number {
  const perLine = Math.max(0.01, (1 - slide(view)) * MAP_LINE);
  return Math.max(0, Math.min(view.lines - 1, view.first + dy / perLine));
}
