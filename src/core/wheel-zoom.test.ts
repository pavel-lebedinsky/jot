import { describe, expect, it } from "vitest";

import { DELTA_LINE, DELTA_PIXEL, WheelZoom } from "./wheel-zoom";

describe("WheelZoom", () => {
  const options = { stepDistance: 50, gestureGapMs: 150 };

  /** Feeds pixel deltas 16 ms apart (a continuous gesture) starting at `start`. */
  function gesture(zoom: WheelZoom, deltas: number[], start = 0): number[] {
    return deltas.map((delta, i) => zoom.feed(delta, DELTA_PIXEL, start + i * 16));
  }

  it("scrolling up enlarges, down shrinks", () => {
    const zoom = new WheelZoom(options);
    expect(zoom.feed(-4, DELTA_PIXEL, 0)).toBe(1);
    expect(zoom.feed(4, DELTA_PIXEL, 1000)).toBe(-1);
  });

  it("counts each separate mouse-wheel notch as one step, however small", () => {
    const zoom = new WheelZoom(options);
    const steps = [0, 300, 600].map((time) => zoom.feed(-2, DELTA_PIXEL, time));
    expect(steps).toEqual([1, 1, 1]);
  });

  it("steps once per distance during a continuous trackpad gesture", () => {
    const zoom = new WheelZoom(options);
    // First event starts the gesture (one step), then 10 × 10 px = 2 more.
    const steps = gesture(zoom, [-10, ...Array<number>(10).fill(-10)]);
    expect(steps.reduce((a, b) => a + b, 0)).toBe(3);
  });

  it("reverses cleanly when the direction changes mid-gesture", () => {
    const zoom = new WheelZoom(options);
    const steps = gesture(zoom, [-10, -40, 30, 30, 30]);
    expect(steps).toEqual([1, 0, 0, -1, 0]);
  });

  it("converts line-based deltas to pixels", () => {
    const zoom = new WheelZoom(options);
    zoom.feed(-1, DELTA_LINE, 0);
    // 4 lines × 16 px = 64 px, enough for one step mid-gesture.
    expect(zoom.feed(-4, DELTA_LINE, 10)).toBe(1);
  });

  it("ignores events without vertical movement", () => {
    const zoom = new WheelZoom(options);
    expect(zoom.feed(0, DELTA_PIXEL, 0)).toBe(0);
  });
});
