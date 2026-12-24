// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderMarkdown } from "../core/markdown";
import { PreviewView } from "./previewview";

describe("the preview", () => {
  let root: HTMLElement;
  let view: PreviewView;
  const openLink = vi.fn<(href: string) => void>();
  const onZoom = vi.fn<(steps: number) => void>();
  const onHidden = vi.fn<() => void>();

  beforeEach(() => {
    openLink.mockClear();
    onZoom.mockClear();
    onHidden.mockClear();
    root = document.createElement("article");
    root.hidden = true;
    document.body.replaceChildren(root);
    view = new PreviewView(root, {
      openLink,
      onZoom,
      onHidden,
      loadImage: (src) => Promise.resolve(src === "a.png" ? "data:image/png;base64,AA" : null),
    });
  });

  it("shows the page and fills in its images", async () => {
    view.show("1", renderMarkdown("# T\n\n![i](a.png) ![j](b.png)"));
    await Promise.resolve();
    expect(root.hidden).toBe(false);
    const images = [...root.querySelectorAll("img")].map((image) => image.getAttribute("src"));
    expect(images).toEqual(["data:image/png;base64,AA", null]);
  });

  it("never follows a link itself", () => {
    view.show("1", renderMarkdown("[a](other.md)"));
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    root.querySelector("a")?.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    expect(openLink).toHaveBeenCalledWith("other.md");
  });

  it("zooms by Cmd + wheel only", () => {
    root.dispatchEvent(new WheelEvent("wheel", { deltaY: -5, cancelable: true }));
    expect(onZoom).not.toHaveBeenCalled();
    const zooming = new WheelEvent("wheel", { deltaY: -5, cancelable: true });
    // happy-dom drops the modifier keys of a wheel event.
    Object.defineProperty(zooming, "metaKey", { value: true });
    root.dispatchEvent(zooming);
    expect(onZoom).toHaveBeenCalledWith(1);
  });

  it("remembers where each tab was scrolled", () => {
    view.show("1", "<p>one</p>");
    root.scrollTop = 40;
    root.dispatchEvent(new Event("scroll"));
    view.show("2", "<p>two</p>");
    expect(root.scrollTop).toBe(0);
    view.show("1", "<p>one</p>");
    expect(root.scrollTop).toBe(40);
    view.hide();
    view.hide();
    expect(root.hidden).toBe(true);
    // Only when it was showing: hiding again must not move the focus.
    expect(onHidden).toHaveBeenCalledTimes(1);
  });
});
