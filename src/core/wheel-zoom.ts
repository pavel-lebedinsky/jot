// Turns Cmd + scroll-wheel events into zoom steps.
//
// A mouse wheel sends one event per notch; a trackpad sends a stream of
// small ones. So the first event after a pause always counts as one step
// (one notch, one size), while events in a continuous gesture are added up
// and step once per `stepDistance` pixels, so a swipe does not race through
// every size.

export interface WheelZoomOptions {
  /** Pixels of continuous scrolling per zoom step. */
  stepDistance: number;
  /** A pause longer than this starts a new gesture. */
  gestureGapMs: number;
}

export const DEFAULT_WHEEL_ZOOM: WheelZoomOptions = { stepDistance: 50, gestureGapMs: 150 };

/** `WheelEvent.deltaMode` values. */
export const DELTA_PIXEL = 0;
export const DELTA_LINE = 1;
export const DELTA_PAGE = 2;

const LINE_PX = 16;
const PAGE_PX = 400;

export class WheelZoom {
  private accumulated = 0;
  private lastTime = Number.NEGATIVE_INFINITY;

  constructor(private readonly options: WheelZoomOptions = DEFAULT_WHEEL_ZOOM) {}

  /**
   * Feeds one wheel event and returns the zoom steps it causes: positive to
   * enlarge (scrolling up), negative to shrink, usually 0 or ±1.
   */
  feed(deltaY: number, deltaMode: number, timeMs: number): number {
    const pixels = toPixels(deltaY, deltaMode);
    const newGesture = timeMs - this.lastTime > this.options.gestureGapMs;
    this.lastTime = timeMs;
    if (pixels === 0) return 0;

    if (newGesture || Math.sign(pixels) !== Math.sign(this.accumulated)) {
      this.accumulated = 0;
    }
    if (newGesture) {
      return -Math.sign(pixels);
    }
    this.accumulated += pixels;
    const steps = Math.trunc(this.accumulated / this.options.stepDistance);
    this.accumulated -= steps * this.options.stepDistance;
    return steps === 0 ? 0 : -steps;
  }
}

function toPixels(delta: number, mode: number): number {
  if (mode === DELTA_LINE) return delta * LINE_PX;
  if (mode === DELTA_PAGE) return delta * PAGE_PX;
  return delta;
}
