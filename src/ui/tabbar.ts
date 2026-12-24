// The row of open tabs. The tabs scroll sideways in a strip; at its right
// end are ‹ and › (shown only while the tabs overflow), a list of every
// open tab, and + for a new tab.

import { GLYPHS, icon } from "./icon";
import { dragTabs, type TabDrop } from "./tabdrag";
import type { ContextMenuPort, TabBarPort, TabView } from "../ports";

export interface TabBarHandlers {
  onSelect(id: string): void;
  onClose(id: string): void;
  onNew(): void;
  onDrop: TabDrop;
}

/** How much of the visible strip one press of ‹ or › scrolls. */
const PAGE = 0.8;

export class TabBar implements TabBarPort {
  private readonly strip: HTMLElement;
  private readonly left: HTMLButtonElement;
  private readonly right: HTMLButtonElement;
  private readonly list: HTMLButtonElement;
  private shown: TabView[] = [];
  private activeId: string | null = null;

  constructor(
    root: HTMLElement,
    private readonly handlers: TabBarHandlers,
    private readonly menu: ContextMenuPort,
  ) {
    this.strip = document.createElement("div");
    this.strip.className = "tab-strip";
    this.strip.setAttribute("role", "tablist");

    const actions = document.createElement("div");
    actions.className = "tab-actions";
    this.left = button("tab-scroll-left", "Scroll tabs left", GLYPHS.left, () => this.scrollBy(-1));
    this.right = button("tab-scroll-right", "Scroll tabs right", GLYPHS.right, () =>
      this.scrollBy(1),
    );
    this.list = button("tab-list", "Show all tabs", GLYPHS.down, () => void this.showList());
    const add = button("tab-new", "New tab", GLYPHS.plus, () => handlers.onNew());
    actions.append(this.left, this.right, this.list, add);
    root.replaceChildren(this.strip, actions);

    dragTabs(this.strip, (id, pane, before) => handlers.onDrop(id, pane, before));

    this.strip.addEventListener("click", (event) => {
      const target = event.target as HTMLElement;
      const id = target.closest<HTMLElement>("[data-tab-id]")?.dataset.tabId;
      if (id === undefined) return;
      if (target.closest("[data-close]")) handlers.onClose(id);
      else handlers.onSelect(id);
    });

    // Middle click closes a tab, as in browsers.
    this.strip.addEventListener("auxclick", (event) => {
      if (event.button !== 1) return;
      const id = (event.target as HTMLElement).closest<HTMLElement>("[data-tab-id]")?.dataset.tabId;
      if (id !== undefined) handlers.onClose(id);
    });

    // Double click on the empty part of the strip opens a new tab.
    this.strip.addEventListener("dblclick", (event) => {
      if (event.target === this.strip) handlers.onNew();
    });

    // A mouse wheel scrolls the tabs sideways; trackpads already do.
    this.strip.addEventListener(
      "wheel",
      (event) => {
        if (event.deltaY === 0 || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
        this.strip.scrollLeft += event.deltaY;
        event.preventDefault();
      },
      { passive: false },
    );

    this.strip.addEventListener("scroll", () => this.updateScrollButtons());
    if (typeof ResizeObserver !== "undefined") {
      new ResizeObserver(() => this.updateScrollButtons()).observe(this.strip);
    }
    this.updateScrollButtons();
  }

  render(tabs: TabView[], activeId: string | null): void {
    this.shown = tabs;
    this.activeId = activeId;
    this.strip.replaceChildren(...tabs.map((tab) => this.renderTab(tab, tab.id === activeId)));
    this.strip
      .querySelector(".tab.active")
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
    this.list.disabled = tabs.length === 0;
    this.updateScrollButtons();
  }

  /** Shows ‹ and › only while the tabs don't fit, each disabled at its end. */
  updateScrollButtons(): void {
    const { scrollLeft, scrollWidth, clientWidth } = this.strip;
    const overflowing = scrollWidth > clientWidth + 1;
    this.left.hidden = !overflowing;
    this.right.hidden = !overflowing;
    this.left.disabled = scrollLeft <= 0;
    this.right.disabled = scrollLeft + clientWidth >= scrollWidth - 1;
  }

  /** A menu of every open tab, the active one checked; picking one selects it. */
  async showList(): Promise<void> {
    if (this.shown.length === 0) return;
    await this.menu.show(
      this.shown.map((tab) => ({
        label: tab.dirty ? `${tab.title} ●` : tab.title,
        checked: tab.id === this.activeId,
        action: () => this.handlers.onSelect(tab.id),
      })),
    );
  }

  private scrollBy(direction: 1 | -1): void {
    this.strip.scrollBy({ left: direction * this.strip.clientWidth * PAGE, behavior: "smooth" });
  }

  private renderTab(tab: TabView, active: boolean): HTMLElement {
    const element = document.createElement("div");
    element.className = "tab";
    element.classList.toggle("active", active);
    element.classList.toggle("dirty", tab.dirty);
    element.classList.toggle("deleted", tab.deleted);
    element.dataset.tabId = tab.id;
    element.title = tab.tooltip;
    element.setAttribute("role", "tab");
    element.setAttribute("aria-selected", String(active));

    const title = document.createElement("span");
    title.className = "tab-title";
    title.textContent = tab.title;

    const close = document.createElement("button");
    close.className = "tab-close";
    close.dataset.close = "";
    close.tabIndex = -1;
    close.setAttribute("aria-label", `Close ${tab.title}`);

    element.append(title, close);
    return element;
  }
}

/** A tab bar for each pane, fed as one. */
export class PaneTabBars implements TabBarPort {
  constructor(private readonly bars: readonly [TabBarPort, TabBarPort]) {}

  render(tabs: TabView[], activeId: string | null, otherActiveId: string | null = null): void {
    this.bars.forEach((bar, pane) => {
      const mine = tabs.filter((tab) => (tab.pane ?? 0) === pane);
      const active = mine.some((tab) => tab.id === activeId) ? activeId : otherActiveId;
      bar.render(mine, active);
    });
  }
}

function button(
  className: string,
  label: string,
  glyph: string,
  action: () => void,
): HTMLButtonElement {
  const element = document.createElement("button");
  element.className = `tab-action ${className}`;
  element.title = label;
  element.tabIndex = -1;
  element.setAttribute("aria-label", label);
  element.addEventListener("click", action);
  element.append(icon(glyph));
  return element;
}
