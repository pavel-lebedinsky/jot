import { describe, expect, it, vi } from "vitest";

import type { OpenTab } from "./app";
import { Outline } from "./outline";
import type { SymbolList } from "./ports";
import { fakeDialogs, FakePicker } from "./testing/fakes";

function setup(list: SymbolList | null) {
  const picker = new FakePicker();
  const reveal = vi.fn();
  const dialogs = fakeDialogs();
  dialogs.showInfo = vi.fn(() => Promise.resolve());
  const view = { outlineShown: true, renderOutline: vi.fn() };
  const showText = vi.fn();
  const outline = new Outline({
    app: { activeTab: { id: "t" } as OpenTab },
    editor: { symbols: () => list, reveal },
    picker,
    dialogs,
    view,
    showText,
  });
  return { outline, picker, reveal, dialogs, view, showText };
}

const symbol = { name: "f", kind: "function", depth: 1, line: 3, column: 2, length: 1 };

describe("go to symbol", () => {
  it("lists them indented and jumps to the one chosen", async () => {
    const { outline, picker, reveal } = setup({ symbols: [symbol], current: 0, partial: false });
    picker.choose = (items) => items[0]?.value;
    await outline.goToSymbol();
    expect(picker.offered[0]).toMatchObject({
      label: "\u00a0\u00a0f",
      detail: "function · 3",
      filterText: "f",
    });
    expect(reveal).toHaveBeenCalledWith("t", { line: 3, column: 2, length: 1 });
  });

  it("says why there is nothing to list", async () => {
    for (const [list, message] of [
      [null, "cannot be read"],
      [{ symbols: [], current: 0, partial: false }, "no symbols"],
    ] as const) {
      const { outline, dialogs } = setup(list as SymbolList | null);
      await outline.goToSymbol();
      expect(dialogs.showInfo).toHaveBeenCalledWith(expect.stringContaining(message));
    }
  });
});

describe("the outline view", () => {
  const list = { symbols: [symbol], current: 0, partial: false };

  it("catches up once after a burst of changes, and only while shown", () => {
    vi.useFakeTimers();
    const { outline, view } = setup(list);
    outline.schedule();
    outline.schedule();
    vi.runAllTimers();
    expect(view.renderOutline).toHaveBeenCalledTimes(1);
    view.outlineShown = false;
    outline.schedule();
    outline.refresh();
    vi.runAllTimers();
    expect(view.renderOutline).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it("says why it is empty, and brings the text up before jumping", () => {
    const { outline, view, reveal, showText } = setup(null);
    outline.refresh();
    expect(view.renderOutline).toHaveBeenCalledWith({
      list: null,
      message: "Symbols cannot be read in this kind of file.",
    });
    outline.open({ line: 1, column: 0, length: 0 });
    expect(showText).toHaveBeenCalled();
    expect(reveal).toHaveBeenCalledWith("t", { line: 1, column: 0, length: 0 });
  });
});
