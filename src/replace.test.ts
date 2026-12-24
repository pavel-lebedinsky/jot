import { describe, expect, it, vi } from "vitest";

import type { ChosenFile } from "./core/types";
import type { OpenTab } from "./app";
import { Replace } from "./replace";
import { FakeBackend, fakeDialogs } from "./testing/fakes";

const file = (path: string): ChosenFile => ({ path, lines: [{ line: 1, hash: "h" }] });
const tab = (path: string, fileName: string | null = "a.txt") =>
  ({ id: path, path, fileName }) as OpenTab;

function setup(tabs: OpenTab[] = []) {
  const backend = new FakeBackend();
  const dialogs = fakeDialogs();
  const texts = new Map(tabs.map((t) => [t.id, "old"]));
  const editor = {
    getText: (id: string) => texts.get(id) ?? "",
    editText: (id: string, text: string) => void texts.set(id, text),
  };
  const onWritten = vi.fn();
  const replace = new Replace({ app: { openTabs: tabs }, editor, backend, dialogs, onWritten });
  const run = (...files: ChosenFile[]) =>
    replace.all({ query: { ...QUERY }, replacement: "new", files, matches: files.length });
  return { backend, dialogs, texts, onWritten, run };
}

const QUERY = { pattern: "old", caseSensitive: false, wholeWord: false, regex: false };

describe("replace in files", () => {
  it("changes open tabs in the editor and other files on disk", async () => {
    const { backend, dialogs, texts, onWritten, run } = setup([tab("/open")]);
    dialogs.confirm = vi.fn(() => Promise.resolve(true));
    backend.replaceText = vi.fn(() => Promise.resolve({ text: "new", count: 1, changed: 0 }));
    backend.replaceFiles = vi.fn(() => Promise.resolve({ count: 2, files: 1, skipped: [] }));

    await expect(run(file("/open"), file("/closed"))).resolves.toBe(
      "Replaced 3 matches in 2 files (1 open tab not saved yet).",
    );

    expect(texts.get("/open")).toBe("new");
    expect(backend.replaceFiles).toHaveBeenCalledWith(expect.anything(), "new", [file("/closed")]);
    expect(onWritten).toHaveBeenCalled();
  });

  it("does nothing unless confirmed", async () => {
    const { backend, dialogs, run } = setup();
    dialogs.confirm = vi.fn(() => Promise.resolve(false));
    await expect(run(file("/a"))).resolves.toBeNull();
    expect(backend.replaceFiles).not.toHaveBeenCalled();
  });

  it("leaves hex tabs alone and says so", async () => {
    const { backend, dialogs, texts, run } = setup([tab("/bytes", null)]);
    dialogs.confirm = vi.fn(() => Promise.resolve(true));
    dialogs.showInfo = vi.fn(() => Promise.resolve());
    await run(file("/bytes"));
    expect(texts.get("/bytes")).toBe("old");
    expect(backend.replaceText).not.toHaveBeenCalled();
    expect(dialogs.showInfo).toHaveBeenCalledWith(expect.stringContaining("hex editor"));
  });
});
