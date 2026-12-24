import { describe, expect, it, vi } from "vitest";

import { BINARY, PLAIN, type TextFormat } from "./core/encodings";
import { Formats } from "./formats";
import { fakeDialogs, FakePicker } from "./testing/fakes";

describe("choosing a file's format", () => {
  let format: TextFormat | null = PLAIN;
  const app = {
    get activeFormat() {
      return format;
    },
    reopen: vi.fn(() => Promise.resolve()),
    reopenAsText: vi.fn(() => Promise.resolve()),
    saveWithEncoding: vi.fn(() => Promise.resolve()),
  };
  const picker = new FakePicker();
  const formats = new Formats({ app, picker, dialogs: fakeDialogs() });

  it("reopens and saves in the encoding picked", async () => {
    picker.choose = (items) => items.find((item) => item.label === "Cyrillic (KOI8-R)")?.value;
    await formats.reopen();
    expect(app.reopen).toHaveBeenLastCalledWith("KOI8-R");
    await formats.save();
    expect(app.saveWithEncoding).toHaveBeenLastCalledWith(
      expect.objectContaining({ encoding: "KOI8-R", bom: false }),
    );
    picker.choose = (items) => items[0]?.value;
    await formats.reopen();
    expect(app.reopen).toHaveBeenLastCalledWith(undefined);
  });

  it("switches between the hex editor and text", async () => {
    await formats.toggleHex();
    expect(app.reopen).toHaveBeenLastCalledWith(BINARY);
    format = { encoding: BINARY, bom: false };
    await formats.toggleHex();
    expect(app.reopenAsText).toHaveBeenCalledTimes(1);
    await formats.show("hex");
    expect(app.reopen).toHaveBeenCalledTimes(1);
  });
});
