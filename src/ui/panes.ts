// The one or two panes and the divider between them.

import type { PaneLayout, PanesPort } from "../ports";

/** The least share of the space either pane can be dragged to, in percent. */
export const MIN_SHARE = 15;

export class PanesView implements PanesPort {
  private readonly panes: HTMLElement[];
  private down = false;

  constructor(
    private readonly root: HTMLElement,
    private readonly divider: HTMLElement,
    handlers: {
      onFocus(pane: 0 | 1): void;
      /** The divider was moved; `null` asks for equal panes. */
      onResize(share: number | null): void;
    },
  ) {
    this.panes = [...root.querySelectorAll<HTMLElement>(".pane")];
    this.panes.forEach((element, index) => {
      // Not the tab bar: its buttons say themselves which pane they mean,
      // and redrawing it under the pointer would lose the click.
      element.addEventListener(
        "pointerdown",
        (event) => {
          if (!(event.target as HTMLElement).closest(".tabs")) handlers.onFocus(index as 0 | 1);
        },
        true,
      );
    });
    divider.setAttribute("role", "separator");
    divider.title = "Drag to resize, double-click for equal panes";
    divider.addEventListener("dblclick", () => handlers.onResize(null));
    divider.addEventListener("pointerdown", (start) => {
      if (start.button !== 0) return;
      start.preventDefault();
      divider.setPointerCapture(start.pointerId);
      const box = root.getBoundingClientRect();
      let share: number | null = null;
      const move = (event: PointerEvent) => {
        const at = this.down
          ? (event.clientY - box.top) / box.height
          : (event.clientX - box.left) / box.width;
        share = clampShare(at * 100);
        this.size(share);
      };
      const end = () => {
        divider.removeEventListener("pointermove", move);
        divider.removeEventListener("pointerup", end);
        divider.removeEventListener("pointercancel", end);
        if (share !== null) handlers.onResize(share);
      };
      divider.addEventListener("pointermove", move);
      divider.addEventListener("pointerup", end);
      divider.addEventListener("pointercancel", end);
    });
  }

  render({ split, focused, down, share }: PaneLayout): void {
    this.down = down;
    this.root.classList.toggle("split", split);
    this.root.classList.toggle("down", down);
    this.divider.hidden = !split;
    this.divider.setAttribute("aria-orientation", down ? "horizontal" : "vertical");
    this.panes.forEach((element, index) => {
      element.hidden = index === 1 && !split;
      element.classList.toggle("focused", index === focused);
    });
    this.size(split ? clampShare(share ?? 50) : null);
  }

  /** Gives the first pane `share` percent; `null` for all there is. */
  private size(share: number | null): void {
    this.panes.forEach((element, index) => {
      element.style.flexGrow = share === null ? "" : String(index === 0 ? share : 100 - share);
    });
  }
}

export function clampShare(share: number): number {
  return Math.round(Math.max(MIN_SHARE, Math.min(100 - MIN_SHARE, share)));
}
