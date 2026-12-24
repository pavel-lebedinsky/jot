import { beforeEach, describe, expect, it, vi } from "vitest";

import type { OpenTab } from "./app";

type Marked = Pick<OpenTab, "id" | "path" | "title">;
import { Changes } from "./changes";
import type { GitStatus } from "./core/types";
import { FakeBackend, FakeEditor } from "./testing/fakes";

const status = (oid: string, files: [string, string][] = []): GitStatus => ({
  root: "/p",
  branch: { name: "main", oid, upstream: null, ahead: 0, behind: 0 },
  files: files.map(([path, xy]) => ({ path, xy, renamedFrom: null })),
  truncated: false,
  merging: false,
});

describe("Changes", () => {
  let backend: FakeBackend;
  let editor: FakeEditor;
  let tabs: Marked[];
  let changes: Changes;

  beforeEach(() => {
    backend = new FakeBackend();
    editor = new FakeEditor();
    tabs = [
      { id: "a", title: "a.txt", path: "/p/a.txt" },
      { id: "b", title: "b.txt", path: "/p/b.txt" },
      { id: "u", title: "Untitled", path: null },
    ];
    backend.gitBaseText.mockImplementation((path) => Promise.resolve(`base of ${path}`));
    changes = new Changes({ backend, editor, tabs: () => tabs });
  });

  it("gives every open file its committed text", async () => {
    await changes.sync(status("c1"));
    expect(editor.changeBases.get("a")).toBe("base of /p/a.txt");
    expect(editor.changeBases.get("b")).toBe("base of /p/b.txt");
    expect(editor.changeBases.has("u")).toBe(false);
  });

  it("does not fetch again until HEAD or the file's state changes", async () => {
    await changes.sync(status("c1"));
    await changes.sync(status("c1", [["a.txt", ".M"]]));
    // a.txt's state changed (from clean to modified), b.txt's did not.
    expect(backend.gitBaseText.mock.calls.map(([path]) => path)).toEqual([
      "/p/a.txt",
      "/p/b.txt",
      "/p/a.txt",
    ]);
    await changes.sync(status("c1", [["a.txt", ".M"]]));
    expect(backend.gitBaseText).toHaveBeenCalledTimes(3);

    await changes.sync(status("c2", [["a.txt", ".M"]]));
    expect(backend.gitBaseText).toHaveBeenCalledTimes(5);
  });

  it("fetches for a tab opened later, and not before the repository is known", async () => {
    await changes.tabOpened(tabs[0] as OpenTab);
    expect(backend.gitBaseText).not.toHaveBeenCalled();

    await changes.sync(status("c1"));
    backend.gitBaseText.mockClear();
    const opened: Marked = { id: "c", title: "c.txt", path: "/p/c.txt" };
    tabs.push(opened);
    await changes.tabOpened(opened);
    expect(editor.changeBases.get("c")).toBe("base of /p/c.txt");
  });

  it("removes the markers when the folder is not a repository", async () => {
    await changes.sync(status("c1"));
    await changes.sync(null);
    expect(editor.changeBases.get("a")).toBeNull();
    expect(editor.changeBases.get("b")).toBeNull();
  });

  it("passes on files that should have no markers", async () => {
    backend.gitBaseText.mockResolvedValue(null);
    await changes.sync(status("c1", [["a.txt", "??"]]));
    expect(editor.changeBases.get("a")).toBeNull();
  });

  it("ignores an answer for a tab that moved to another file or was closed", async () => {
    let answer: (text: string) => void = () => {};
    backend.gitBaseText.mockImplementationOnce(
      () => new Promise<string>((resolve) => (answer = resolve)),
    );
    const pending = changes.sync(status("c1"));
    tabs = tabs.filter((tab) => tab.id !== "a");
    answer("late");
    await pending;
    expect(editor.changeBases.has("a")).toBe(false);
  });

  it("keeps going when reading a base fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    backend.gitBaseText.mockRejectedValueOnce(new Error("boom"));
    await changes.sync(status("c1"));
    expect(editor.changeBases.get("a")).toBeNull();
    expect(editor.changeBases.get("b")).toBe("base of /p/b.txt");
    warn.mockRestore();
  });
});
