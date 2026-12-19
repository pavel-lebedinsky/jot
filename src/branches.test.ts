import { beforeEach, describe, expect, it, vi } from "vitest";

import { Branches } from "./branches";
import type { BranchInfo, GitStatus } from "./core/types";
import { FakeBackend, FakePicker, fakeDialogs, type FakeDialogs } from "./testing/fakes";

const branch = (name: string, patch: Partial<BranchInfo> = {}): BranchInfo => ({
  name,
  remote: false,
  current: false,
  upstream: null,
  date: 0,
  ...patch,
});

const status = (dirty = false): GitStatus => ({
  root: "/p",
  branch: { name: "main", oid: "abc", upstream: null, ahead: 0, behind: 0 },
  files: dirty ? [{ path: "a.txt", xy: ".M", renamedFrom: null }] : [],
  truncated: false,
  merging: false,
});

describe("Branches", () => {
  let backend: FakeBackend;
  let dialogs: FakeDialogs;
  let picker: FakePicker;
  let current: GitStatus | null;
  let refresh: ReturnType<typeof vi.fn<() => Promise<void>>>;
  let checkDisk: ReturnType<typeof vi.fn<() => Promise<void>>>;
  let compareWithCurrent: ReturnType<typeof vi.fn<(branch: string) => Promise<void>>>;
  let branches: Branches;

  const pickLabel = (label: string) => (items: { label: string; value: unknown }[]) =>
    items.find((item) => item.label === label)?.value ?? null;

  beforeEach(() => {
    backend = new FakeBackend();
    dialogs = fakeDialogs();
    picker = new FakePicker();
    current = status();
    refresh = vi.fn(() => Promise.resolve());
    checkDisk = vi.fn(() => Promise.resolve());
    compareWithCurrent = vi.fn(() => Promise.resolve());
    backend.gitBranches.mockResolvedValue([
      branch("old", { date: 1 }),
      branch("main", { current: true, date: 5 }),
      branch("origin/topic", { remote: true }),
    ]);
    branches = new Branches({
      backend,
      dialogs,
      picker,
      status: () => current,
      refresh,
      checkDisk,
      compareWithCurrent,
    });
  });

  describe("the popup", () => {
    it("says so outside a repository", async () => {
      current = null;
      await branches.showPopup();
      expect(dialogs.showInfo).toHaveBeenCalledWith("This folder is not a Git repository.");
      expect(backend.gitBranches).not.toHaveBeenCalled();
    });

    it("offers a new branch, then the current, local and remote branches", async () => {
      await branches.showPopup();
      expect(picker.offered.map((item) => item.label)).toEqual([
        "New Branch…",
        "main",
        "old",
        "origin/topic",
      ]);
    });

    it("offers fewer actions for the current branch than for another", async () => {
      picker.script = [
        (items) => items.find((i) => i.label === "main")?.value,
        (items) => {
          picker.offered = items;
          return null;
        },
      ];
      await branches.showPopup();
      expect(picker.offered.map((i) => i.label)).toEqual(["New Branch from Here…", "Rename…"]);

      picker.script = [
        (items) => items.find((i) => i.label === "old")?.value,
        (items) => {
          picker.offered = items;
          return null;
        },
      ];
      await branches.showPopup();
      expect(picker.offered.map((i) => i.label)).toEqual([
        "Checkout",
        "New Branch from Here…",
        "Rename…",
        "Delete",
        "Merge into Current",
        "Rebase Current onto This",
        "Compare with Current",
      ]);
    });

    it("cannot delete or rename a remote branch", async () => {
      picker.script = [
        (items) => items.find((i) => i.label === "origin/topic")?.value,
        (items) => {
          picker.offered = items;
          return null;
        },
      ];
      await branches.showPopup();
      expect(picker.offered.map((i) => i.label)).not.toContain("Delete");
      expect(picker.offered.map((i) => i.label)).not.toContain("Rename…");
    });

    it("checks out the picked branch and reloads the status and open files", async () => {
      picker.script = [pickLabel("old"), pickLabel("Checkout")];
      await branches.showPopup();
      expect(backend.gitCheckout).toHaveBeenCalledWith("/p", "old", false);
      expect(refresh).toHaveBeenCalled();
      expect(checkDisk).toHaveBeenCalled();
    });

    it("checks out a remote branch as a tracking one", async () => {
      picker.script = [pickLabel("origin/topic"), pickLabel("Checkout")];
      await branches.showPopup();
      expect(backend.gitCheckout).toHaveBeenCalledWith("/p", "origin/topic", true);
    });

    it("compares a branch with the current one", async () => {
      picker.script = [pickLabel("old"), pickLabel("Compare with Current")];
      await branches.showPopup();
      expect(compareWithCurrent).toHaveBeenCalledWith("old");
    });
  });

  describe("checking out with uncommitted changes", () => {
    beforeEach(() => {
      current = status(true);
    });

    it("asks, and carries the changes over", async () => {
      picker.script = [pickLabel("old"), pickLabel("Checkout"), pickLabel("Carry changes over")];
      await branches.showPopup();
      expect(backend.gitStashPush).not.toHaveBeenCalled();
      expect(backend.gitCheckout).toHaveBeenCalledWith("/p", "old", false);
    });

    it("can stash them first", async () => {
      picker.script = [pickLabel("old"), pickLabel("Checkout"), pickLabel("Stash changes first")];
      await branches.showPopup();
      expect(backend.gitStashPush).toHaveBeenCalledWith("/p", "Before switching to old", true);
      expect(backend.gitCheckout).toHaveBeenCalled();
    });

    it("does nothing when cancelled", async () => {
      picker.script = [pickLabel("old"), pickLabel("Checkout"), () => null];
      await branches.showPopup();
      expect(backend.gitCheckout).not.toHaveBeenCalled();
      expect(backend.gitStashPush).not.toHaveBeenCalled();
    });

    it("tells where the changes went if the checkout fails after stashing", async () => {
      backend.gitCheckout.mockRejectedValue(new Error("boom"));
      picker.script = [pickLabel("old"), pickLabel("Checkout"), pickLabel("Stash changes first")];
      await branches.showPopup();
      expect(dialogs.showError).toHaveBeenCalledWith("boom");
      expect(dialogs.showInfo).toHaveBeenCalledWith(expect.stringContaining("in the stash"));
    });

    it("shows Git's reason when carrying over is not possible", async () => {
      backend.gitCheckout.mockRejectedValue(
        new Error("Your local changes would be overwritten by checkout"),
      );
      picker.script = [pickLabel("old"), pickLabel("Checkout"), pickLabel("Carry changes over")];
      await branches.showPopup();
      expect(dialogs.showError).toHaveBeenCalledWith(expect.stringContaining("overwritten"));
    });
  });

  describe("creating, renaming and deleting", () => {
    it("creates a branch from the current commit", async () => {
      picker.script = [pickLabel("New Branch…")];
      picker.typed = ["feature/x"];
      await branches.showPopup();
      expect(backend.gitCreateBranch).toHaveBeenCalledWith("/p", "feature/x", null);
    });

    it("creates a branch from another one", async () => {
      picker.script = [pickLabel("old"), pickLabel("New Branch from Here…")];
      picker.typed = ["from-old"];
      await branches.showPopup();
      expect(backend.gitCreateBranch).toHaveBeenCalledWith("/p", "from-old", "old");
    });

    it("refuses an invalid name", async () => {
      picker.script = [pickLabel("New Branch…")];
      picker.typed = ["bad name"];
      await branches.showPopup();
      expect(backend.gitCreateBranch).not.toHaveBeenCalled();
      expect(dialogs.showError).toHaveBeenCalledWith(expect.stringContaining("spaces"));
    });

    it("renames", async () => {
      picker.script = [pickLabel("old"), pickLabel("Rename…")];
      picker.typed = ["older"];
      await branches.showPopup();
      expect(backend.gitRenameBranch).toHaveBeenCalledWith("/p", "old", "older");
    });

    it("asks before deleting", async () => {
      dialogs.confirm.mockResolvedValue(false);
      picker.script = [pickLabel("old"), pickLabel("Delete")];
      await branches.showPopup();
      expect(backend.gitDeleteBranch).not.toHaveBeenCalled();
    });

    it("deletes, and offers to force a branch with unmerged commits", async () => {
      backend.gitDeleteBranch.mockRejectedValueOnce(
        new Error("error: the branch 'old' is not fully merged"),
      );
      picker.script = [pickLabel("old"), pickLabel("Delete")];
      await branches.showPopup();
      expect(backend.gitDeleteBranch).toHaveBeenNthCalledWith(1, "/p", "old", false);
      expect(backend.gitDeleteBranch).toHaveBeenNthCalledWith(2, "/p", "old", true);
      expect(dialogs.confirm).toHaveBeenLastCalledWith(
        expect.stringContaining("not merged anywhere"),
        "Delete Anyway",
      );
    });

    it("does not force when declined", async () => {
      backend.gitDeleteBranch.mockRejectedValueOnce(new Error("not fully merged"));
      dialogs.confirm.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
      picker.script = [pickLabel("old"), pickLabel("Delete")];
      await branches.showPopup();
      expect(backend.gitDeleteBranch).toHaveBeenCalledTimes(1);
    });
  });

  describe("merging and rebasing", () => {
    it("merges after asking", async () => {
      picker.script = [pickLabel("old"), pickLabel("Merge into Current")];
      await branches.showPopup();
      expect(dialogs.confirm).toHaveBeenCalledWith('Merge "old" into main?', "Merge");
      expect(backend.gitMerge).toHaveBeenCalledWith("/p", "old");
    });

    it("sends conflicts to the commit panel instead of showing an error", async () => {
      backend.gitMerge.mockRejectedValue(new Error("CONFLICT (content): Merge conflict in a.txt"));
      picker.script = [pickLabel("old"), pickLabel("Merge into Current")];
      await branches.showPopup();
      expect(dialogs.showError).not.toHaveBeenCalled();
      expect(dialogs.showInfo).toHaveBeenCalledWith(expect.stringContaining("Commit panel"));
      expect(refresh).toHaveBeenCalled();
    });

    it("warns that a rebase rewrites commits", async () => {
      picker.script = [pickLabel("old"), pickLabel("Rebase Current onto This")];
      await branches.showPopup();
      expect(dialogs.confirm).toHaveBeenCalledWith(
        expect.stringContaining("rewrites the commits"),
        "Rebase",
      );
      expect(backend.gitRebase).toHaveBeenCalledWith("/p", "old");
    });

    it("does nothing when the question is declined", async () => {
      dialogs.confirm.mockResolvedValue(false);
      picker.script = [pickLabel("old"), pickLabel("Merge into Current")];
      await branches.showPopup();
      expect(backend.gitMerge).not.toHaveBeenCalled();
    });
  });

  describe("aborting", () => {
    it("says when there is nothing to abort", async () => {
      await branches.abort();
      expect(dialogs.showInfo).toHaveBeenCalledWith("There is no merge or rebase in progress.");
      expect(backend.gitAbort).not.toHaveBeenCalled();
    });

    it("aborts the operation in progress after asking", async () => {
      backend.gitOperation.mockResolvedValue("rebase");
      await branches.abort();
      expect(dialogs.confirm).toHaveBeenCalledWith(expect.stringContaining("rebase"), "Abort");
      expect(backend.gitAbort).toHaveBeenCalledWith("/p");
      expect(checkDisk).toHaveBeenCalled();
    });
  });

  describe("stashing", () => {
    it("has nothing to stash in a clean tree", async () => {
      await branches.stash();
      expect(dialogs.showInfo).toHaveBeenCalledWith("There are no changes to stash.");
    });

    it("stashes with a message, including new files", async () => {
      current = status(true);
      picker.typed = ["my work"];
      await branches.stash();
      expect(backend.gitStashPush).toHaveBeenCalledWith("/p", "my work", true);
      expect(checkDisk).toHaveBeenCalled();
    });

    it("says when there are no stashes", async () => {
      await branches.unstash();
      expect(dialogs.showInfo).toHaveBeenCalledWith("There are no stashes.");
    });

    it("pops or applies the picked stash", async () => {
      backend.gitStashList.mockResolvedValue([
        { index: 0, message: "newest" },
        { index: 1, message: "older" },
      ]);
      picker.script = [pickLabel("older"), pickLabel("Apply")];
      await branches.unstash();
      expect(backend.gitStashApply).toHaveBeenCalledWith("/p", 1, false);

      picker.script = [pickLabel("newest"), pickLabel("Pop")];
      await branches.unstash();
      expect(backend.gitStashApply).toHaveBeenLastCalledWith("/p", 0, true);
    });
  });
});
