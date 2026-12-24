// Zoom, kept per window: steps away from the normal size.

import { FONT_SIZE_LIMITS } from "./settings";

export const MARKDOWN_ZOOM_LIMITS = { min: -5, max: 12 } as const;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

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
