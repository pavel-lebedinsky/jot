// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Commit } from "../commit";
import type { Group } from "../core/changelist";
import type { GitChangedFile, GitStatus } from "../core/types";
import type { CommitMenuRow } from "../menus";
import { FakeBackend, fakeDialogs } from "../testing/fakes";
import { type CommitHandlers, CommitView } from "./commitview";

const file = (path: string, xy: string): GitChangedFile => ({ path, xy, renamedFrom: null });
const status = (files: GitChangedFile[], merging = false): GitStatus => ({
  root: "/p",
  branch: { name: "main", oid: "abc", upstream: null, ahead: 0, behind: 0 },
  files,
  truncated: false,
  merging,
});

describe("the commit panel", () => {
  let backend: FakeBackend;
  let commit: Commit;
  let view: CommitView;
  let handlers: { [K in keyof CommitHandlers]: ReturnType<typeof vi.fn> & CommitHandlers[K] };
  let menus: CommitMenuRow[][];

  const $ = (selector: string): HTMLElement => {
    const found = view.element.querySelector<HTMLElement>(selector);
    if (!found) throw new Error(`no ${selector}`);
    return found;
  };
  const row = (path: string) => $(`.commit-row[data-path="${path}"]`);
  const box = (path: string) => row(path).querySelector("input") as HTMLInputElement;
  const button = () => $(".commit-button") as HTMLButtonElement;
  const message = () => $(".commit-message") as HTMLTextAreaElement;
  const groupBox = (index: number) =>
    view.element.querySelectorAll<HTMLInputElement>(".commit-group-header input")[index];
  const selected = () =>
    [...view.element.querySelectorAll<HTMLElement>(".commit-row.selected")].map(
      (element) => element.dataset.path,
    );
  const mouse = (target: HTMLElement, type: string, init: MouseEventInit = {}) =>
    target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, ...init }));
  const type = (text: string) => {
    message().value = text;
    message().dispatchEvent(new Event("input"));
  };

  beforeEach(() => {
    backend = new FakeBackend();
    menus = [];
    // The view's input goes to the real controller, which renders the view.
    handlers = {
      toggle: vi.fn((path: string) => commit.toggle(path)),
      toggleGroup: vi.fn((group: Group) => commit.toggleGroup(group)),
      setMessage: vi.fn((text: string) => commit.setMessage(text)),
      setAmend: vi.fn((amend: boolean) => void commit.setAmend(amend)),
      commit: vi.fn(() => void commit.commit()),
      showContextMenu: vi.fn((rows: CommitMenuRow[]) => void menus.push(rows)),
      showDiff: vi.fn<(path: string) => void>(),
      resolve: vi.fn<(path: string) => void>(),
      open: vi.fn<(path: string) => void>(),
    };
    view = new CommitView(handlers);
    document.body.append(view.element);
    commit = new Commit({
      backend,
      dialogs: fakeDialogs(),
      app: {
        openPath: () => Promise.resolve(),
        checkDisk: () => Promise.resolve(),
        hasUnsavedChanges: () => false,
      },
      compare: {
        fileWithLastCommit: () => Promise.resolve(),
        resolveFile: () => Promise.resolve(true),
      },
      drafts: { load: () => "", save: () => {} },
      refresh: () => Promise.resolve(),
      view,
    });
    commit.setStatus(status([file("src/a.ts", ".M"), file("b.txt", "A."), file("new.md", "??")]));
  });

  afterEach(() => {
    view.element.remove();
  });

  it("lists the files by group with their letters and counts", () => {
    const groups = [...view.element.querySelectorAll(".commit-group")].map((group) => [
      group.querySelector(".commit-group-title")?.textContent,
      group.querySelector(".commit-group-count")?.textContent,
      [...group.querySelectorAll(".commit-row")].map(
        (r) =>
          `${r.querySelector(".commit-name")?.textContent} ${r.querySelector(".commit-letter")?.textContent}`,
      ),
    ]);
    expect(groups).toEqual([
      ["Changes", "2", ["b.txt A", "a.ts M"]],
      ["Unversioned Files", "1", ["new.md U"]],
    ]);
    expect(row("src/a.ts").querySelector(".commit-dir")?.textContent).toBe("src");
  });

  it("says when there is nothing to commit", () => {
    commit.setStatus(status([]));
    expect($(".commit-empty").textContent).toBe("No changes");
  });

  it("ticks files and groups, showing a partly ticked group as mixed", () => {
    expect(box("src/a.ts").checked).toBe(true);
    expect(box("new.md").checked).toBe(false);

    box("src/a.ts").click();
    expect(handlers.toggle).toHaveBeenCalledWith("src/a.ts");
    expect(box("src/a.ts").checked).toBe(false);
    expect(groupBox(0)?.indeterminate).toBe(true);

    groupBox(1)?.click();
    expect(box("new.md").checked).toBe(true);
  });

  it("enables Commit once there is a message, and explains what is missing until then", () => {
    expect(button().disabled).toBe(true);
    expect($(".commit-hint").textContent).not.toBe("");
    type("Fix it");
    expect(button().disabled).toBe(false);
    expect(button().textContent).toBe("Commit");
  });

  it("commits with the button or ⌘↩, then clears the message", async () => {
    type("Fix it");
    message().dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", metaKey: true, cancelable: true }),
    );
    await vi.waitFor(() => expect(backend.gitCommit).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(message().value).toBe(""));

    type("Again");
    button().click();
    await vi.waitFor(() => expect(backend.gitCommit).toHaveBeenCalledTimes(2));
  });

  it("shows Committing… while busy, and a failing hook's output afterwards", async () => {
    let fail: (error: Error) => void = () => {};
    backend.gitCommit.mockImplementation(() => new Promise((_, reject) => (fail = reject)));
    type("Fix it");
    button().click();
    expect(button().textContent).toBe("Committing…");
    expect(button().disabled).toBe(true);

    fail(new Error("lint failed"));
    await vi.waitFor(() => expect($(".commit-error").hidden).toBe(false));
    expect($(".commit-error").textContent).toBe("lint failed");
    // Nothing typed is lost.
    expect(message().value).toBe("Fix it");
  });

  it("names the button after what it will do", async () => {
    backend.gitHeadMessage.mockResolvedValue("Last one");
    const amend = $(".commit-amend input") as HTMLInputElement;
    amend.checked = true;
    amend.dispatchEvent(new Event("change"));
    await vi.waitFor(() => expect(button().textContent).toBe("Amend"));
    expect(message().value).toBe("Last one");

    commit.setStatus(status([file("c.txt", "UU")], true));
    void commit.setAmend(false);
    await vi.waitFor(() => expect(button().textContent).toBe("Commit Merge"));
  });

  it("never overwrites the message while it is being typed", () => {
    type("Half a sent");
    const field = message();
    field.setSelectionRange(4, 4);
    commit.setStatus(status([file("src/a.ts", ".M")]));
    expect(field.value).toBe("Half a sent");
    expect(field.selectionStart).toBe(4);
  });

  it("selects rows like Finder: click, ⌘-click, ⇧-click", () => {
    mouse(row("src/a.ts"), "click");
    expect(selected()).toEqual(["src/a.ts"]);
    mouse(row("new.md"), "click", { metaKey: true });
    expect(selected()).toEqual(["src/a.ts", "new.md"]);
    // Listed as b.txt, src/a.ts, new.md: a range from b.txt takes all three.
    mouse(row("b.txt"), "click");
    mouse(row("new.md"), "click", { shiftKey: true });
    expect(selected()).toEqual(["b.txt", "src/a.ts", "new.md"]);
  });

  it("does not change the selection when a checkbox is clicked", () => {
    mouse(row("b.txt"), "click");
    box("src/a.ts").click();
    expect(selected()).toEqual(["b.txt"]);
  });

  it("right-clicks the selection, or just the unselected row clicked", () => {
    mouse(row("src/a.ts"), "click");
    mouse(row("b.txt"), "click", { metaKey: true });
    mouse(row("b.txt"), "contextmenu");
    expect(menus.at(-1)?.map((r) => r.path)).toEqual(["src/a.ts", "b.txt"]);
    expect(menus.at(-1)?.[0]).toMatchObject({ group: "changes", state: "modified" });

    mouse(row("new.md"), "contextmenu");
    expect(menus.at(-1)?.map((r) => r.path)).toEqual(["new.md"]);
    expect(selected()).toEqual(["new.md"]);
  });

  it("keeps the selection across refreshes, minus files that are gone", () => {
    mouse(row("src/a.ts"), "click");
    mouse(row("b.txt"), "click", { metaKey: true });
    commit.setStatus(status([file("src/a.ts", ".M")]));
    expect(selected()).toEqual(["src/a.ts"]);
  });

  it("opens a change's diff, a conflict's merge, or an untracked file on double-click", () => {
    mouse(row("src/a.ts"), "dblclick");
    expect(handlers.showDiff).toHaveBeenCalledWith("src/a.ts");
    mouse(row("new.md"), "dblclick");
    expect(handlers.open).toHaveBeenCalledWith("new.md");

    commit.setStatus(status([file("c.txt", "UU")], true));
    mouse(row("c.txt"), "dblclick");
    expect(handlers.resolve).toHaveBeenCalledWith("c.txt");
    expect(box("c.txt").disabled).toBe(true);
  });
});
