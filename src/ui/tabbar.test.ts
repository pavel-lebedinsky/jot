// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { MenuItem, TabView } from "../ports";
import { TabBar } from "./tabbar";

const tab = (id: string, extra: Partial<TabView> = {}): TabView => ({
  id,
  title: `file ${id}`,
  tooltip: `/p/${id}`,
  dirty: false,
  deleted: false,
  ...extra,
});

describe("the tab bar", () => {
  let root: HTMLElement;
  let bar: TabBar;
  let menus: MenuItem[][];
  const handlers = {
    onSelect: vi.fn<(id: string) => void>(),
    onClose: vi.fn<(id: string) => void>(),
    onNew: vi.fn<() => void>(),
    onDrop: () => {},
  };

  const $ = (selector: string): HTMLElement => {
    const found = root.querySelector<HTMLElement>(selector);
    if (!found) throw new Error(`no ${selector}`);
    return found;
  };
  const strip = () => $(".tab-strip");
  const left = () => $(".tab-scroll-left") as HTMLButtonElement;
  const right = () => $(".tab-scroll-right") as HTMLButtonElement;

  /** Gives the strip the sizes happy-dom, having no layout, can't compute. */
  const size = (scrollWidth: number, clientWidth: number, scrollLeft: number) => {
    Object.defineProperty(strip(), "scrollWidth", { value: scrollWidth, configurable: true });
    Object.defineProperty(strip(), "clientWidth", { value: clientWidth, configurable: true });
    Object.defineProperty(strip(), "scrollLeft", {
      value: scrollLeft,
      configurable: true,
      writable: true,
    });
    bar.updateScrollButtons();
  };

  beforeEach(() => {
    vi.clearAllMocks();
    menus = [];
    root = document.createElement("nav");
    document.body.replaceChildren(root);
    bar = new TabBar(root, handlers, {
      show: (items) => {
        menus.push(items);
        return Promise.resolve();
      },
    });
  });

  it("renders the tabs with the active one marked", () => {
    bar.render([tab("a"), tab("b", { dirty: true })], "b");
    const tabs = [...root.querySelectorAll<HTMLElement>(".tab")];
    expect(tabs.map((element) => element.dataset.tabId)).toEqual(["a", "b"]);
    expect(tabs[1]?.classList.contains("active")).toBe(true);
    expect(tabs[1]?.classList.contains("dirty")).toBe(true);
    expect(tabs[1]?.getAttribute("aria-selected")).toBe("true");
  });

  it("selects and closes tabs by click", () => {
    bar.render([tab("a"), tab("b")], "a");
    $('[data-tab-id="b"] .tab-title').click();
    expect(handlers.onSelect).toHaveBeenCalledWith("b");
    $('[data-tab-id="a"] .tab-close').click();
    expect(handlers.onClose).toHaveBeenCalledWith("a");
  });

  it("closes a tab by middle click", () => {
    bar.render([tab("a")], "a");
    $(".tab").dispatchEvent(new MouseEvent("auxclick", { button: 1, bubbles: true }));
    expect(handlers.onClose).toHaveBeenCalledWith("a");
  });

  it("opens a new tab with + and by double click on the empty strip", () => {
    bar.render([tab("a")], "a");
    $(".tab-new").click();
    strip().dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(handlers.onNew).toHaveBeenCalledTimes(2);
    // Not by double click on a tab.
    $(".tab").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(handlers.onNew).toHaveBeenCalledTimes(2);
  });

  it("puts + after the tabs, at the right end", () => {
    const children = [...root.children].map((element) => element.className);
    expect(children).toEqual(["tab-strip", "tab-actions"]);
    expect($(".tab-actions").lastElementChild?.classList.contains("tab-new")).toBe(true);
  });

  it("hides the scroll buttons while all tabs fit", () => {
    bar.render([tab("a")], "a");
    size(300, 400, 0);
    expect(left().hidden).toBe(true);
    expect(right().hidden).toBe(true);
  });

  it("shows the scroll buttons when tabs overflow, disabled at each end", () => {
    bar.render([tab("a"), tab("b"), tab("c")], "a");
    size(1000, 400, 0);
    expect([left().hidden, right().hidden]).toEqual([false, false]);
    expect([left().disabled, right().disabled]).toEqual([true, false]);

    size(1000, 400, 300);
    expect([left().disabled, right().disabled]).toEqual([false, false]);

    size(1000, 400, 600);
    expect([left().disabled, right().disabled]).toEqual([false, true]);
  });

  it("scrolls by most of a page with ‹ and ›", () => {
    bar.render([tab("a"), tab("b")], "a");
    size(1000, 400, 300);
    const scrollBy = vi.fn();
    strip().scrollBy = scrollBy;
    right().click();
    left().click();
    expect(scrollBy.mock.calls).toEqual([
      [{ left: 320, behavior: "smooth" }],
      [{ left: -320, behavior: "smooth" }],
    ]);
  });

  it("scrolls sideways with a mouse wheel", () => {
    bar.render([tab("a")], "a");
    size(1000, 400, 100);
    const event = new WheelEvent("wheel", { deltaY: 50, cancelable: true });
    strip().dispatchEvent(event);
    expect(strip().scrollLeft).toBe(150);
    expect(event.defaultPrevented).toBe(true);
  });

  it("lists every tab, the active one checked and unsaved ones marked", async () => {
    bar.render([tab("a"), tab("b", { dirty: true }), tab("c")], "c");
    $(".tab-list").click();
    await Promise.resolve();
    const items = menus[0] ?? [];
    expect(items.map((item) => ("label" in item ? [item.label, item.checked] : null))).toEqual([
      ["file a", false],
      ["file b ●", false],
      ["file c", true],
    ]);
    const second = items[1];
    if (second && "action" in second) second.action();
    expect(handlers.onSelect).toHaveBeenCalledWith("b");
  });

  it("has no list to show without tabs", async () => {
    bar.render([], null);
    expect(($(".tab-list") as HTMLButtonElement).disabled).toBe(true);
    await bar.showList();
    expect(menus).toEqual([]);
  });
});
