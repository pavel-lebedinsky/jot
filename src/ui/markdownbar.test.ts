// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";

import { MarkdownBar } from "./markdownbar";

describe("the Markdown bar", () => {
  let root: HTMLElement;
  let bar: MarkdownBar;
  const handlers = {
    onMode: vi.fn(),
    onZoom: vi.fn(),
    onZoomReset: vi.fn(),
    onWidth: vi.fn(),
    onWidthDone: vi.fn(),
    onFormat: vi.fn(),
    onStyleMenu: vi.fn(),
    onLink: vi.fn(),
    onInsertMenu: vi.fn(),
  };
  const state = { mode: "preview", scale: 1.1, width: 60, format: null } as const;
  const $ = (selector: string): HTMLElement => {
    const found = root.querySelector<HTMLElement>(selector);
    if (!found) throw new Error(`no ${selector}`);
    return found;
  };
  const slider = () => $('input[type="range"]') as HTMLInputElement;

  beforeEach(() => {
    vi.clearAllMocks();
    root = document.createElement("div");
    document.body.replaceChildren(root);
    bar = new MarkdownBar(root, handlers);
    bar.render(state);
  });

  it("offers the three views as named icons, the current one pressed", () => {
    for (const mode of ["source", "live", "preview"]) {
      const button = $(`button[data-mode="${mode}"]`);
      expect(button.querySelector("svg")).not.toBeNull();
      expect(button.textContent).toBe("");
      expect(button.getAttribute("aria-label")?.toLowerCase()).toContain(mode);
      expect(button.getAttribute("aria-pressed")).toBe(String(mode === "preview"));
    }
    $('button[data-mode="live"]').click();
    expect(handlers.onMode).toHaveBeenCalledWith("live");
  });

  it("drags the page width, and resets it by double click", () => {
    expect(slider().value).toBe("60");
    slider().value = "80";
    slider().dispatchEvent(new Event("input"));
    slider().dispatchEvent(new Event("change"));
    expect(handlers.onWidth).toHaveBeenLastCalledWith(80);
    expect(handlers.onWidthDone).toHaveBeenCalled();
    slider().dispatchEvent(new MouseEvent("dblclick"));
    expect(handlers.onWidth).toHaveBeenLastCalledWith(null);
  });

  it("formats from the toolbar, which live mode alone has", () => {
    expect($(".markdown-toolbar").hidden).toBe(true);
    const format = {
      block: "h2",
      inline: ["strong"],
      link: false,
      list: false,
      cell: false,
      readOnly: false,
    } as const;
    bar.render({ ...state, mode: "live", format: { ...format, inline: [...format.inline] } });
    expect($(".markdown-toolbar").hidden).toBe(false);
    expect($(".markdown-style").textContent).toContain("Heading 2");
    expect($('[data-format="strong"]').getAttribute("aria-pressed")).toBe("true");
    expect($('[data-format="emphasis"]').getAttribute("aria-pressed")).toBe("false");

    $('[data-format="emphasis"]').click();
    expect(handlers.onFormat).toHaveBeenCalledWith({ kind: "inline", style: "emphasis" });
    $(".markdown-style").click();
    expect(handlers.onStyleMenu).toHaveBeenCalledWith("h2");
    $('[data-format="link"]').click();
    expect(handlers.onLink).toHaveBeenCalled();
  });

  it("offers list tools in a list, and no blocks in a table cell", () => {
    const format = { block: "text" as const, inline: [], link: false, readOnly: false };
    const indent = () => $('[data-list="indent"]') as HTMLButtonElement;
    bar.render({ ...state, mode: "live", format: { ...format, list: false, cell: false } });
    expect(indent().disabled).toBe(true);
    bar.render({ ...state, mode: "live", format: { ...format, list: true, cell: false } });
    indent().click();
    expect(handlers.onFormat).toHaveBeenCalledWith({ kind: "list", action: "indent" });

    bar.render({ ...state, mode: "live", format: { ...format, list: false, cell: true } });
    expect(($(".markdown-style") as HTMLButtonElement).disabled).toBe(true);
    $(".markdown-insert").click();
    expect(handlers.onInsertMenu).toHaveBeenCalledWith(true);
  });

  it("offers no formatting on a read-only tab", () => {
    const format = {
      block: "text" as const,
      inline: [],
      link: false,
      list: false,
      cell: false,
      readOnly: true,
    };
    bar.render({ ...state, mode: "live", format });
    expect(($('[data-format="strong"]') as HTMLButtonElement).disabled).toBe(true);
  });

  it("has no width or zoom in the source view, and is gone without Markdown", () => {
    expect($(".markdown-page").hidden).toBe(false);
    bar.render({ ...state, mode: "source" });
    expect($(".markdown-page").hidden).toBe(true);
    bar.render(null);
    expect(root.hidden).toBe(true);
  });
});
