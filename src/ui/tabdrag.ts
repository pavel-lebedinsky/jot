// Dragging a tab along its bar, or to the other pane. Built on pointer
// events: the window takes HTML drag and drop for files.

/** Where a tab was let go: in `pane`, before the tab `before` or at the end. */
export type TabDrop = (id: string, pane: 0 | 1, before: string | null) => void;

/** How far the pointer travels before a press counts as a drag, in pixels. */
const THRESHOLD = 5;

interface Target {
  pane: 0 | 1;
  before: string | null;
  /** What shows where the tab would go. */
  mark: Element;
  className: "drop-before" | "drop-end" | "drop-into";
}

export function dragTabs(strip: HTMLElement, drop: TabDrop): void {
  strip.addEventListener("pointerdown", (start) => {
    const pressed = start.target as HTMLElement;
    const id = pressed.closest<HTMLElement>("[data-tab-id]")?.dataset.tabId;
    if (start.button !== 0 || id === undefined || pressed.closest("[data-close]")) return;
    let dragging = false;
    let target: Target | null = null;
    const unmark = () => target?.mark.classList.remove(target.className);

    const move = (event: PointerEvent) => {
      const far = Math.hypot(event.clientX - start.clientX, event.clientY - start.clientY);
      if (!dragging && far < THRESHOLD) return;
      if (!dragging) {
        dragging = true;
        strip.setPointerCapture(start.pointerId);
        document.body.classList.add("dragging-tab");
      }
      unmark();
      target = targetAt(event.clientX, event.clientY, strip);
      target?.mark.classList.add(target.className);
    };
    const end = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", end);
      window.removeEventListener("keydown", cancel, true);
      document.body.classList.remove("dragging-tab");
      unmark();
      target = null;
    };
    const up = () => {
      const found = target;
      end();
      if (found) drop(id, found.pane, found.before);
    };
    const cancel = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      end();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", end);
    window.addEventListener("keydown", cancel, true);
  });
}

function targetAt(x: number, y: number, from: HTMLElement): Target | null {
  const under = document.elementFromPoint(x, y);
  const pane = under?.closest<HTMLElement>(".pane[data-pane]");
  if (!under || !pane) return null;
  const index = pane.dataset.pane === "1" ? 1 : 0;
  if (!under.closest(".tabs")) {
    // Over its own text there is nowhere to move to.
    if (pane.contains(from)) return null;
    return { pane: index, before: null, mark: pane, className: "drop-into" };
  }
  const strip = pane.querySelector(".tab-strip");
  if (!strip) return null;
  const next = [...strip.querySelectorAll<HTMLElement>("[data-tab-id]")].find((tab) => {
    const box = tab.getBoundingClientRect();
    return x < box.left + box.width / 2;
  });
  return next
    ? { pane: index, before: next.dataset.tabId ?? null, mark: next, className: "drop-before" }
    : { pane: index, before: null, mark: strip, className: "drop-end" };
}
