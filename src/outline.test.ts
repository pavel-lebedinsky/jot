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
  const outline = new Outline({
    app: { activeTab: { id: "t" } as OpenTab },
    editor: { symbols: () => list, reveal },
    picker,
    dialogs,
  });
  return { outline, picker, reveal, dialogs };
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
