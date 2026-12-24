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
  };
  const state = { mode: "preview", scale: 1.1, width: 60 } as const;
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

  it("has no width or zoom in the source view, and is gone without Markdown", () => {
    expect($(".markdown-page").hidden).toBe(false);
    bar.render({ ...state, mode: "source" });
    expect($(".markdown-page").hidden).toBe(true);
    bar.render(null);
    expect(root.hidden).toBe(true);
  });
});
