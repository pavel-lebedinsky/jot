// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";

import type { SearchResults } from "../core/types";
import { FolderSearchPanel } from "./foldersearch";
import type { SidebarHandlers } from "./sidebar";

const match = (line: number) => ({
  line,
  column: 0,
  length: 3,
  preview: "old text",
  ranges: [[0, 3]] as [number, number][],
  hash: `h${line}`,
  after: "new text",
});

function setup(truncated = false) {
  const results: SearchResults = {
    files: [
      { path: "/p/a", relativePath: "a", matches: [match(1), match(2)] },
      { path: "/p/b", relativePath: "b", matches: [match(5)] },
    ],
    matchCount: 3,
    truncated,
  };
  const search = vi.fn<SidebarHandlers["search"]>(() => Promise.resolve(results));
  const replaceAll = vi.fn<SidebarHandlers["replaceAll"]>(() => Promise.resolve(null));
  const openFile = vi.fn();
  const panel = new FolderSearchPanel({
    search,
    replaceAll,
    openFile,
  } as unknown as SidebarHandlers);
  const find = (selector: string) => panel.element.querySelector<HTMLElement>(selector)!;
  const type = async () => {
    panel.showReplace();
    const [pattern, replacement] = panel.element.querySelectorAll("input");
    pattern!.value = "old";
    replacement!.value = "new";
    pattern!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    await Promise.resolve();
  };
  const apply = () => find(".search-replace .compare-button") as HTMLButtonElement;
  return { panel, search, replaceAll, openFile, find, type, apply };
}

describe("replace in the folder search", () => {
  it("previews each line and replaces only what is left in", async () => {
    const { search, replaceAll, openFile, find, type, apply } = setup();
    await type();
    expect(search).toHaveBeenLastCalledWith(expect.objectContaining({ replacement: "new" }));
    expect(find(".search-after").textContent).toBe("new text");

    find(".search-match .search-dismiss").click();
    expect(openFile).not.toHaveBeenCalled();
    apply().click();

    expect(replaceAll).toHaveBeenCalledWith(
      expect.objectContaining({
        replacement: "new",
        matches: 2,
        files: [
          { path: "/p/a", lines: [{ line: 2, hash: "h2" }] },
          { path: "/p/b", lines: [{ line: 5, hash: "h5" }] },
        ],
      }),
    );
  });

  it("leaves a whole file out", async () => {
    const { panel, type, find } = setup();
    await type();
    find(".search-file-name .search-dismiss").click();
    expect(panel.element.querySelectorAll(".search-file")).toHaveLength(1);
  });

  it("cannot replace after a search that stopped early, or while typing", async () => {
    const early = setup(true);
    await early.type();
    expect(early.apply().disabled).toBe(true);

    const typing = setup();
    await typing.type();
    expect(typing.apply().disabled).toBe(false);
    typing.find("input").dispatchEvent(new Event("input"));
    expect(typing.apply().disabled).toBe(true);
  });
});
