import type { TabBarPort, TabView } from "../ports";

export interface TabBarHandlers {
  onSelect(id: string): void;
  onClose(id: string): void;
}

export class TabBar implements TabBarPort {
  constructor(
    private readonly root: HTMLElement,
    handlers: TabBarHandlers,
  ) {
    root.setAttribute("role", "tablist");

    root.addEventListener("click", (event) => {
      const target = event.target as HTMLElement;
      const id = target.closest<HTMLElement>("[data-tab-id]")?.dataset.tabId;
      if (id === undefined) return;
      if (target.closest("[data-close]")) handlers.onClose(id);
      else handlers.onSelect(id);
    });

    // Middle click closes a tab, as in browsers.
    root.addEventListener("auxclick", (event) => {
      if (event.button !== 1) return;
      const id = (event.target as HTMLElement).closest<HTMLElement>("[data-tab-id]")?.dataset.tabId;
      if (id !== undefined) handlers.onClose(id);
    });
  }

  render(tabs: TabView[], activeId: string | null): void {
    this.root.replaceChildren(...tabs.map((tab) => this.renderTab(tab, tab.id === activeId)));
    this.root.querySelector(".tab.active")?.scrollIntoView({ block: "nearest", inline: "nearest" });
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
