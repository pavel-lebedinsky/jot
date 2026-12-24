// Zoom, kept per window: steps away from the normal size.

import { FONT_SIZE_LIMITS } from "./settings";

export const MARKDOWN_ZOOM_LIMITS = { min: -5, max: 12 } as const;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/**
 * The width of the formatted page, in text ems so that it keeps its number of
 * words per line when zoomed. The largest setting uses the whole window.
 */
export const PAGE_WIDTH = { min: 30, max: 110, step: 2, normal: 46 } as const;

/** A stored width brought within limits; `null` is the normal one. */
export function pageWidth(width: number | null): number {
  return clamp(width ?? PAGE_WIDTH.normal, PAGE_WIDTH.min, PAGE_WIDTH.max);
}

/** The width as a CSS `max-width`. */
export function pageWidthCss(width: number): string {
  return width >= PAGE_WIDTH.max ? "none" : `${width}em`;
}

/** The editor's font size: the one in settings, zoomed. */
export function textSize(base: number, steps: number): number {
  return clamp(base + steps, FONT_SIZE_LIMITS.min, FONT_SIZE_LIMITS.max);
}

/** Changes the text zoom, never past the smallest or largest font. */
export function zoomText(base: number, steps: number, delta: number): number {
  return textSize(base, textSize(base, steps) - base + delta) - base;
}

export function zoomMarkdown(steps: number, delta: number): number {
  return clamp(steps + delta, MARKDOWN_ZOOM_LIMITS.min, MARKDOWN_ZOOM_LIMITS.max);
}

/** How much larger rendered Markdown is drawn than normal. */
export function markdownScale(steps: number): number {
  return Math.round(1.1 ** steps * 100) / 100;
}
